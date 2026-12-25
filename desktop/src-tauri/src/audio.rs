//! The audio engine: libmpv behind the `AudioPlayer` API of expo-audio.
//!
//! Resonus builds its playback on expo-audio players (patched, on Android, for
//! gapless and the lock screen). Each JS player is one mpv instance here:
//!
//! - gapless is mpv's own playlist: `setNextSource` appends, mpv joins the two,
//!   and the jump is reported as a `transition`;
//! - crossfade stays in JS, which runs two players and ramps their volumes;
//! - position, duration and the play/buffer state come back as `audio-state`
//!   events, which `desktop/shims/expo-audio.ts` turns into expo's `AudioStatus`.
//!
//! One thread per player reads mpv's events. It owns its own client handle, so
//! commands from Tauri never wait on it.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use libmpv2::{Format, Mpv, events::Event, events::PropertyData, mpv_end_file_reason};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

/// What the engine knows about one player; sent to JS as `audio-state`.
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    id: String,
    position: f64,
    duration: f64,
    paused: bool,
    /// mpv has nothing to output right now (loading, or stalled).
    core_idle: bool,
    /// Waiting for the network to fill the cache.
    cache_stall: bool,
    loaded: bool,
    /// One-shot: the last track ended and nothing is queued behind it.
    finished: bool,
    /// One-shot: playback moved on to the track queued with `audio_set_next`.
    transition: bool,
    error: Option<String>,
}

pub struct Player {
    pub mpv: Mpv,
    /// Is a track queued behind the current one? Tells an end of file that is
    /// the end of playback from one that is only the join.
    pub next_queued: Mutex<bool>,
    /// The volume asked for, 0 to 1. Kept so it can be applied again once the
    /// output opens (see `apply_volume`).
    pub volume: Mutex<f64>,
    /// When the app last set the volume itself (the mixer poll keeps out of the
    /// way for a moment after, so a fade or a stale reading is not taken for a
    /// change made in the mixer).
    pub volume_set_at: Mutex<std::time::Instant>,
    /// Set while a file is loading, with the seek asked for in the meantime:
    /// mpv refuses to seek before the file is open, and the app asks right after
    /// loading when it resumes a song.
    loading: Mutex<Option<Option<f64>>>,
    /// The next track, asked for while the current one was still loading. mpv only
    /// gets it once that load succeeds: it starts the next track by itself when
    /// the current one fails, which nobody asked for.
    waiting_next: Mutex<Option<(String, HashMap<String, String>)>>,
}

impl Player {
    fn load(&self, uri: &str) -> Result<(), String> {
        let mut loading = self.loading.lock().unwrap();
        self.mpv.command("loadfile", &[uri, "replace"]).map_err(s)?;
        *loading = Some(None);
        *self.waiting_next.lock().unwrap() = None;
        Ok(())
    }

    /// Queues the track that plays after the current one.
    fn set_next(&self, uri: String, headers: HashMap<String, String>) -> Result<(), String> {
        let loading = self.loading.lock().unwrap();
        // Only one track waits behind the current one.
        self.mpv.command("playlist-clear", &[]).map_err(s)?;
        *self.next_queued.lock().unwrap() = false;
        if loading.is_some() {
            *self.waiting_next.lock().unwrap() = Some((uri, headers));
            return Ok(());
        }
        apply_headers(self, &headers)?;
        self.mpv.command("loadfile", &[&uri, "append"]).map_err(s)?;
        *self.next_queued.lock().unwrap() = true;
        Ok(())
    }

    fn clear_next(&self) -> Result<(), String> {
        let _loading = self.loading.lock().unwrap();
        *self.waiting_next.lock().unwrap() = None;
        *self.next_queued.lock().unwrap() = false;
        self.mpv.command("playlist-clear", &[]).map_err(s)
    }

    fn seek(&self, seconds: f64) -> Result<(), String> {
        let mut loading = self.loading.lock().unwrap();
        if let Some(wanted) = loading.as_mut() {
            *wanted = Some(seconds);
            return Ok(());
        }
        let t = format!("{}", seconds.max(0.0));
        self.mpv.command("seek", &[&t, "absolute"]).map_err(s)
    }

