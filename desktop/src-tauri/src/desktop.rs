//! Desktop integration: the settings file, window memory, the tray icon and
//! MPRIS (media keys and the desktop's media controls).
//!
//! Every behaviour here has a switch in `DesktopSettings`, edited from
//! Settings › Desktop in the app. The settings live in a JSON file that this
//! side reads before any page exists, because the window itself (size, hidden
//! at start) depends on them.

use std::{
    fs,
    path::PathBuf,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::json;
use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
    SeekDirection,
};
use tauri::{
    AppHandle, Emitter, Manager, Window, WindowEvent,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

const TRAY_ID: &str = "main";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DesktopSettings {
    /// Media keys and the desktop's media widgets (MPRIS).
    pub mpris: bool,
    pub tray_icon: bool,
    /// The window's close button hides it to the tray instead of quitting.
    pub close_to_tray: bool,
    pub start_minimized: bool,
    /// Size and position come back the way they were left.
    pub remember_window: bool,
    pub always_on_top: bool,
    pub keyboard_shortcuts: bool,
    pub seek_step_sec: f64,
    /// Percent of full volume per key press.
    pub volume_step: f64,
    /// mpv's device name; "auto" is the system's choice.
    pub audio_device: String,
    pub show_volume: bool,
    /// Appear as a place to cast to (UPnP/DLNA), in the phone's Output sheet.
    pub renderer: bool,
    pub renderer_name: String,
    /// Made once and kept: the device's identity on the network.
    pub renderer_uuid: String,
    /// Look for a new version at start.
    pub update_check: bool,
    /// A read-only GitHub token for the private repository.
    pub update_token: String,
    /// List the app in the application menu and search (AppImage only).
    pub app_menu_entry: bool,
    /// Queue or lyrics beside the library, in a window wide enough.
    pub side_panel: bool,
    pub right_click_menu: bool,
    /// Ctrl+K.
    pub quick_search: bool,
    /// A small window that stays on top (the same window, shrunk).
    pub mini_window: bool,
    /// A notification at every change of song.
    pub song_popup: bool,
    /// Bars that follow the music, in the full player.
    pub visualizer: bool,
    /// Offer network speakers in the Output sheet.
    pub cast_to_speakers: bool,
    pub listening_stats: bool,
    pub smart_playlists: bool,
    pub global_hotkeys: bool,
    pub drag_to_playlist: bool,
    /// Start when the user logs in, out of the way.
    pub autostart: bool,
    /// The year whose Wrapped card was closed. Kept here as well, as this is
    /// written at once and the web view's storage is not.
    pub wrapped_closed: u32,
    /// Action → keys ("Ctrl+Alt+P"); an empty text is an action turned off.
    pub hotkeys: std::collections::BTreeMap<String, String>,
}

impl Default for DesktopSettings {
    fn default() -> Self {
        Self {
            mpris: true,
            tray_icon: true,
            close_to_tray: true,
            start_minimized: false,
            remember_window: true,
            always_on_top: false,
            keyboard_shortcuts: true,
            seek_step_sec: 5.0,
            volume_step: 5.0,
            audio_device: "auto".into(),
            show_volume: true,
            renderer: true,
            renderer_name: "Resonus Desktop".into(),
            renderer_uuid: String::new(),
            update_check: true,
            update_token: String::new(),
            app_menu_entry: true,
            side_panel: true,
            right_click_menu: true,
            quick_search: true,
            mini_window: true,
            song_popup: false,
            visualizer: false,
            cast_to_speakers: true,
            listening_stats: true,
            smart_playlists: true,
            global_hotkeys: true,
            drag_to_playlist: true,
            autostart: false,
            wrapped_closed: 0,
            hotkeys: crate::hotkeys::DEFAULTS.iter().map(|(a, k)| (a.to_string(), k.to_string())).collect(),
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct WindowState {
    /// Logical pixels.
    width: f64,
    height: f64,
    x: Option<f64>,
    y: Option<f64>,
    maximized: bool,
}

#[derive(Default, Clone)]
struct MprisMeta {
    title: String,
    artist: String,
    album: String,
    cover_url: String,
    duration_ms: f64,
}

pub struct Desktop {
    dir: PathBuf,
    settings: Mutex<DesktopSettings>,
    window_state: Mutex<WindowState>,
    last_window_save: Mutex<Instant>,
    mpris: Mutex<Option<MediaControls>>,
    /// Kept so MPRIS can be switched on later and show what is playing.
    meta: Mutex<Option<MprisMeta>>,
    playback: Mutex<Option<(String, f64)>>,
    /// Set while the window is the mini window, whose size is not remembered.
    mini: AtomicBool,
}

fn read_json<T: for<'de> Deserialize<'de> + Default>(path: &PathBuf) -> T {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn write_json<T: Serialize>(path: &PathBuf, value: &T) {
    if let Ok(s) = serde_json::to_string_pretty(value) {
        let _ = fs::write(path, s);
        // Holds a token: for the user alone. (On Windows the user's own folder
        // is closed to others already.)
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
        }
    }
}

impl Desktop {
    pub fn load(dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(&dir);
        let mut settings: DesktopSettings = read_json(&dir.join("desktop.json"));
        if settings.renderer_uuid.is_empty() {
            settings.renderer_uuid = uuid::Uuid::new_v4().to_string();
            write_json(&dir.join("desktop.json"), &settings);
        }
        Self {
            settings: Mutex::new(settings),
            window_state: Mutex::new(read_json(&dir.join("window.json"))),
            dir,
            last_window_save: Mutex::new(Instant::now()),
            mpris: Mutex::new(None),
            meta: Mutex::new(None),
            playback: Mutex::new(None),
            mini: AtomicBool::new(false),
        }
    }

    pub fn settings(&self) -> DesktopSettings {
        self.settings.lock().unwrap().clone()
    }

    /// Where the window opens: the remembered size, if that is switched on.
    pub fn initial_window(&self) -> Option<(f64, f64, Option<(f64, f64)>, bool)> {
        if !self.settings().remember_window {
            return None;
        }
        let w = self.window_state.lock().unwrap().clone();
        (w.width >= 200.0 && w.height >= 200.0).then(|| {
            let pos = match (w.x, w.y) {
                // A window left off-screen would be lost.
                (Some(x), Some(y)) if x >= 0.0 && y >= 0.0 => Some((x, y)),
                _ => None,
            };
            (w.width, w.height, pos, w.maximized)
        })
    }
}

// ── Window ──────────────────────────────────────────────────────────────────

pub fn show_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

pub fn toggle_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        if w.is_visible().unwrap_or(true) && !w.is_minimized().unwrap_or(false) {
            let _ = w.hide();
        } else {
            show_window(app);
        }
    }
}

fn save_window_state(window: &Window, force: bool) {
    let d = window.state::<Desktop>();
    if !d.settings().remember_window || d.mini.load(Ordering::Relaxed) {
        return;
    }
    {
        let mut last = d.last_window_save.lock().unwrap();
        if !force && last.elapsed() < Duration::from_millis(500) {
            return;
        }
        *last = Instant::now();
    }
    if window.is_minimized().unwrap_or(false) || !window.is_visible().unwrap_or(true) {
        return;
    }
    let mut state = d.window_state.lock().unwrap();
    state.maximized = window.is_maximized().unwrap_or(false);
    // A maximized window's size is the screen's: keep the one before it.
    if !state.maximized {
        let scale = window.scale_factor().unwrap_or(1.0);
        if let Ok(size) = window.inner_size() {
            let logical = size.to_logical::<f64>(scale);
            state.width = logical.width;
            state.height = logical.height;
        }
        if let Ok(pos) = window.outer_position() {
            let logical = pos.to_logical::<f64>(scale);
            state.x = Some(logical.x);
            state.y = Some(logical.y);
        }
    }
    write_json(&d.dir.join("window.json"), &*state);
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    match event {
        WindowEvent::Resized(_) | WindowEvent::Moved(_) => save_window_state(window, false),
        WindowEvent::CloseRequested { api, .. } => {
            let s = window.state::<Desktop>().settings();
            if s.close_to_tray && s.tray_icon {
                api.prevent_close();
                save_window_state(window, true);
                let _ = window.hide();
            } else {
                save_window_state(window, true);
            }
        }
        _ => {}
    }
}

/// Applies what the settings say about a window that already exists.
fn apply_window(app: &AppHandle, s: &DesktopSettings) {
    if let Some(w) = app.get_webview_window("main") {
        let mini = app.state::<Desktop>().mini.load(Ordering::Relaxed);
        let _ = w.set_always_on_top(s.always_on_top || mini);
    }
}

/// The mini window's size, and the smallest the ordinary one may be (as in
/// tauri.conf.json).
const MINI: (f64, f64) = (380.0, 112.0);
const MIN: (f64, f64) = (320.0, 480.0);

/// Turns the window into the mini window and back. It is the same window, made
/// small and kept on top: a second one would load the whole app again.
#[tauri::command]
pub async fn mini_window(app: AppHandle, on: bool, width: f64, height: f64, maximized: bool) -> Result<(), String> {
    let w = app.get_webview_window("main").ok_or("no window")?;
    let d = app.state::<Desktop>();
    let e = |e: tauri::Error| e.to_string();
    let size = |(w, h): (f64, f64)| tauri::LogicalSize::new(w, h);
    if on {
        save_window_state(&w.as_ref().window(), true);
        d.mini.store(true, Ordering::Relaxed);
        w.unmaximize().map_err(e)?;
        w.set_min_size(Some(size(MINI))).map_err(e)?;
        w.set_decorations(false).map_err(e)?;
        w.set_size(size(MINI)).map_err(e)?;
        w.set_always_on_top(true).map_err(e)?;
    } else {
        w.set_decorations(true).map_err(e)?;
        w.set_size(size((width.max(MIN.0), height.max(MIN.1)))).map_err(e)?;
        w.set_min_size(Some(size(MIN))).map_err(e)?;
        if maximized {
            w.maximize().map_err(e)?;
        }
        d.mini.store(false, Ordering::Relaxed);
        apply_window(&app, &d.settings());
    }
    Ok(())
}

/// Runs once the window exists: start minimized, always on top.
/// What the login entry starts the app with.
pub const AT_LOGIN: &str = "--autostart";

/// The login entry, written again each time so it names where the app is now.
fn apply_autostart(app: &AppHandle, on: bool) {
    use tauri_plugin_autostart::ManagerExt;
    let auto = app.autolaunch();
    let done = if on {
        auto.enable()
    } else if auto.is_enabled().unwrap_or(false) {
        auto.disable()
    } else {
        Ok(())
    };
    if let Err(e) = done {
        log::warn!("autostart: {e}");
    }
}

pub fn after_window_built(app: &AppHandle) {
    let s = app.state::<Desktop>().settings();
    apply_window(app, &s);
    apply_autostart(app, s.autostart);
    if let Some(w) = app.get_webview_window("main") {
        if s.start_minimized || std::env::args().any(|a| a == AT_LOGIN) {
            // With a tray there is somewhere to find it again; without one it
            // would be lost, so it only minimizes.
            if s.tray_icon {
                let _ = w.hide();
            } else {
                let _ = w.minimize();
            }
        } else {
            let _ = w.show();
            let _ = w.set_focus();
        }
    }
}

// ── A window that stayed blank ──────────────────────────────────────────────

/// Set once the page's script has run.
static PAGE_READY: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn page_ready() {
    PAGE_READY.store(true, Ordering::Relaxed);
}

/// Now and then WebKitGTK leaves the window white: the page never loaded, or its
/// web process died. Only a new start helped, so load it again by itself.
pub fn watch_page(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else { return };
    #[cfg(target_os = "linux")]
    let _ = window.with_webview(|webview| {
        use webkit2gtk::WebViewExt;
        let last = std::cell::Cell::new(None::<Instant>);
        webview.inner().connect_web_process_terminated(move |page, why| {
            eprintln!("The page's process ended ({why:?})");
            // Not again at once: a page that dies on every load would loop.
            if last.get().is_none_or(|t| t.elapsed() > Duration::from_secs(60)) {
                last.set(Some(Instant::now()));
                page.reload();
            }
        });
    });
    // Under `tauri dev` the first bundle may take minutes.
    if cfg!(debug_assertions) {
        return;
    }
    std::thread::spawn(move || {
        // Twice at most, the second time with more patience for a slow machine.
        for seconds in [10, 30] {
            std::thread::sleep(Duration::from_secs(seconds));
            if PAGE_READY.load(Ordering::Relaxed) {
                return;
            }
            eprintln!("The page did not load in {seconds} s, loading it again");
            let _ = window.reload();
        }
    });
}

// ── Tray ────────────────────────────────────────────────────────────────────

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Show / hide window", true, None::<&str>)?;
    let mini = MenuItem::with_id(app, "mini", "Mini window", true, None::<&str>)?;
    let play = MenuItem::with_id(app, "playpause", "Play / pause", true, None::<&str>)?;
    let prev = MenuItem::with_id(app, "previous", "Previous", true, None::<&str>)?;
    let next = MenuItem::with_id(app, "next", "Next", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&show, &mini, &sep1, &play, &prev, &next, &sep2, &quit])?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Resonus Desktop")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => toggle_window(app),
            "mini" => {
                show_window(app);
                command(app, json!({ "cmd": "miniWindow" }));
            }
            "playpause" => command(app, json!({ "cmd": "toggle" })),
            "previous" => command(app, json!({ "cmd": "previous" })),
            "next" => command(app, json!({ "cmd": "next" })),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    let tray = builder.build(app)?;
    tray.set_visible(app.state::<Desktop>().settings().tray_icon)?;
    Ok(())
}

