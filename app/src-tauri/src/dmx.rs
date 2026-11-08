// Pas de panique dans le moteur DMX : vérifié par clippy en CI.
#![deny(clippy::unwrap_used, clippy::expect_used)]

use serialport::SerialPort;
use std::io::{BufRead, BufReader, Write};
use std::panic::{self, AssertUnwindSafe};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};
use tauri::State;

// ---------------------------------------------------------------------------
// Règles de verrouillage (à respecter pour éviter tout deadlock)
//
// - Ne JAMAIS prendre `current_transition` en tenant déjà `universe`.
//   Ordre autorisé quand deux verrous sont imbriqués : `current_transition` -> `universe`.
// - `write_port` -> `read_port` (open / close du port).
// - `write_port` -> `universe` (get_dmx_state). Le thread d'émission relâche
//   `universe` avant de prendre `write_port`.
//
// Tous les verrous passent par `lock_or_recover` : si un thread a paniqué en
// tenant un verrou (mutex "empoisonné"), on récupère quand même la donnée au
// lieu de propager la panique. Pour le DMX, mieux vaut continuer à émettre le
// dernier univers connu que s'arrêter net en pleine représentation.
// ---------------------------------------------------------------------------

/// Verrouille un mutex en ignorant l'empoisonnement.
pub(crate) fn lock_or_recover<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub struct Transition {
    pub start_universe: Vec<u8>,
    pub target_universe: Vec<u8>,
    pub start_time: Instant,
    pub duration: Duration,
    pub easing: String,
}

/// Côté lecture du port série (logs de l'Arduino).
pub type SerialReader = BufReader<Box<dyn SerialPort>>;

pub struct DmxManager {
    pub universe: Arc<Mutex<Vec<u8>>>,
    pub read_port: Arc<Mutex<Option<SerialReader>>>,
    pub write_port: Arc<Mutex<Option<Box<dyn SerialPort>>>>,
    pub current_transition: Arc<Mutex<Option<Transition>>>,
}

impl DmxManager {
    /// Démarre une transition depuis l'univers courant vers `target_universe`.
    fn begin_transition(&self, target_universe: Vec<u8>, duration_ms: u64, easing: String) {
        // Copie de l'univers courant : le verrou est relâché à la fin de l'instruction,
        // avant de prendre `current_transition`.
        let current_u = lock_or_recover(&self.universe).clone();
        let mut target = target_universe;
        target.resize(512, 0);

        *lock_or_recover(&self.current_transition) = Some(Transition {
            start_universe: current_u,
            target_universe: target,
            start_time: Instant::now(),
            duration: Duration::from_millis(duration_ms),
            easing,
        });
    }

    /// Remplace immédiatement l'univers et annule toute transition en cours.
    fn set_universe(&self, new_universe: Vec<u8>) {
        // On s'assure de toujours avoir 512 canaux
        let mut sanitized = new_universe;
        sanitized.resize(512, 0);

        // 1. Annuler la transition en cours, et relâcher ce verrou AVANT de prendre
        //    `universe` (le thread d'émission les prend dans l'ordre transition -> universe).
        //    Comme le thread écrit l'univers interpolé en tenant `current_transition`,
        //    une fois ce verrou obtenu, plus aucune frame de transition ne peut
        //    écraser la valeur écrite ci-dessous.
        *lock_or_recover(&self.current_transition) = None;

        // 2. Écrire le nouvel univers.
        *lock_or_recover(&self.universe) = sanitized;
    }
}

#[tauri::command]
pub fn start_dmx_transition(
    state: State<'_, DmxManager>,
    target_universe: Vec<u8>,
    duration_ms: u64,
    easing: String,
) {
    state.begin_transition(target_universe, duration_ms, easing);
}