    /// The load is over; makes the seek and queues the next track that waited for
    /// it, if the file opened.
    fn load_ended(&self, opened: bool) {
        let mut loading = self.loading.lock().unwrap();
        let wanted = loading.take().flatten();
        let next = self.waiting_next.lock().unwrap().take();
        drop(loading);
        if !opened {
            return;
        }
        if let Some(seconds) = wanted {
            let _ = self.seek(seconds);
        }
        if let Some((uri, headers)) = next {
            let _ = self.set_next(uri, headers);
        }
    }

    /// The current track failed, possibly halfway. The app stays on it, to try it
    /// again or to say that it does not play, so mpv must not go on to the next.
    /// The lock is held over the stop, so a track the app loads in the meantime is
    /// not stopped with it.
    fn load_failed(&self) {
        self.load_ended(false);
        let mut queued = self.next_queued.lock().unwrap();
        if *queued {
            *queued = false;
            let _ = self.mpv.command("stop", &[]);
        }
    }

    pub fn set_volume(&self, v: f64) {
        *self.volume.lock().unwrap() = v.clamp(0.0, 1.0);
        *self.volume_set_at.lock().unwrap() = std::time::Instant::now();
        self.apply_volume();
    }

    /// Sets the volume of the output stream itself, so the desktop's own mixer
    /// (the task bar's slider, pavucontrol) shows the level the app is at. The
    /// stream's scale is cubic, so a stream shown at 20 % takes 0.2³. Before the
    /// output is open that is not possible, and mpv's own gain stands in until
    /// the file has loaded.
    pub fn apply_volume(&self) {
        let v = *self.volume.lock().unwrap();
        if self.mpv.set_property("ao-volume", (v * v * v * 100.0).clamp(0.0, 100.0)).is_ok() {
            let _ = self.mpv.set_property("volume", 100.0);
        } else {
            let _ = self.mpv.set_property("volume", (v * 100.0).round());
        }
    }
}

#[derive(Default)]
pub struct Players(Mutex<HashMap<String, Arc<Player>>>);

impl Players {
    pub fn find(&self, id: &str) -> Option<Arc<Player>> {
        self.0.lock().unwrap().get(id).cloned()
    }
}

/// What applies to every player: the equalizer. (The output device is a desktop
/// setting, see `desktop.rs`.)
#[derive(Default)]
pub struct Fx {
    /// The equalizer's filter, empty when it is off.
    eq: Mutex<String>,
    visualizer: std::sync::atomic::AtomicBool,
}

impl Fx {
    /// mpv's `af` value for all of it; empty when there is nothing to do.
    fn af(&self) -> String {
        let eq = self.eq.lock().unwrap().clone();
        let vis = self.visualizer.load(std::sync::atomic::Ordering::Relaxed).then(visualizer_filter);
        [eq, vis.unwrap_or_default()].iter().filter(|f| !f.is_empty()).cloned().collect::<Vec<_>>().join(",")
    }

    fn apply(&self, players: &Players) -> Result<(), String> {
        let af = self.af();
        let mut result = Ok(());
        for p in players.0.lock().unwrap().values() {
            if let Err(e) = set_af(p, &af) {
                result = Err(format!("{e} (af={af})"));
            }
        }
        result
    }
}

/// What the visualizer's bars listen to, in Hz.
const VIS_BANDS: [u32; 10] = [60, 120, 200, 350, 600, 1000, 1800, 3200, 6000, 11000];

/// Measures ten bands without touching the sound: each goes along as an extra
/// channel, is measured there, and only the two of the song come out. The
/// levels are read back as the filter's metadata (`audio_levels`).
///
/// shortcut: surround comes out as stereo while the visualizer is on, give it
/// the song's own channel layout if somebody plays surround with it.
fn visualizer_filter() -> String {
    let n = VIS_BANDS.len();
    let pads = |p: &str| (0..n).map(|i| format!("[{p}{i}]")).collect::<String>();
    let bands: String = VIS_BANDS
        .iter()
        .enumerate()
        .map(|(i, f)| format!("[i{i}]pan=mono|c0=0.5*c0+0.5*c1,bandpass=f={f}:t=o:w=1[b{i}];"))
        .collect();
    let graph = format!(
        "aformat=sample_fmts=fltp:channel_layouts=stereo,asetnsamples=n=1024:p=0,asplit={m}[m]{};{bands}[m]{}amerge=inputs={m},\
         astats=metadata=1:reset=1:measure_perchannel=RMS_level:measure_overall=none,pan=stereo|c0=c0|c1=c1",
        pads("i"),
        pads("b"),
        m = n + 1,
    );
    format!("@vis:lavfi=[{graph}]")
}