// ── Media commands (tray, media keys) → the page ────────────────────────────

fn command(app: &AppHandle, payload: serde_json::Value) {
    let _ = app.emit("media-command", payload);
}

// ── MPRIS ───────────────────────────────────────────────────────────────────

fn start_mpris(app: &AppHandle, d: &Desktop) {
    let mut slot = d.mpris.lock().unwrap();
    if slot.is_some() {
        return;
    }
    // Windows' media controls belong to a window.
    #[cfg(windows)]
    let hwnd = app.get_webview_window("main").and_then(|w| w.hwnd().ok()).map(|h| h.0 as *mut std::ffi::c_void);
    #[cfg(windows)]
    if hwnd.is_none() {
        return;
    }
    #[cfg(not(windows))]
    let hwnd = None;
    let config = PlatformConfig {
        display_name: "Resonus Desktop",
        dbus_name: "resonus_desktop",
        hwnd,
    };
    let Ok(mut controls) = MediaControls::new(config) else {
        log::warn!("MPRIS: could not register on the session bus");
        return;
    };
    let handle = app.clone();
    let attached = controls.attach(move |event| match event {
        MediaControlEvent::Play => command(&handle, json!({ "cmd": "play" })),
        MediaControlEvent::Pause => command(&handle, json!({ "cmd": "pause" })),
        MediaControlEvent::Toggle => command(&handle, json!({ "cmd": "toggle" })),
        MediaControlEvent::Stop => command(&handle, json!({ "cmd": "pause" })),
        MediaControlEvent::Next => command(&handle, json!({ "cmd": "next" })),
        MediaControlEvent::Previous => command(&handle, json!({ "cmd": "previous" })),
        MediaControlEvent::Seek(dir) => command(
            &handle,
            json!({ "cmd": "seekBy", "seconds": if dir == SeekDirection::Forward { 5.0 } else { -5.0 } }),
        ),
        MediaControlEvent::SeekBy(dir, by) => {
            let secs = by.as_secs_f64();
            command(
                &handle,
                json!({ "cmd": "seekBy", "seconds": if dir == SeekDirection::Forward { secs } else { -secs } }),
            )
        }
        MediaControlEvent::SetPosition(MediaPosition(pos)) => {
            command(&handle, json!({ "cmd": "setPosition", "seconds": pos.as_secs_f64() }))
        }
        MediaControlEvent::Raise => show_window(&handle),
        MediaControlEvent::Quit => handle.exit(0),
        _ => {}
    });
    if attached.is_err() {
        log::warn!("MPRIS: could not attach");
        return;
    }
    *slot = Some(controls);
    drop(slot);
    push_mpris(d);
}

