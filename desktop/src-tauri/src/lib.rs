// Resonus Desktop: Tauri shell around the Expo web build.
// Native features that Resonus has as Expo modules on Android (audio engine,
// casting, Discord, MPRIS, ...) live in Rust modules next to this file and are
// reached from JS through the shims in `desktop/shims/`. See desktop/README.md.

mod audio;
mod db;
mod desktop;
mod castout;
mod discord;
mod fs;
mod hotkeys;
mod popup;
mod renderer;
mod updater;

use tauri::Manager;

/// The page works with `/` everywhere; Windows takes it as well as `\`.
pub(crate) fn slashed(path: &std::path::Path) -> String {
    let s = path.to_string_lossy();
    if cfg!(windows) { s.replace('\\', "/") } else { s.into_owned() }
}

pub fn run() {
    // WebKitGTK's DMA-BUF renderer leaves unpainted patches (grey boxes in the
    // scaled settings previews) on NVIDIA under Wayland. The plain renderer
    // paints correctly; a value already set by the user is left alone.
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        // SAFETY: first thing in the process, before any other thread exists.
        unsafe { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1") };
    }
    // glibc gives every busy thread its own 64 MB pool and seldom hands back what
    // a song's buffer took from it. Two pools are plenty for this process.
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    // SAFETY: only sets a number inside malloc.
    unsafe {
        libc::mallopt(libc::M_ARENA_MAX, 2);
    }
    tauri::Builder::default()
        // Server requests go through Rust: the page's origin is tauri://localhost,
        // and a Navidrome or Jellyfin server does not send CORS headers for it.
        // First, as it asks: a second start shows the running one instead.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| desktop::show_window(app)))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec![desktop::AT_LOGIN])))
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .register_uri_scheme_protocol("rfs", |_ctx, req| fs::handle_protocol(req))
        .manage(fs::Downloads::default())
        .manage(db::Dbs::default())
        .manage(audio::Players::default())
        .manage(audio::Fx::default())
        .manage(renderer::Renderer::default())
        .manage(hotkeys::Hotkeys::default())
        .manage(popup::Popup::default())
        .manage(castout::CastOut::default())
        .on_window_event(desktop::on_window_event)
        .invoke_handler(tauri::generate_handler![
            fs::fs_download,
            fs::fs_download_cancel,
            fs::debug_log,
            fs::copy_song,
            db::db_open,
            db::db_close,
            db::db_exec,
            db::db_run,
            db::db_query,
            audio::audio_create,
            audio::audio_load,
            audio::audio_set_next,
            audio::audio_clear_next,
            audio::audio_set_paused,
            audio::audio_seek,
            audio::audio_set_volume,
            audio::audio_set_rate,
            audio::audio_set_loop,
            audio::audio_remove,
            audio::audio_set_eq,
            audio::audio_devices,
            audio::audio_set_visualizer,
            audio::audio_levels,
            desktop::pick_folder,
            renderer::renderer_set_volume,
            renderer::renderer_cmd,
            updater::updater_versions,
            updater::updater_install,
            desktop::desktop_get_settings,
            desktop::desktop_set_settings,
            desktop::mpris_set_metadata,
            desktop::mpris_set_playback,
            desktop::mpris_clear,
            desktop::mini_window,
            discord::discord_set,
            discord::discord_clear,
            hotkeys::hotkeys_status,
            hotkeys::hotkeys_defaults,
            popup::song_popup,
            castout::cast_search,
            castout::cast_connect,
            castout::cast_disconnect,
            castout::cast_load_queue,
            castout::cast_sync_queue,
            castout::cast_cmd,
            castout::cast_get_volume,
            castout::cast_set_play_mode,
            desktop::page_ready
        ])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            // The shims need the app's folders synchronously, before any page
            // script runs (`documentDirectory` is a constant in expo-file-system).
            let doc = app.path().app_data_dir()?;
            let cache = app.path().app_cache_dir()?;
            std::fs::create_dir_all(&doc)?;
            std::fs::create_dir_all(&cache)?;
            let mut script = format!(
                "window.__RESONUS__ = {};",
                serde_json::json!({
                    "documentDir": format!("{}/", slashed(&doc)),
                    "cacheDir": format!("{}/", slashed(&cache)),
                    "musicDir": app.path().audio_dir().ok().map(|d| slashed(&d)),
                })
            );
            // RESONUS_SELFTEST=1 runs desktop/selftest.js in the page and prints
            // its results to the terminal. Development aid only.
            if std::env::var_os("RESONUS_SELFTEST").is_some() {
                script.push_str("window.__RESONUS_SELFTEST__ = true;");
                if std::env::var("RESONUS_SELFTEST_MPRIS").is_ok() {
                    script.push_str("window.__RESONUS_MPRIS__ = true;");
                }
                let audio_dir = std::env::var("RESONUS_SELFTEST_AUDIO").unwrap_or_default();
                script.push_str(&include_str!("../../selftest.js").replace(
                    "__AUDIO_DIR__",
                    if audio_dir.is_empty() { "__none__" } else { &audio_dir },
                ));
            }

            // RESONUS_EVAL=<file> appends a script to the page. Development aid only.
            if let Some(f) = std::env::var_os("RESONUS_EVAL") {
                if let Ok(js) = std::fs::read_to_string(f) {
                    script.push_str(&js);
                }
            }

            // Settings first: the window's size and whether it shows at all
            // depend on them (desktop.rs).
            app.manage(desktop::Desktop::load(app.path().app_config_dir()?));
            let mut window =
                tauri::WebviewWindowBuilder::from_config(app.handle(), &app.config().app.windows[0])?
                    .initialization_script(script)
                    // Shown by `after_window_built`, once it is known whether
                    // it starts minimized.
                    .visible(false);
            if let Some((w, h, pos, maximized)) = app.state::<desktop::Desktop>().initial_window() {
                window = window.inner_size(w, h).maximized(maximized);
                if let Some((x, y)) = pos {
                    window = window.position(x, y);
                }
            }
            window.build()?;
            desktop::setup_tray(app.handle())?;
            desktop::after_window_built(app.handle());
            desktop::watch_page(app.handle());
            app.manage(discord::Discord::start(app.handle().clone()));
            desktop::start(app.handle());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Resonus Desktop");
}