#[tauri::command]
pub fn audio_set_visualizer(state: State<'_, Players>, fx: State<'_, Fx>, on: bool) -> Result<(), String> {
    if fx.visualizer.swap(on, std::sync::atomic::Ordering::Relaxed) == on {
        return Ok(());
    }
    fx.apply(&state)
}

/// The level of each band right now, 0 to 1. Empty when nothing plays.
#[tauri::command]
pub fn audio_levels(state: State<'_, Players>) -> Vec<f64> {
    /// The quietest that still shows, in dB.
    const FLOOR: f64 = -60.0;
    for p in state.0.lock().unwrap().values() {
        if p.mpv.get_property::<bool>("core-idle").unwrap_or(true) {
            continue;
        }
        let Ok(meta) = p.mpv.get_property::<String>("af-metadata/vis") else { continue };
        let Ok(meta) = serde_json::from_str::<serde_json::Value>(&meta) else { continue };
        return (0..VIS_BANDS.len())
            .map(|i| {
                // The song's own two channels come first.
                let db = meta[format!("lavfi.astats.{}.RMS_level", i + 3)].as_str().and_then(|v| v.parse::<f64>().ok());
                db.filter(|d| d.is_finite()).map_or(0.0, |d| ((d - FLOOR) / -FLOOR).clamp(0.0, 1.0))
            })
            .collect();
    }
    vec![]
}

/// `lavfi=[equalizer=...,equalizer=...]` for the bands that are not flat. One
/// peaking filter per band, an octave wide.
fn eq_filter(bands: &[(f64, f64)]) -> String {
    let parts: Vec<String> = bands
        .iter()
        .filter(|(_, db)| db.abs() >= 0.05)
        .map(|(hz, db)| format!("equalizer=f={hz}:t=o:w=1:g={db:.2}"))
        .collect();
    if parts.is_empty() { String::new() } else { format!("lavfi=[{}]", parts.join(",")) }
}

fn set_af(p: &Player, af: &str) -> Result<(), String> {
    // An empty value clears the chain.
    p.mpv.set_property("af", af).map_err(s)
}

/// Sets the equalizer for every player, now and for those made later.
#[tauri::command]
pub fn audio_set_eq(
    state: State<'_, Players>,
    fx: State<'_, Fx>,
    bands: Vec<(f64, f64)>,
    enabled: bool,
) -> Result<(), String> {
    *fx.eq.lock().unwrap() = if enabled { eq_filter(&bands) } else { String::new() };
    fx.apply(&state)
}

#[derive(Serialize)]
pub struct Device {
    name: String,
    description: String,
}

/// The output devices mpv can use, with "auto" (the system's choice) first.
#[tauri::command]
pub async fn audio_devices() -> Result<Vec<Device>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        unsafe { libc::setlocale(libc::LC_NUMERIC, c"C".as_ptr()) };
        let mpv = Mpv::with_initializer(|init| {
            init.set_property("vid", "no")?;
            init.set_property("terminal", "no")?;
            init.set_property("load-scripts", "no")?;
            Ok(())
        })
        .map_err(s)?;
        // The list is a node; asked as a string, mpv answers in JSON.
        let json: String = mpv.get_property("audio-device-list").map_err(s)?;
        let list: Vec<serde_json::Value> = serde_json::from_str(&json).map_err(s)?;
        Ok(list
            .into_iter()
            .filter_map(|d| {
                Some(Device {
                    name: d.get("name")?.as_str()?.to_string(),
                    description: d.get("description").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                })
            })
            .collect())
    })
    .await
    .map_err(s)?
}