fn stop_mpris(d: &Desktop) {
    // Dropping detaches, and the player disappears from the desktop's widgets.
    *d.mpris.lock().unwrap() = None;
}

/// Sends what is stored to MPRIS, if it is on.
fn push_mpris(d: &Desktop) {
    let mut guard = d.mpris.lock().unwrap();
    let Some(controls) = guard.as_mut() else { return };
    match d.meta.lock().unwrap().as_ref() {
        Some(m) => {
            let _ = controls.set_metadata(MediaMetadata {
                title: Some(&m.title),
                artist: Some(&m.artist),
                album: Some(&m.album),
                cover_url: (!m.cover_url.is_empty()).then_some(m.cover_url.as_str()),
                duration: (m.duration_ms > 0.0)
                    .then(|| Duration::from_secs_f64(m.duration_ms / 1000.0)),
            });
        }
        None => {
            let _ = controls.set_metadata(MediaMetadata::default());
        }
    }
    drop(guard);
    push_playback(d);
}

/// Sends only the state and position, which change far more often than the song.
fn push_playback(d: &Desktop) {
    let mut guard = d.mpris.lock().unwrap();
    let Some(controls) = guard.as_mut() else { return };
    let playback = match d.playback.lock().unwrap().as_ref() {
        Some((state, pos)) => {
            let progress = Some(MediaPosition(Duration::from_secs_f64(pos.max(0.0))));
            match state.as_str() {
                "playing" => MediaPlayback::Playing { progress },
                "paused" => MediaPlayback::Paused { progress },
                _ => MediaPlayback::Stopped,
            }
        }
        None => MediaPlayback::Stopped,
    };
    let _ = controls.set_playback(playback);
}

