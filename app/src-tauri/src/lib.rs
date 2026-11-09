mod audio;
mod dmx;
mod title_bar;
mod video;
use dmx::DmxManager;
use std::sync::{Arc, Mutex};
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let dmx_manager = DmxManager {
        universe: Arc::new(Mutex::new(vec![0; 512])),
        write_port: Arc::new(Mutex::new(None)),
        read_port: Arc::new(Mutex::new(None)),
        current_transition: Arc::new(Mutex::new(None)),
    };

    // On lance le thread AVANT de lancer l'interface
    dmx::spawn_dmx_thread(&dmx_manager);

    tauri::Builder::default()
        .manage(dmx_manager)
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
            if let Some(window) = app.get_webview_window("main") {
                title_bar::apply_app_colors(&window);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            dmx::list_serial_ports,
            dmx::open_dmx_port,
            dmx::update_dmx_universe,
            dmx::close_dmx_port,
            dmx::get_dmx_state,
            dmx::start_dmx_transition,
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
            audio::set_master_volume
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
