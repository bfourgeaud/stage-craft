use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use serialport::SerialPort;
use tauri::{State};

pub struct DmxManager {
    pub universe: Arc<Mutex<Vec<u8>>>,
    pub port: Arc<Mutex<Option<Box<dyn SerialPort>>>>,
}

#[tauri::command]
fn list_serial_ports() -> Vec<String> {
    serialport::available_ports()
        .unwrap_or_default()
        .into_iter()
        .map(|p| p.port_name)
        .collect()
}

#[tauri::command]
fn open_dmx_port(state: State<'_, DmxManager>, path: String) -> Result<(), String> {
    let port = serialport::new(path, 115200)
        .timeout(Duration::from_millis(10))
        .stop_bits(serialport::StopBits::Two)
        .data_bits(serialport::DataBits::Eight)
        .parity(serialport::Parity::None)
        .open()
        .map_err(|e| e.to_string())?;

    let mut lock = state.port.lock().unwrap();
    *lock = Some(port);
    Ok(())
}

#[tauri::command]
fn get_dmx_state(state: State<'_, DmxManager>) -> (bool, Vec<u8>) {
    let port_lock = state.port.lock().unwrap();
    let universe_lock = state.universe.lock().unwrap();
    (port_lock.is_some(), universe_lock.clone())
}

#[tauri::command]
fn close_dmx_port(state: State<'_, DmxManager>) -> Result<(), String> {
    let mut lock = state.port.lock().unwrap();
    *lock = None; 
    Ok(())
}

#[tauri::command]
fn update_dmx_universe(state: State<'_, DmxManager>, new_universe: Vec<u8>) {
    let mut universe = state.universe.lock().unwrap();
    // On s'assure de toujours avoir 512 canaux
    let mut sanitized = new_universe;
    sanitized.resize(512, 0);
    *universe = sanitized;
}

// Le moteur de rendu DMX (Thread séparé)
pub fn spawn_dmx_thread(manager: &DmxManager) {
    let universe_clone = Arc::clone(&manager.universe);
    let port_clone = Arc::clone(&manager.port);

    thread::spawn(move || {
        loop {
            // 1. Récupération des données (verrouillage court)
            let current_universe = {
                let universe_lock = universe_clone.lock().unwrap();
                universe_lock.clone()
            };

            // 2. Tentative d'envoi si le port existe
            let mut port_lock = port_clone.lock().unwrap();
            if let Some(port) = port_lock.as_mut() {
                let mut packet = Vec::with_capacity(current_universe.len() + 5);
                packet.push(0x7E); // Start
                packet.push(6);    // Label DMX Output
                packet.push((current_universe.len() & 0xFF) as u8);
                packet.push(((current_universe.len() >> 8) & 0xFF) as u8);
                packet.extend_from_slice(&current_universe);
                packet.push(0xE7); // End

                if let Err(e) = port.write_all(&packet) {
                    eprintln!("Erreur d'écriture DMX: {}", e);
                    // Optionnel : on pourrait forcer la déconnexion ici si l'erreur est fatale
                }
            }
            
            // 3. Libération explicite du verrou avant le sleep pour laisser la main à open/close
            drop(port_lock);
            
            // 4. Fréquence de rafraîchissement (30ms = ~33Hz)
            // C'est le compromis idéal pour du théâtre (fluide et stable)
            thread::sleep(Duration::from_millis(30));
        }
    });
}


#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let dmx_manager = DmxManager {
        universe: Arc::new(Mutex::new(vec![0; 512])),
        port: Arc::new(Mutex::new(None)),
    };

    // On lance le thread AVANT de lancer l'interface
    spawn_dmx_thread(&dmx_manager);

    tauri::Builder::default()
        .manage(dmx_manager)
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
        .invoke_handler(tauri::generate_handler![list_serial_ports, open_dmx_port, update_dmx_universe, close_dmx_port, get_dmx_state])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