#[tauri::command]
pub fn mpris_set_metadata(
    d: tauri::State<'_, Desktop>,
    title: String,
    artist: String,
    album: String,
    cover_url: String,
    duration_ms: f64,
) {
    *d.meta.lock().unwrap() = Some(MprisMeta { title, artist, album, cover_url, duration_ms });
    push_mpris(&d);
}

/// `state`: "playing", "paused" or "stopped".
#[tauri::command]
pub fn mpris_set_playback(d: tauri::State<'_, Desktop>, state: String, position_sec: f64) {
    *d.playback.lock().unwrap() = Some((state, position_sec));
    push_playback(&d);
}

#[tauri::command]
pub fn mpris_clear(d: tauri::State<'_, Desktop>) {
    *d.meta.lock().unwrap() = None;
    *d.playback.lock().unwrap() = None;
    push_mpris(&d);
}

// ── Settings commands ───────────────────────────────────────────────────────

#[tauri::command]
pub fn desktop_get_settings(d: tauri::State<'_, Desktop>) -> DesktopSettings {
    d.settings()
}

/// Saves the settings and applies them to the running app.
#[tauri::command]
pub fn desktop_set_settings(app: AppHandle, mut settings: DesktopSettings) {
    let d = app.state::<Desktop>();
    // The page does not own the device's identity.
    settings.renderer_uuid = d.settings().renderer_uuid;
    *d.settings.lock().unwrap() = settings.clone();
    write_json(&d.dir.join("desktop.json"), &settings);

    apply_window(&app, &settings);
    crate::audio::set_device_all(&app, &settings.audio_device);
    crate::renderer::apply(&app, settings.renderer, &settings.renderer_name, &settings.renderer_uuid);
    app_menu_entry(settings.app_menu_entry);
    apply_autostart(&app, settings.autostart);
    crate::hotkeys::apply(&app, settings.global_hotkeys, &settings.hotkeys);
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_visible(settings.tray_icon);
    }
    if settings.mpris {
        start_mpris(&app, &d);
    } else {
        stop_mpris(&d);
    }
    let _ = app.emit("desktop-settings", settings);
}

