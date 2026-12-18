mod app_update;
mod audio;
mod cues;
mod diagnostics;
mod dmx;
mod enttec;
mod firmware_update;
mod levels;
mod live_media;
mod live_resume;
mod media;
mod midi;
mod midi_map;
mod playback;
mod power;
mod project_file;
mod project_pack;
mod title_bar;
mod video;
use dmx::DmxManager;
use tauri::Manager;
use tauri_plugin_log::{RotationStrategy, Target, TargetKind, TimezoneStrategy};

/// Log files kept in the log folder, besides the current one.
const KEPT_LOG_FILES: usize = 5;
const MAX_LOG_FILE_BYTES: u128 = 10_000_000;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(DmxManager::new())
        .manage(audio::AudioHandler::new())
        .manage(power::KeepAwake::default())
        .manage(app_update::AppUpdates::default())
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(tauri_plugin_log::log::LevelFilter::Info)
                .targets([
                    Target::new(TargetKind::Stdout),
                    Target::new(TargetKind::LogDir { file_name: None }),
                ])
                // Times of the show, not UTC: easier to match with what happened.
                .timezone_strategy(TimezoneStrategy::UseLocal)
                .rotation_strategy(RotationStrategy::KeepSome(KEPT_LOG_FILES))
                .max_file_size(MAX_LOG_FILE_BYTES)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            match app.path().app_log_dir() {
                Ok(log_dir) => diagnostics::install_panic_hook(log_dir),
                Err(e) => log::error!(
                    "[Crash report] No log folder, panics are not reported: {}",
                    e
                ),
            }
            log::info!("StageCraft {} started", env!("CARGO_PKG_VERSION"));

            // Les threads DMX ont besoin de l'AppHandle pour prévenir l'interface
            dmx::spawn_dmx_thread(app.state::<DmxManager>().inner(), app.handle().clone());
            // Reports the sounds played to the end (`audio-ended`).
            audio::spawn_end_watcher(app.handle().clone());
            app.manage(playback::PlaybackEngine::start(app.handle().clone())?);
            app.manage(midi::Midi::start(app.handle().clone())?);

            if let Some(window) = app.get_webview_window("main") {
                title_bar::apply_app_colors(&window);
            }
            Ok(())
        })
        // The main window is the app: closing it (after the confirmations of
        // `use-close-guard.ts`) also closes the projection window.
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                log::info!("StageCraft closed");
                // Closed on purpose: no show to resume at the next launch.
                live_resume::save(window.app_handle(), None);
                window.app_handle().exit(0);
            }
        })
        .invoke_handler(tauri::generate_handler![
            dmx::list_serial_ports,
            dmx::open_dmx_port,
            dmx::update_dmx_firmware,
            dmx::update_dmx_universe,
            dmx::close_dmx_port,
            dmx::get_dmx_state,
            dmx::get_dmx_output,
            dmx::start_dmx_transition,
            dmx::set_dmx_master_channels,
            dmx::set_dmx_blackout,
            dmx::emergency_stop,
            dmx::set_dmx_output_channels,
            video::get_available_monitors,
            video::open_projection_window,
            video::close_projection_window,
            playback::playback_go_live,
            playback::playback_play,
            playback::playback_go,
            playback::playback_go_to,
            playback::playback_skip_wait,
            playback::playback_pause,
            playback::playback_resume,
            playback::playback_stop,
            playback::playback_end_live,
            playback::get_playback_state,
            audio::play_audio,
            audio::pause_audio,
            audio::resume_audio,
            audio::stop_audio,
            audio::fade_out_audio,
            audio::get_audio_progress,
            audio::set_volume_audio,
            levels::set_light_master,
            levels::set_sound_master,
            levels::get_levels,
            midi::get_midi_state,
            midi::midi_setup,
            midi::midi_learn,
            midi::midi_replace,
            midi::midi_unbind,
            midi::midi_forget,
            midi::midi_set_confirming,
            #[cfg(debug_assertions)]
            midi::midi_simulate,
            audio::preload_audio,
            audio::clear_audio_preload,
            audio::check_audio_output,
            live_media::prepare_live_media,
            live_media::cancel_live_media_preparation,
            media::check_media_files,
            project_file::save_project_file,
            project_file::write_recovery,
            project_file::read_recovery,
            project_file::clear_recovery,
            live_resume::read_live_position,
            live_resume::clear_live_position,
            project_pack::export_project_pack,
            project_pack::read_project_pack,
            project_pack::import_project_pack,
            power::set_keep_awake,
            app_update::check_app_update,
            app_update::download_app_update,
            app_update::cancel_app_update,
            app_update::install_app_update,
            diagnostics::report_frontend_error,
            diagnostics::open_logs_folder
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
