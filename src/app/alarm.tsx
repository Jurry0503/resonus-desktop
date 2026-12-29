/**
 * Where the wake-up alarm lands (`resonus://alarm`): starts the chosen music,
 * quietly at first. The phone's alarm sound rings until the music is going, and
 * goes on ringing when it cannot start.
 */
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { getPlaylist, getRandomSongs, getStarred } from '@/api/data';
import { useT } from '@/i18n';
import {
  ALARM_FAVORITES,
  ALARM_RANDOM,
  leaveLockScreen,
  loadAlarm,
  setMediaVolume,
  stopRinging,
} from '@/lib/alarm';
import { RESTORE_WAIT_MS, waitFor } from '@/lib/homeWidget';
import { useAuthStore } from '@/store/auth';
import { usePlayerStore } from '@/store/player';
import { colors, fontSize, radius, spacing, themed, useTheme } from '@/theme';

/** Where the rise starts, as a part of the player's own volume. */
const FROM = 0.05;
const STEP_MS = 1000;

async function songsFor(playlist: string) {
  if (playlist === ALARM_RANDOM) return getRandomSongs(50);
  if (playlist === ALARM_FAVORITES) return (await getStarred()).songs;
  return (await getPlaylist(playlist)).songs;
}

export default function AlarmScreen() {
  useTheme();
  const t = useT();
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const ramp = useRef<ReturnType<typeof setInterval> | null>(null);
  /** The player's volume before the alarm, to put back. */
  const before = useRef<number | null>(null);
  /** "Keep listening" was pressed: the music still has to come. */
  const keep = useRef(false);

  const restore = useCallback(() => {
    if (ramp.current) clearInterval(ramp.current);
    ramp.current = null;
    if (before.current !== null) usePlayerStore.getState().setVolume(before.current);
    before.current = null;
  }, []);

  useEffect(() => {
    const clock = setInterval(() => setNow(new Date()), 1000);
    let gone = false;
    // Stopped or backed out of while the music was still on its way.
    const unwanted = () => gone && !keep.current;
    const silence = () => {
      if (usePlayerStore.getState().isPlaying) usePlayerStore.getState().toggle();
    };
    void (async () => {
      const config = await loadAlarm();
      const ready = await waitFor(() => {
        const s = useAuthStore.getState();
        return !s.hydrating && (!!s.auth || s.offline);
      }, RESTORE_WAIT_MS);
      if (unwanted()) return;
      if (!ready) return setFailed(true);
      try {
        // A playlist that was deleted, or a server with no favorites: any
        // music beats none.
        let songs = await songsFor(config.playlist).catch(() => []);
        if (songs.length === 0) songs = await getRandomSongs(50);
        const player = usePlayerStore.getState;
        if (unwanted()) return;
        const full = player().volume || 1;
        // After leaving there is nobody to put the volume back: no rise then.
        if (!gone) {
          before.current = full;
          player().setVolume(full * FROM);
        }
        setMediaVolume(config.volume);
        if (!(await player().playQueue(songs, 0))) throw new Error('not played');
        if (unwanted()) return silence();
        if (!(await waitFor(() => player().isPlaying && player().positionSec > 0, RESTORE_WAIT_MS))) {
          throw new Error('silent');
        }
        if (unwanted()) return silence();
        stopRinging();
        if (gone) return;
        const started = Date.now();
        ramp.current = setInterval(() => {
          const done = Math.min(1, (Date.now() - started) / (config.rampSec * 1000));
          player().setVolume(full * (FROM + (1 - FROM) * done));
          if (done >= 1) restore();
        }, STEP_MS);
      } catch {
        restore();
        setFailed(true);
      }
    })();
    return () => {
      gone = true;
      clearInterval(clock);
    };
  }, [restore]);

  // Leaving by any road ends the alarm.
  useEffect(
    () => () => {
      restore();
      stopRinging();
      leaveLockScreen();
    },
    [restore],
  );

  const leave = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  };

  return (
    <View style={styles.root}>
      <Text style={styles.time}>
        {`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`}
      </Text>
      {failed ? <Text style={styles.hint}>{t("The music couldn't start.")}</Text> : null}
      <Pressable
        accessibilityRole="button"
        style={[styles.button, { backgroundColor: colors.accent }]}
        onPress={() => {
          const player = usePlayerStore.getState();
          if (player.isPlaying) player.toggle();
          leave();
        }}
      >
        <Text style={styles.buttonText}>{t('Stop')}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        hitSlop={12}
        onPress={() => {
          keep.current = true;
          leave();
        }}
      >
        <Text style={styles.hint}>{t('Keep listening')}</Text>
      </Pressable>
    </View>
  );
}

const styles = themed((colors) => ({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.xl, backgroundColor: colors.background },
  time: { color: colors.text, fontSize: 72, fontWeight: '300' },
  hint: { color: colors.textSecondary, fontSize: fontSize.md },
  button: { borderRadius: radius.pill, paddingVertical: spacing.lg, paddingHorizontal: spacing.xxl * 2 },
  buttonText: { color: colors.onAccent, fontSize: fontSize.lg, fontWeight: '700' },
}));