/// Called once at startup, after the state is managed.
pub fn start(app: &AppHandle) {
    let d = app.state::<Desktop>();
    let s = d.settings();
    crate::renderer::apply(app, s.renderer, &s.renderer_name, &s.renderer_uuid);
    app_menu_entry(s.app_menu_entry);
    crate::hotkeys::apply(app, s.global_hotkeys, &s.hotkeys);
    if d.settings().mpris {
        start_mpris(app, &d);
    }
}

// ── Folder picker ───────────────────────────────────────────────────────────

/// Asks for a folder with the system's dialog. None when it is dismissed.
#[tauri::command]
pub async fn pick_folder(app: AppHandle, start: Option<String>) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app.dialog().file().set_title("Choose a music folder");
        if let Some(dir) = start.filter(|d| std::path::Path::new(d).is_dir()) {
            dialog = dialog.set_directory(dir);
        }
        dialog
            .blocking_pick_folder()
            .and_then(|p| p.into_path().ok())
            .map(|p| crate::slashed(&p))
    })
    .await
    .map_err(|e| e.to_string())
}

/// What the cast renderer is playing, for the desktop's media controls. `None`
/// clears them.
pub fn remote_nowplaying(
    app: &AppHandle,
    meta: Option<(String, String, String, String, f64)>,
    playback: Option<(String, f64)>,
) {
    let d = app.state::<Desktop>();
    *d.meta.lock().unwrap() = meta.map(|(title, artist, album, cover_url, duration_ms)| MprisMeta {
        title,
        artist,
        album,
        cover_url,
        duration_ms,
    });
    *d.playback.lock().unwrap() = playback;
    push_mpris(&d);
}

