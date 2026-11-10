mod audio;
mod dmx;
mod enttec;
mod firmware_update;
mod live_media;
mod media;
mod project_pack;
mod title_bar;
mod video;
use dmx::DmxManager;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(DmxManager::new())
        .manage(audio::AudioHandler::new())
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(tauri_plugin_log::log::LevelFilter::Info)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepOne) // Garde le log actuel + le précédent
                .max_file_size(10_000_000) // 10 Mo max par fichier
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // Les threads DMX ont besoin de l'AppHandle pour prévenir l'interface
            dmx::spawn_dmx_thread(app.state::<DmxManager>().inner(), app.handle().clone());

            if let Some(window) = app.get_webview_window("main") {
                title_bar::apply_app_colors(&window);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            dmx::list_serial_ports,
            dmx::open_dmx_port,
            dmx::update_dmx_firmware,
            dmx::update_dmx_universe,
            dmx::close_dmx_port,
            dmx::get_dmx_state,
            dmx::start_dmx_transition,
            dmx::set_dmx_master,
            dmx::set_dmx_output_channels,
            video::get_available_monitors,
            video::open_projection_window,
            video::close_projection_window,
            audio::play_audio,
            audio::pause_audio,
            audio::resume_audio,
            audio::stop_audio,
            audio::pause_all_audio,
            audio::resume_all_audio,
            audio::stop_all_audio,
            audio::set_volume_audio,
            audio::set_master_volume,
            audio::preload_audio,
            audio::clear_audio_preload,
            live_media::prepare_live_media,
            live_media::cancel_live_media_preparation,
            media::check_media_files,
            project_pack::export_project_pack,
            project_pack::read_project_pack,
            project_pack::import_project_pack
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