// Fonction d'easing mathématique
fn apply_easing(t: f32, easing: &str) -> f32 {
    match easing {
        "ease-in" => t * t,
        "ease-out" => t * (2.0 - t),
        "ease-in-out" => {
            if t < 0.5 {
                2.0 * t * t
            } else {
                -1.0 + (4.0 - 2.0 * t) * t
            }
        }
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

    let read_port_clone = port
        .try_clone()
        .map_err(|e| format!("Erreur clonage lecture: {}", e))?;

    let mut write_lock = lock_or_recover(&state.write_port);
    *write_lock = Some(port);

    let mut read_lock = lock_or_recover(&state.read_port);
    *read_lock = Some(BufReader::new(read_port_clone));

    println!("[DMX Port]: Port ouvert avec succès en mode Full-Duplex.");
    Ok(())
}

#[tauri::command]
pub fn get_dmx_state(state: State<'_, DmxManager>) -> (bool, Vec<u8>) {
    let port_lock = lock_or_recover(&state.write_port);
    let universe_lock = lock_or_recover(&state.universe);
    (port_lock.is_some(), universe_lock.clone())
}

#[tauri::command]
pub fn close_dmx_port(state: State<'_, DmxManager>) -> Result<(), String> {
    let mut write_lock = lock_or_recover(&state.write_port);
    *write_lock = None;

    let mut read_lock = lock_or_recover(&state.read_port);
    *read_lock = None;
    Ok(())
}

#[tauri::command]
pub fn update_dmx_universe(state: State<'_, DmxManager>, new_universe: Vec<u8>) {
    state.set_universe(new_universe);
}

/// Calcule l'univers intermédiaire à un instant T
/// Retourne (L'univers calculé, si la transition est terminée)
fn interpolate_state(t: &Transition) -> (Vec<u8>, bool) {
    let elapsed = t.start_time.elapsed().as_secs_f32();
    let duration = t.duration.as_secs_f32();

    // On sature le progrès à 1.0
    let progress = if duration > 0.0 {
        (elapsed / duration).min(1.0)
    } else {
        1.0
    };
    let eased = apply_easing(progress, &t.easing);
    let is_finished = progress >= 1.0;

    let mut calculated_universe = vec![0; 512];

    for (i, value) in calculated_universe.iter_mut().enumerate() {
        let start = *t.start_universe.get(i).unwrap_or(&0) as f32;
        let end = *t.target_universe.get(i).unwrap_or(&0) as f32;
        *value = (start + (end - start) * eased).round() as u8;
    }

    (calculated_universe, is_finished)
}

/// Une itération du moteur d'émission : avance la transition éventuelle,
/// puis envoie l'univers courant sur le port série s'il est ouvert.
fn output_tick(
    universe: &Mutex<Vec<u8>>,
    write_port: &Mutex<Option<Box<dyn SerialPort>>>,
    transition: &Mutex<Option<Transition>>,
) {
    // --- 1. LOGIQUE DE TRANSITION & MISE À JOUR ---
    // Ordre des verrous : current_transition -> universe.
    {
        let mut trans_lock = lock_or_recover(transition);
        if let Some(t) = trans_lock.as_ref() {
            let (computed_universe, is_finished) = interpolate_state(t);

            // Mettre à jour l'univers réel avec le calcul de l'interpolation
            *lock_or_recover(universe) = computed_universe;

            if is_finished {
                println!("[DMX]: Transition finished.");
                *trans_lock = None;
            }
        }
    }

    // --- 2. Récupération des données (verrouillage court) ---
    let current_universe = lock_or_recover(universe).clone();

    // --- 3. Tentative d'envoi si le port existe ---
    let mut port_lock = lock_or_recover(write_port);
    if let Some(port) = port_lock.as_mut() {
        let mut packet = Vec::with_capacity(current_universe.len() + 5);
        packet.push(0x7E); // Start
        packet.push(6); // Label DMX Output
        packet.push((current_universe.len() & 0xFF) as u8);
        packet.push(((current_universe.len() >> 8) & 0xFF) as u8);
        packet.extend_from_slice(&current_universe);
        packet.push(0xE7); // End

        if let Err(e) = port.write_all(&packet) {
            eprintln!("[DMX] Erreur d'écriture: {}", e);
            // Optionnel : on pourrait forcer la déconnexion ici si l'erreur est fatale
        }
    }
}

/// Une itération du lecteur de logs Arduino.
fn read_tick(read_port: &Mutex<Option<SerialReader>>, line: &mut String) {
    let mut read_lock = lock_or_recover(read_port);

    if let Some(reader) = read_lock.as_mut() {
        line.clear();
        // Grâce au timeout de 10ms fixé dans open_dmx_port,
        // cette ligne ne bloquera pas le thread indéfiniment si l'Arduino ne dit rien
        if reader.read_line(line).is_ok() {
            let trimmed = line.trim();
            if !trimmed.is_empty() {
                if trimmed.contains("[ERROR]") {
                    eprintln!("\x1b[93m[Arduino-Hardware-Error]\x1b[0m {}", trimmed);
                } else if trimmed.contains("[STATUS]") {
                    println!("\x1b[92m[DMX Link]\x1b[0m {}", trimmed);
                    // Exemple si tu veux envoyer l'info au frontend Tauri plus tard :
                    // app_handle.emit("dmx-status", trimmed)
                } else {
                    // Log standard (le BOOT_SUCCESS par exemple)
                    println!("[Arduino] {}", trimmed);
                }
            }
        }
    }
}

// Le moteur de rendu DMX (Thread séparé)
pub fn spawn_dmx_thread(manager: &DmxManager) {
    let universe_clone = Arc::clone(&manager.universe);
    let write_port_clone = Arc::clone(&manager.write_port);
    let read_port_clone = Arc::clone(&manager.read_port);
    let transition_clone = Arc::clone(&manager.current_transition);

    // --- THREAD 1 : ÉMISSION DMX ---
    thread::spawn(move || {
        loop {
            // Une panique dans une itération ne doit jamais tuer le thread :
            // on la journalise et on repart à la frame suivante.
            let result = panic::catch_unwind(AssertUnwindSafe(|| {
                output_tick(&universe_clone, &write_port_clone, &transition_clone)
            }));
            if result.is_err() {
                eprintln!("[DMX] Panique dans le thread d'émission, reprise à la frame suivante.");
            }

            // Fréquence de rafraîchissement (30ms = ~33Hz)
            // C'est le compromis idéal pour du théâtre (fluide et stable)
            thread::sleep(Duration::from_millis(30));
        }
    });

    // --- THREAD 2 : LECTURE DES LOGS ARDUINO (Totalement asynchrone) ---
    thread::spawn(move || {
        println!("[DMX-Logger] Thread d'écoute démarré.");
        let mut line = String::new();

        loop {
            let result =
                panic::catch_unwind(AssertUnwindSafe(|| read_tick(&read_port_clone, &mut line)));
            if result.is_err() {
                eprintln!("[DMX-Logger] Panique dans le thread de lecture, reprise.");
                line.clear();
            }

            // Sommeil ultra-léger pour ne pas saturer le CPU si le port n'est pas connecté
            thread::sleep(Duration::from_millis(5));
        }
    });
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    fn new_manager() -> DmxManager {
        DmxManager {
            universe: Arc::new(Mutex::new(vec![0; 512])),
            write_port: Arc::new(Mutex::new(None)),
            read_port: Arc::new(Mutex::new(None)),
            current_transition: Arc::new(Mutex::new(None)),
        }
    }

    fn clone_manager(m: &DmxManager) -> DmxManager {
        DmxManager {
            universe: Arc::clone(&m.universe),
            write_port: Arc::clone(&m.write_port),
            read_port: Arc::clone(&m.read_port),
            current_transition: Arc::clone(&m.current_transition),
        }
    }

    /// Régression : `set_universe` pendant une transition en cours ne doit pas
    /// provoquer de deadlock avec le thread d'émission.
    #[test]
    fn no_deadlock_between_manual_update_and_transition() {
        let manager = new_manager();
        let engine = clone_manager(&manager);
        let ui = clone_manager(&manager);
        let (done_tx, done_rx) = mpsc::channel();

        let tx = done_tx.clone();
        thread::spawn(move || {
            for _ in 0..20_000 {
                engine.begin_transition(vec![255; 512], 10_000, "linear".into());
                output_tick(
                    &engine.universe,
                    &engine.write_port,
                    &engine.current_transition,
                );
            }
            let _ = tx.send(());
        });

        thread::spawn(move || {
            for i in 0..20_000u32 {
                ui.set_universe(vec![(i % 256) as u8; 512]);
            }
            let _ = done_tx.send(());
        });

        for _ in 0..2 {
            done_rx
                .recv_timeout(Duration::from_secs(20))
                .expect("deadlock: les threads ne se sont pas terminés");
        }
    }

    /// Après `set_universe`, aucune frame de transition ne doit écraser la valeur.
    #[test]
    fn manual_update_cancels_transition() {
        let manager = new_manager();
        manager.begin_transition(vec![255; 512], 10_000, "linear".into());
        manager.set_universe(vec![42; 512]);
        output_tick(
            &manager.universe,
            &manager.write_port,
            &manager.current_transition,
        );

        assert!(lock_or_recover(&manager.current_transition).is_none());
        assert!(lock_or_recover(&manager.universe).iter().all(|&v| v == 42));
    }

    /// Un mutex empoisonné (panique d'un autre thread en tenant le verrou)
    /// ne doit pas arrêter le moteur DMX.
    #[test]
    fn poisoned_mutex_does_not_stop_output() {
        let manager = new_manager();

        let universe = Arc::clone(&manager.universe);
        let _ = thread::spawn(move || {
            let _guard = universe.lock().unwrap();
            panic!("panique volontaire pour empoisonner le mutex");
        })
        .join();
        assert!(manager.universe.is_poisoned());

        manager.set_universe(vec![7; 512]);
        output_tick(
            &manager.universe,
            &manager.write_port,
            &manager.current_transition,
        );
        assert!(lock_or_recover(&manager.universe).iter().all(|&v| v == 7));
    }

    #[test]
    fn short_universe_is_padded_to_512() {
        let manager = new_manager();
        manager.set_universe(vec![1, 2, 3]);
        let u = lock_or_recover(&manager.universe);
        assert_eq!(u.len(), 512);
        assert_eq!(&u[..3], &[1, 2, 3]);
    }
}
