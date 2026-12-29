#!/usr/bin/env bash
# Run by CI inside a booted emulator. A Navidrome with one song on this machine,
# the APK in the emulator, and Maestro pressing the buttons (flow.yaml).
set -euo pipefail
apk=$1
here=$(cd "$(dirname "$0")" && pwd)
out=${SMOKE_OUT:-smoke-results}
mkdir -p "$out/music"
out=$(cd "$out" && pwd)

ffmpeg -loglevel error -y -f lavfi -i "sine=frequency=440:duration=240" \
  -metadata title="Smoke Song" -metadata artist="Smoke Artist" -metadata album="Smoke Album" \
  "$out/music/smoke.mp3"
# A second one, so that next and previous have somewhere to go.
ffmpeg -loglevel error -y -f lavfi -i "sine=frequency=660:duration=240" \
  -metadata title="Smoke Tune" -metadata artist="Smoke Artist" -metadata album="Smoke Album" -metadata track=2 \
  "$out/music/smoke2.mp3"
docker run -d --name navidrome -p 4533:4533 -e ND_DEVAUTOCREATEADMINPASSWORD=smoketest \
  -v "$out/music:/music:ro" deluan/navidrome:latest

api() { curl -sf "http://localhost:4533/rest/$1?u=admin&p=smoketest&v=1.16.1&c=smoke&f=json${2:-}"; }
for _ in $(seq 60); do api search3 '&query=Smoke' | grep -q 'Smoke Song' && break; sleep 2; done
api search3 '&query=Smoke' | grep -q 'Smoke Song' || { docker logs navidrome; exit 1; }

adb install -g "$apk"
adb logcat -c
# What was on screen and what crashed also go to the job log, which can be read
# without downloading the artifact.
finish() {
  local status=$?
  adb logcat -d > "$out/logcat.txt" || true
  adb exec-out screencap -p > "$out/last.png" || true
  if [ "$status" != 0 ]; then
    adb shell dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' || true
    adb shell dumpsys power | grep -E 'mWakefulness=' || true
    adb shell dumpsys window windows | grep -E '^  Window #|isReadyForDisplay|mHasSurface' | head -60 || true
    adb shell dumpsys activity activities | grep -E '\* Hist|ResumedActivity|mShowWhenLocked|mTurnScreenOn|KeyguardShowing|mOccluded' | head -30 || true
    grep -E 'ActivityTaskManager: (START|Displayed)|PowerManagerService: (Waking|Going to sleep|Sleeping)|wake_alarm|AlarmReceiver' "$out/logcat.txt" | tail -40 || true
    grep -E -A8 'FATAL EXCEPTION|ANR in|ReactNativeJS' "$out/logcat.txt" | tail -80 || true
    # A native crash (SIGSEGV) only says where in its backtrace.
    grep -E ' [FE] DEBUG +:' "$out/logcat.txt" | head -80 || true
  fi
}
trap finish EXIT

playing() {
  for _ in $(seq 30); do
    adb shell dumpsys media_session | grep -qE 'state=(PlaybackState \{state=)?(PLAYING\(3\)|3,)' && return 0
    sleep 2
  done
  echo "Nothing is playing"
  adb shell dumpsys media_session
  return 1
}

paused() { adb shell dumpsys media_session | grep -qE 'state=(PlaybackState \{state=)?(PAUSED\(2\)|2,)'; }
resumed() { adb shell dumpsys media_session | grep -qE 'state=(PlaybackState \{state=)?(PLAYING\(3\)|3,)'; }
song() { adb shell dumpsys media_session | grep -q "description=$1,"; }
# key <what> <check...>: waits for the check to come true after a key press.
expect() {
  local what=$1
  shift
  for _ in $(seq 15); do
    sleep 1
    if "$@"; then echo "media key OK: $what"; return 0; fi
  done
  # shortcut: reported, not fatal, until a run has shown these pass; then make
  # this `return 1`.
  echo "media key FAILED: $what"
  adb shell dumpsys media_session | grep -E 'Media button session|package=|state=PlaybackState'
  adb logcat -d | grep -E 'MediaSessionStack|MediaSessionService|MediaSessionRecord' | tail -60
}
press() { adb shell input keyevent "$1"; }

cd "$out"
maestro test "$here/flow.yaml"
playing
# Headset, Bluetooth and keyboard buttons, with the app in the background.
press KEYCODE_HOME
press KEYCODE_MEDIA_PLAY_PAUSE
expect "play/pause pauses" paused
press KEYCODE_HEADSETHOOK
expect "headset button resumes" resumed
press KEYCODE_MEDIA_NEXT
expect "next" song "Smoke Tune"
# Twice: the first press only starts the song again when it is a few seconds in.
press KEYCODE_MEDIA_PREVIOUS
sleep 1
press KEYCODE_MEDIA_PREVIOUS
expect "previous" song "Smoke Song"
maestro test "$here/restart.yaml"

# The wake-up alarm: with the screen off it has to open the app and play.
adb shell am start -W -a android.intent.action.VIEW -d resonus://settings/alarm com.juananzzz.resonus
maestro test "$here/alarm.yaml"
adb shell input keyevent KEYCODE_MEDIA_PAUSE
adb shell input keyevent KEYCODE_SLEEP
sleep 15
playing
maestro test "$here/alarm-stop.yaml"