/// Moves every player to another output device ("auto" is the system's choice).
pub fn set_device_all(app: &AppHandle, device: &str) {
    use tauri::Manager;
    for p in app.state::<Players>().0.lock().unwrap().values() {
        let _ = p.mpv.set_property("audio-device", device);
    }
}

impl Players {
    fn get(&self, id: &str) -> Result<Arc<Player>, String> {
        self.0
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or_else(|| format!("no audio player '{id}'"))
    }
}

fn s<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn emit(app: &AppHandle, snap: &mut Snapshot) {
    let _ = app.emit("audio-state", snap.clone());
    // The one-shots are told once.
    snap.finished = false;
    snap.transition = false;
}

/// How often the position is told while music plays; the page asks for no more.
const TICK: Duration = Duration::from_millis(500);

/// The system mixer can change the stream's volume (the task bar's slider); mpv
/// does not say so, so it is looked at while music plays. A change that is not
/// ours goes to the page as the app's new volume.
#[derive(Default)]
struct MixerWatch {
    /// The last reading seen: only a reading that has moved, to a level the app
    /// did not ask for, a while after the app last set it, is the mixer's doing.
    last_seen: Option<f64>,
}

impl MixerWatch {
    fn check(&mut self, app: &AppHandle, player: &Player) {
        let Ok(ao) = player.mpv.get_property::<f64>("ao-volume") else { return };
        let seen = (ao / 100.0).clamp(0.0, 1.0).cbrt();
        let moved = self.last_seen.is_some_and(|l| (l - seen).abs() > 0.01);
        self.last_seen = Some(seen);
        let quiet = player.volume_set_at.lock().unwrap().elapsed() > Duration::from_millis(2500);
        let mine = *player.volume.lock().unwrap();
        if moved && quiet && (seen - mine).abs() > 0.03 {
            *player.volume.lock().unwrap() = seen;
            let _ = app.emit("media-command", serde_json::json!({ "cmd": "setVolume", "value": seen }));
        }
    }
}

/// The last song's buffer is freed by now, but glibc keeps such memory for
/// itself unless asked.
fn give_back_memory() {
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    // SAFETY: no arguments that could be wrong, and safe from any thread.
    unsafe {
        libc::malloc_trim(0);
    }
}

fn run_events(app: AppHandle, id: String, ev: Mpv, player: Arc<Player>) {
    for (n, (name, fmt)) in [
        ("duration", Format::Double),
        ("pause", Format::Flag),
        ("core-idle", Format::Flag),
        ("paused-for-cache", Format::Flag),
    ]
    .into_iter()
    .enumerate()
    {
        let _ = ev.observe_property(name, fmt, n as u64 + 1);
    }

    let mut snap = Snapshot { id, paused: true, core_idle: true, ..Default::default() };
    let mut last = Instant::now();
    let mut mixer = MixerWatch::default();

    loop {
        let mut now = false;
        // Asleep until something happens; while music plays, also twice a second
        // for the position.
        let sounding = snap.loaded && !snap.paused;
        match ev.wait_event(if sounding { TICK.as_secs_f64() } else { 5.0 }) {
            Some(Ok(Event::Shutdown)) => break,
            Some(Ok(Event::PropertyChange { name, change, .. })) => {
                match (name, change) {
                    ("duration", PropertyData::Double(v)) => snap.duration = v,
                    ("duration", PropertyData::None) => snap.duration = 0.0,
                    ("pause", PropertyData::Flag(v)) => {
                        snap.paused = v;
                        now = true;
                    }
                    ("core-idle", PropertyData::Flag(v)) => {
                        snap.core_idle = v;
                        now = true;
                    }
                    ("paused-for-cache", PropertyData::Flag(v)) => {
                        snap.cache_stall = v;
                        now = true;
                    }
                    _ => {}
                }
            }
            Some(Ok(Event::StartFile)) => {
                snap.loaded = false;
                snap.error = None;
                snap.position = 0.0;
                snap.duration = 0.0;
                now = true;
            }
            Some(Ok(Event::FileLoaded)) => {
                player.apply_volume();
                player.load_ended(true);
                snap.loaded = true;
                now = true;
                give_back_memory();
            }
            Some(Ok(Event::PlaybackRestart)) => now = true,
            Some(Ok(Event::EndFile(reason))) => {
                if reason == mpv_end_file_reason::Eof {
                    let mut queued = player.next_queued.lock().unwrap();
                    if *queued {
                        *queued = false;
                        snap.transition = true;
                    } else {
                        snap.finished = true;
                        snap.loaded = false;
                    }
                    now = true;
                }
                // Stop and Quit are our own `replace` and `remove`.
            }
            // A file that could not be opened or played. libmpv2 hands this over as
            // an error, never as `EndFile` with a reason; nothing else that is asked
            // of mpv here answers with one.
            Some(Err(libmpv2::Error::Raw(_))) => {
                player.load_failed();
                snap.error = Some("Playback failed".into());
                snap.loaded = false;
                now = true;
            }
            _ => {}
        }
        let due = snap.loaded && !snap.paused && last.elapsed() >= TICK;
        if due {
            mixer.check(&app, &player);
        }
        if now || due {
            if snap.loaded {
                if let Ok(v) = ev.get_property::<f64>("time-pos") {
                    snap.position = v;
                }
            }
            emit(&app, &mut snap);
            last = Instant::now();
        }
    }
}