/// Puts the app in the application menu and its search: a launcher entry in the
/// user's own applications folder that starts this AppImage. An AppImage does not
/// install one by itself. Written at every start, so it follows the file if it
/// is moved; removed when turned off. Not for a build that is not an AppImage.
fn app_menu_entry(on: bool) {
    let Some(appimage) = std::env::var_os("APPIMAGE") else { return };
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else { return };
    let data = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".local/share"));
    let entry = data.join("applications/resonus-desktop.desktop");
    let icon = data.join("icons/hicolor/128x128/apps/resonus-desktop.png");
    if !on {
        let _ = fs::remove_file(&entry);
        return;
    }
    // The icon comes out of the AppImage itself.
    if let Some(appdir) = std::env::var_os("APPDIR").map(PathBuf::from) {
        let from = appdir.join("usr/share/icons/hicolor/128x128/apps/resonus-desktop.png");
        if let Some(dir) = icon.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let _ = fs::copy(from, &icon);
    }
    let exec = appimage.to_string_lossy().replace('"', "\\\"");
    let text = format!(
        "[Desktop Entry]\nType=Application\nName=Resonus Desktop\nComment=A clean music player for your self-hosted server, and your local files.\nExec=\"{exec}\" %U\nIcon=resonus-desktop\nCategories=AudioVideo;Audio;Music;\nStartupWMClass=resonus-desktop\nTerminal=false\n"
    );
    if fs::read_to_string(&entry).ok().as_deref() != Some(text.as_str()) {
        if let Some(dir) = entry.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let _ = fs::write(&entry, text);
    }
}
