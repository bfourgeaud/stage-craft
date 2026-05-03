use std::thread;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use serialport::SerialPort;
use tauri::{State};

pub struct Transition {
    pub start_universe: Vec<u8>,
    pub target_universe: Vec<u8>,
    pub start_time: Instant,
    pub duration: Duration,
    pub easing: String,
}

pub struct DmxManager {
    pub universe: Arc<Mutex<Vec<u8>>>,
    pub port: Arc<Mutex<Option<Box<dyn SerialPort>>>>,
    pub current_transition: Arc<Mutex<Option<Transition>>>,
}

#[tauri::command]
pub fn start_dmx_transition(state: State<'_, DmxManager>, target_universe: Vec<u8>, duration_ms: u64, easing: String) {
    let current_u = state.universe.lock().unwrap().clone();
    let mut target = target_universe;
    target.resize(512, 0);

    println!("Starting DMX transition of {}ms with easing {}", duration_ms, easing);
    println!("Target universe: {:?}", &target[0..24]);
    
    let mut transition_lock = state.current_transition.lock().unwrap();
    *transition_lock = Some(Transition {
        start_universe: current_u,
        target_universe: target,
        start_time: Instant::now(),
        duration: Duration::from_millis(duration_ms),
        easing,
    });
}

// Fonction d'easing mathématique
fn apply_easing(t: f32, easing: &str) -> f32 {
    match easing {
        "ease-in" => t * t,
        "ease-out" => t * (2.0 - t),
        "ease-in-out" => if t < 0.5 { 2.0 * t * t } else { -1.0 + (4.0 - 2.0 * t) * t },
        _ => t, // linear
    }
}

#[tauri::command]
pub fn list_serial_ports() -> Vec<String> {
    serialport::available_ports()
        .unwrap_or_default()
        .into_iter()
        .map(|p| p.port_name)
        .collect()
}

#[tauri::command]
pub fn open_dmx_port(state: State<'_, DmxManager>, path: String) -> Result<(), String> {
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
pub fn get_dmx_state(state: State<'_, DmxManager>) -> (bool, Vec<u8>) {
    let port_lock = state.port.lock().unwrap();
    let universe_lock = state.universe.lock().unwrap();
    (port_lock.is_some(), universe_lock.clone())
}

#[tauri::command]
pub fn close_dmx_port(state: State<'_, DmxManager>) -> Result<(), String> {
    let mut lock = state.port.lock().unwrap();
    *lock = None; 
    Ok(())
}

#[tauri::command]
pub fn update_dmx_universe(state: State<'_, DmxManager>, new_universe: Vec<u8>) {
    println!("DMX: Mise à jour de l'univers DMX.");
    let mut universe = state.universe.lock().unwrap();
    // On s'assure de toujours avoir 512 canaux
    let mut sanitized = new_universe;
    sanitized.resize(512, 0);

    println!("Target universe: {:?}", &sanitized[0..24]);
    // 1. Annuler toute transition en cours d'abord !
    let mut transition = state.current_transition.lock().unwrap();
    *transition = None;
    drop(transition);

    *universe = sanitized;
}

/// Calcule l'univers intermédiaire à un instant T
/// Retourne (L'univers calculé, si la transition est terminée)
fn interpolate_state(t: &Transition) -> (Vec<u8>, bool) {
    let elapsed = t.start_time.elapsed().as_secs_f32();
    let duration = t.duration.as_secs_f32();
    
    // On sature le progrès à 1.0
    let mut progress = if duration > 0.0 { (elapsed / duration).min(1.0) } else { 1.0 };
    let eased = apply_easing(progress, &t.easing);
    let is_finished = progress >= 1.0;

    if is_finished { progress = 1.0; } // On cap à 1.0

    // Log de debug pour voir le temps s'écouler
    println!("DEBUG: Progress: {:.2}% | Elapsed: {:.3}s / Duration: {:.3}s", progress * 100.0, elapsed, duration);

    let mut calculated_universe = vec![0; 512];
    
    for i in 0..512 {
        let start = *t.start_universe.get(i).unwrap_or(&0) as f32;
        let end = *t.target_universe.get(i).unwrap_or(&0) as f32;
        calculated_universe[i] = (start + (end - start) * eased).round() as u8;
    }

    (calculated_universe, is_finished)
}

// Le moteur de rendu DMX (Thread séparé)
pub fn spawn_dmx_thread(manager: &DmxManager) {
    let universe_clone = Arc::clone(&manager.universe);
    let port_clone = Arc::clone(&manager.port);
    let transition_clone = Arc::clone(&manager.current_transition);

    thread::spawn(move || {
        loop {

            // --- 1. LOGIC DE TRANSITION & MISE À JOUR ---
            {
                let mut trans_lock = transition_clone.lock().unwrap();
                if let Some(transition) = trans_lock.as_ref() {
                    let (computed_universe, is_finished) = interpolate_state(transition);
                    
                    // CRUCIAL : Mettre à jour l'univers réel avec le calcul de l'interpolation
                    let mut universe_lock = universe_clone.lock().unwrap();
                    *universe_lock = computed_universe.clone(); 

                    if is_finished {
                        println!("TRANSITION: Fin atteinte.");
                        *trans_lock = None;
                    }
                }
            }

            // 2. Récupération des données (verrouillage court)
            let current_universe = {
                let universe_lock = universe_clone.lock().unwrap();
                universe_lock.clone()
            };

            // 3. Tentative d'envoi si le port existe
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