/// Sets the request headers for what loads next. One item at a time with
/// `change-list append`, which takes the value as it is: building one string
/// would need escaping for the commas and semicolons tokens are full of.
fn apply_headers(p: &Player, headers: &HashMap<String, String>) -> Result<(), String> {
    p.mpv.command("change-list", &["http-header-fields", "clr", ""]).map_err(s)?;
    for (k, v) in headers {
        let line = format!("{k}: {v}");
        p.mpv
            .command("change-list", &["http-header-fields", "append", &line])
            .map_err(s)?;
    }
    Ok(())
}

/// Makes a player (one mpv) with an event thread, and registers it by `id`.
/// A player of that id that exists already is returned as it is.
pub async fn create_player(app: &AppHandle, id: &str) -> Result<Arc<Player>, String> {
    use tauri::Manager;
    if let Some(p) = app.state::<Players>().0.lock().unwrap().get(id) {
        return Ok(p.clone());
    }
    let af = app.state::<Fx>().af();
    let device = app.state::<crate::desktop::Desktop>().settings().audio_device;
    let player = tauri::async_runtime::spawn_blocking(move || {
        // mpv refuses to start unless numbers parse the C way; GTK has set the
        // process locale by now.
        unsafe { libc::setlocale(libc::LC_NUMERIC, c"C".as_ptr()) };
        let mpv = Mpv::with_initializer(|init| {
            // Audio only, and none of the command-line player's own habits.
            init.set_property("vid", "no")?;
            init.set_property("audio-display", "no")?;
            init.set_property("idle", "yes")?;
            init.set_property("pause", true)?;
            init.set_property("terminal", "no")?;
            init.set_property("input-default-bindings", "no")?;
            init.set_property("input-vo-keyboard", "no")?;
            init.set_property("osc", "no")?;
            init.set_property("ytdl", "no")?;
            init.set_property("load-scripts", "no")?;
            init.set_property("audio-client-name", "Resonus Desktop")?;
            // Development aid: the build machine has no sound card ("null").
            if let Ok(ao) = std::env::var("RESONUS_AO") {
                init.set_property("ao", ao.as_str())?;
            }
            init.set_property("user-agent", "Resonus Desktop")?;
            init.set_property("gapless-audio", "yes")?;
            init.set_property("prefetch-playlist", "yes")?;
            init.set_property("network-timeout", 20i64)?;
            init.set_property("cache", "yes")?;
            // mpv's own limits are for video: 150 MB ahead and 50 back, for each
            // song. This is still minutes ahead, also for 24-bit files.
            init.set_property("demuxer-max-bytes", 48i64 << 20)?;
            init.set_property("demuxer-max-back-bytes", 16i64 << 20)?;
            // The player's on-screen extras, each a script with a thread. Which
            // of them exist depends on mpv's version, so a refusal is fine.
            for script in ["load-stats-overlay", "load-console", "load-auto-profiles", "load-select", "load-positioning", "load-commands", "load-context-menu"] {
                let _ = init.set_property(script, "no");
            }
            init.set_property("volume-max", 100i64)?;
            if !device.is_empty() && device != "auto" {
                init.set_property("audio-device", device.as_str())?;
            }
            if !af.is_empty() {
                init.set_property("af", af.as_str())?;
            }
            Ok(())
        })
        .map_err(s)?;
        Ok::<_, String>(Arc::new(Player { mpv, next_queued: Mutex::new(false), volume: Mutex::new(1.0), volume_set_at: Mutex::new(std::time::Instant::now()), loading: Mutex::new(None), waiting_next: Mutex::new(None) }))
    })
    .await
    .map_err(s)??;

    let ev = player.mpv.create_client(None).map_err(s)?;
    let (app2, id2, p2) = (app.clone(), id.to_string(), player.clone());
    std::thread::Builder::new()
        .name(format!("audio-events-{id}"))
        .spawn(move || run_events(app2, id2, ev, p2))
        .map_err(s)?;

    app.state::<Players>().0.lock().unwrap().insert(id.to_string(), player.clone());
    Ok(player)
}

#[tauri::command]
pub async fn audio_create(app: AppHandle, id: String) -> Result<(), String> {
    create_player(&app, &id).await.map(|_| ())
}

/// `uri: None` stops and empties the player (expo's `replace(null)`).
#[tauri::command]
pub async fn audio_load(
    state: State<'_, Players>,
    id: String,
    uri: Option<String>,
    headers: HashMap<String, String>,
) -> Result<(), String> {
    let p = state.get(&id)?;
    *p.next_queued.lock().unwrap() = false;
    match uri {
        Some(uri) => {
            apply_headers(&p, &headers)?;
            p.load(&uri)
        }
        None => {
            p.load_ended(false);
            p.mpv.command("stop", &[]).map_err(s)
        }
    }
}

#[tauri::command]
pub async fn audio_set_next(
    state: State<'_, Players>,
    id: String,
    uri: String,
    headers: HashMap<String, String>,
) -> Result<(), String> {
    state.get(&id)?.set_next(uri, headers)
}

#[tauri::command]
pub async fn audio_clear_next(state: State<'_, Players>, id: String) -> Result<(), String> {
    state.get(&id)?.clear_next()
}

#[tauri::command]
pub async fn audio_set_paused(
    state: State<'_, Players>,
    id: String,
    paused: bool,
) -> Result<(), String> {
    state.get(&id)?.mpv.set_property("pause", paused).map_err(s)
}

#[tauri::command]
pub async fn audio_seek(state: State<'_, Players>, id: String, seconds: f64) -> Result<(), String> {
    state.get(&id)?.seek(seconds)
}

/// 0.0 to 1.0, like expo-audio.
#[tauri::command]
pub async fn audio_set_volume(
    state: State<'_, Players>,
    id: String,
    volume: f64,
) -> Result<(), String> {
    state.get(&id)?.set_volume(volume);
    Ok(())
}

#[tauri::command]
pub async fn audio_set_rate(
    state: State<'_, Players>,
    id: String,
    rate: f64,
    correct_pitch: bool,
) -> Result<(), String> {
    let p = state.get(&id)?;
    p.mpv.set_property("audio-pitch-correction", correct_pitch).map_err(s)?;
    p.mpv.set_property("speed", rate.clamp(0.1, 4.0)).map_err(s)
}

#[tauri::command]
pub async fn audio_set_loop(state: State<'_, Players>, id: String, on: bool) -> Result<(), String> {
    state
        .get(&id)?
        .mpv
        .set_property("loop-file", if on { "inf" } else { "no" })
        .map_err(s)
}

#[tauri::command]
pub async fn audio_remove(state: State<'_, Players>, id: String) -> Result<(), String> {
    let removed = state.0.lock().unwrap().remove(&id);
    if let Some(p) = removed {
        // Ends the event thread too: it gets Shutdown and drops its handle.
        let _ = p.mpv.command("quit", &[]);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A resumed song is sought right after its load, before mpv has opened it.
    #[test]
    fn seek_during_load_is_made_once_loaded() {
        unsafe { libc::setlocale(libc::LC_NUMERIC, c"C".as_ptr()) };
        let mpv = Mpv::with_initializer(|init| {
            init.set_property("ao", "null")?;
            init.set_property("vid", "no")?;
            init.set_property("idle", "yes")?;
            init.set_property("pause", true)?;
            Ok(())
        })
        .unwrap();
        let p = Player {
            mpv,
            next_queued: Mutex::new(false),
            volume: Mutex::new(1.0),
            volume_set_at: Mutex::new(Instant::now()),
            loading: Mutex::new(None),
            waiting_next: Mutex::new(None),
        };

        p.load("av://lavfi:sine=duration=60").unwrap();
        p.seek(20.0).unwrap();

        let deadline = Instant::now() + Duration::from_secs(5);
        while !matches!(p.mpv.wait_event(0.1), Some(Ok(Event::FileLoaded))) {
            assert!(Instant::now() < deadline, "the file never loaded");
        }
        p.load_ended(true);
        std::thread::sleep(Duration::from_millis(500));

        let at = p.mpv.get_property::<f64>("time-pos").unwrap();
        assert!((at - 20.0).abs() < 0.5, "at {at}");
    }

    /// The next song is queued while the current one still loads. When that load
    /// fails, the queued song must not start by itself.
    #[test]
    fn failed_load_does_not_start_the_next_track() {
        unsafe { libc::setlocale(libc::LC_NUMERIC, c"C".as_ptr()) };
        let mpv = Mpv::with_initializer(|init| {
            init.set_property("ao", "null")?;
            init.set_property("vid", "no")?;
            init.set_property("idle", "yes")?;
            init.set_property("prefetch-playlist", "yes")?;
            Ok(())
        })
        .unwrap();
        let p = Player {
            mpv,
            next_queued: Mutex::new(false),
            volume: Mutex::new(1.0),
            volume_set_at: Mutex::new(Instant::now()),
            loading: Mutex::new(None),
            waiting_next: Mutex::new(None),
        };

        // Accepts the connection and closes it a moment later, without an answer.
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/song", server.local_addr().unwrap());
        std::thread::spawn(move || {
            for connection in server.incoming() {
                std::thread::sleep(Duration::from_millis(300));
                drop(connection);
            }
        });

        p.load(&url).unwrap();
        p.set_next("av://lavfi:sine=duration=60".into(), HashMap::new()).unwrap();

        let mut failed = false;
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            match p.mpv.wait_event(0.1) {
                Some(Err(libmpv2::Error::Raw(_))) => {
                    p.load_failed();
                    failed = true;
                }
                Some(Ok(Event::PlaybackRestart)) => panic!("the next track started"),
                _ => {}
            }
        }
        assert!(failed, "the load did not fail");
        assert!(p.mpv.get_property::<bool>("idle-active").unwrap());
    }

    /// The same early request must still join the two songs when the load succeeds.
    #[test]
    fn next_track_follows_a_song_that_loaded() {
        unsafe { libc::setlocale(libc::LC_NUMERIC, c"C".as_ptr()) };
        let mpv = Mpv::with_initializer(|init| {
            init.set_property("ao", "null")?;
            init.set_property("vid", "no")?;
            init.set_property("idle", "yes")?;
            Ok(())
        })
        .unwrap();
        let p = Player {
            mpv,
            next_queued: Mutex::new(false),
            volume: Mutex::new(1.0),
            volume_set_at: Mutex::new(Instant::now()),
            loading: Mutex::new(None),
            waiting_next: Mutex::new(None),
        };

        p.load("av://lavfi:sine=duration=1").unwrap();
        p.set_next("av://lavfi:sine=duration=60".into(), HashMap::new()).unwrap();

        let mut loaded = 0;
        let deadline = Instant::now() + Duration::from_secs(5);
        while loaded < 2 {
            assert!(Instant::now() < deadline, "the next track never started");
            if let Some(Ok(Event::FileLoaded)) = p.mpv.wait_event(0.1) {
                loaded += 1;
                p.load_ended(true);
            }
        }
    }
}
