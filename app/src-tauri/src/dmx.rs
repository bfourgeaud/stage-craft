// Pas de panique dans le moteur DMX : vérifié par clippy en CI.
#![deny(clippy::unwrap_used, clippy::expect_used)]

use serde::Serialize;
use serialport::SerialPort;
use std::io::{self, BufRead, BufReader, Write};
use std::panic::{self, AssertUnwindSafe};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

// ---------------------------------------------------------------------------
// Règles de verrouillage (à respecter pour éviter tout deadlock)
//
// - Ne JAMAIS prendre `current_transition` en tenant déjà `universe`.
//   Ordre autorisé quand deux verrous sont imbriqués : `current_transition` -> `universe`.
// - `link` -> `write_port` -> `read_port` (open / close / reconnexion du port).
//   Le thread d'émission relâche `write_port` avant de prendre `link`.
// - `master` n'est jamais imbriqué avec un autre verrou.
// - Le thread d'émission relâche `universe` avant de prendre `write_port`.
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

/// Clés des notifications : une nouvelle notification remplace la précédente
/// de même clé. `dmx-connection` est partagée avec `dmx-store.ts`.
const CONNECTION_KEY: &str = "dmx-connection";
const SIGNAL_KEY: &str = "dmx-interface-signal";
const INTERFACE_ERROR_KEY: &str = "dmx-interface-error";

/// Échecs d'écriture francs d'affilée avant de considérer le port comme perdu.
const HARD_FAILURE_LIMIT: u32 = 3;
/// Durée sans aucune écriture réussie avant de considérer le port comme perdu.
/// Une écriture bloquée au-delà du timeout de 10 ms peut arriver sur un lien
/// sain. Or fermer le port à tort redémarre l'Arduino : on reste donc patient.
const STALL_LIMIT: Duration = Duration::from_secs(2);
const RECONNECT_PERIOD: Duration = Duration::from_secs(1);
/// Au plus une notification d'erreur de l'interface par période.
const INTERFACE_ERROR_PERIOD: Duration = Duration::from_secs(2);
const MAX_INTERFACE_LINE: usize = 256;

pub struct Transition {
    pub start_universe: Vec<u8>,
    pub target_universe: Vec<u8>,
    pub start_time: Instant,
    pub duration: Duration,
    pub easing: String,
}

/// Côté lecture du port série (logs de l'Arduino).
pub type SerialReader = BufReader<Box<dyn SerialPort>>;
type OpenedPort = (Box<dyn SerialPort>, SerialReader);

/// État réel de la liaison pendant une session (un port choisi par l'utilisateur).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum LinkStatus {
    /// Port ouvert, l'interface reçoit les trames.
    Ok,
    /// Port ouvert, mais l'interface signale qu'elle ne reçoit plus rien.
    NoSignal,
    /// Port perdu : on essaie de le rouvrir.
    Reconnecting,
}

pub struct LinkState {
    /// Port voulu par l'utilisateur. `None` : pas de session en cours.
    pub target_port: Option<String>,
    pub status: LinkStatus,
}

/// Master d'intensité, appliqué à chaque trame juste avant l'envoi.
pub struct Master {
    pub percent: u8,
    /// Index (base 0) des canaux concernés.
    pub channels: Vec<usize>,
}

#[derive(Clone)]
pub struct DmxManager {
    pub universe: Arc<Mutex<Vec<u8>>>,
    pub read_port: Arc<Mutex<Option<SerialReader>>>,
    pub write_port: Arc<Mutex<Option<Box<dyn SerialPort>>>>,
    pub current_transition: Arc<Mutex<Option<Transition>>>,
    pub link: Arc<Mutex<LinkState>>,
    pub master: Arc<Mutex<Master>>,
}

impl DmxManager {
    pub fn new() -> Self {
        DmxManager {
            universe: Arc::new(Mutex::new(vec![0; 512])),
            write_port: Arc::new(Mutex::new(None)),
            read_port: Arc::new(Mutex::new(None)),
            current_transition: Arc::new(Mutex::new(None)),
            link: Arc::new(Mutex::new(LinkState {
                target_port: None,
                status: LinkStatus::Ok,
            })),
            master: Arc::new(Mutex::new(Master {
                percent: 100,
                channels: Vec::new(),
            })),
        }
    }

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

    /// Règle le master sans toucher à l'univers ni aux transitions en cours.
    fn set_master(&self, percent: u8, channels: Vec<u16>) {
        *lock_or_recover(&self.master) = Master {
            percent: percent.min(100),
            channels: channels
                .into_iter()
                .filter(|channel| (1..=512).contains(channel))
                .map(|channel| usize::from(channel) - 1)
                .collect(),
        };
    }

    fn close(&self) {
        let mut link = lock_or_recover(&self.link);
        link.target_port = None;
        link.status = LinkStatus::Ok;
        *lock_or_recover(&self.write_port) = None;
        *lock_or_recover(&self.read_port) = None;
    }
}

// --- Événements vers l'interface ---------------------------------------------

/// Charge utile de `app-notification`, voir `use-app-events.ts`.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct AppNotification {
    severity: &'static str,
    source: &'static str,
    title: String,
    detail: Option<String>,
    key: &'static str,
}

impl AppNotification {
    fn dmx(severity: &'static str, key: &'static str, title: &str, detail: Option<String>) -> Self {
        AppNotification {
            severity,
            source: "dmx",
            title: title.to_string(),
            detail,
            key,
        }
    }
}

/// Charge utile de `dmx-link`, voir `use-app-events.ts`.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct LinkEvent {
    status: LinkStatus,
    port: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum DmxEvent {
    Notification(AppNotification),
    Link(LinkEvent),
}

fn emit_to_ui(app: &AppHandle, event: DmxEvent) {
    let result = match event {
        DmxEvent::Notification(notification) => app.emit("app-notification", notification),
        DmxEvent::Link(link) => app.emit("dmx-link", link),
    };
    if let Err(e) = result {
        eprintln!("[DMX] Événement non transmis à l'interface: {}", e);
    }
}

// --- Commandes ----------------------------------------------------------------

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

fn open_port(path: &str) -> Result<OpenedPort, String> {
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

    Ok((port, BufReader::new(read_port_clone)))
}

#[tauri::command]
pub fn open_dmx_port(state: State<'_, DmxManager>, path: String) -> Result<(), String> {
    let (writer, reader) = open_port(&path)?;

    let mut link = lock_or_recover(&state.link);
    *lock_or_recover(&state.write_port) = Some(writer);
    *lock_or_recover(&state.read_port) = Some(reader);
    link.target_port = Some(path);
    link.status = LinkStatus::Ok;

    println!("[DMX Port]: Port ouvert avec succès en mode Full-Duplex.");
    Ok(())
}

/// Port de la session en cours, dernier univers et état de la liaison.
#[tauri::command]
pub fn get_dmx_state(state: State<'_, DmxManager>) -> (Option<String>, Vec<u8>, LinkStatus) {
    let (port, status) = {
        let link = lock_or_recover(&state.link);
        (link.target_port.clone(), link.status)
    };
    (port, lock_or_recover(&state.universe).clone(), status)
}

#[tauri::command]
pub fn close_dmx_port(state: State<'_, DmxManager>) -> Result<(), String> {
    state.close();
    Ok(())
}

#[tauri::command]
pub fn update_dmx_universe(state: State<'_, DmxManager>, new_universe: Vec<u8>) {
    state.set_universe(new_universe);
}

/// `channels` : numéros de canaux DMX (1 à 512) soumis au master.
#[tauri::command]
pub fn set_dmx_master(state: State<'_, DmxManager>, percent: u8, channels: Vec<u16>) {
    state.set_master(percent, channels);
}

// --- Moteur d'émission ---------------------------------------------------------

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

/// Dernière étape avant l'envoi : `universe` garde les valeurs sans master.
fn apply_master(frame_universe: &mut [u8], master: &Master) {
    if master.percent >= 100 {
        return;
    }
    let percent = u16::from(master.percent);
    for &channel in &master.channels {
        if let Some(value) = frame_universe.get_mut(channel) {
            *value = ((u16::from(*value) * percent + 50) / 100) as u8;
        }
    }
}

fn build_frame(universe: &[u8]) -> Vec<u8> {
    let mut packet = Vec::with_capacity(universe.len() + 5);
    packet.push(0x7E); // Start
    packet.push(6); // Label DMX Output
    packet.push((universe.len() & 0xFF) as u8);
    packet.push(((universe.len() >> 8) & 0xFF) as u8);
    packet.extend_from_slice(universe);
    packet.push(0xE7); // End
    packet
}

/// Décide quand une suite d'échecs d'écriture signifie que le port est perdu.
#[derive(Default)]
struct WriteHealth {
    failing_since: Option<Instant>,
    hard_failures: u32,
}

impl WriteHealth {
    /// Retourne `true` si le port doit être considéré comme perdu.
    fn record(&mut self, result: &io::Result<()>, now: Instant) -> bool {
        let Err(error) = result else {
            *self = WriteHealth::default();
            return false;
        };

        let since = *self.failing_since.get_or_insert_with(|| {
            eprintln!("[DMX] Erreur d'écriture: {}", error);
            now
        });
        // Sous Windows, une écriture qui n'avance pas pendant le timeout
        // remonte en `WriteZero` via `write_all`.
        if !matches!(
            error.kind(),
            io::ErrorKind::TimedOut | io::ErrorKind::WriteZero
        ) {
            self.hard_failures += 1;
        }

        self.hard_failures >= HARD_FAILURE_LIMIT || now.duration_since(since) >= STALL_LIMIT
    }
}

/// Le port vient d'être retiré : passe en reconnexion et prévient l'interface.
/// L'univers et les transitions continuent côté Rust : à la reconnexion, le
/// plateau retrouve l'état courant sans intervention.
fn on_port_lost(manager: &DmxManager, emit: &dyn Fn(DmxEvent)) {
    let port = {
        let mut link = lock_or_recover(&manager.link);
        // Fermé par l'utilisateur entre-temps : rien à signaler.
        let Some(port) = link.target_port.clone() else {
            return;
        };
        link.status = LinkStatus::Reconnecting;
        port
    };

    emit(DmxEvent::Link(LinkEvent {
        status: LinkStatus::Reconnecting,
        port: Some(port.clone()),
    }));
    emit(DmxEvent::Notification(AppNotification::dmx(
        "error",
        CONNECTION_KEY,
        "DMX interface lost",
        Some(format!(
            "Lost contact with {}. Lights hold their last state. Reconnecting…",
            port
        )),
    )));
}

/// Une itération du moteur d'émission : avance la transition éventuelle,
/// puis envoie l'univers courant sur le port série s'il est ouvert.
fn output_tick(manager: &DmxManager, health: &mut WriteHealth, emit: &dyn Fn(DmxEvent)) {
    // --- 1. LOGIQUE DE TRANSITION & MISE À JOUR ---
    // Ordre des verrous : current_transition -> universe.
    {
        let mut trans_lock = lock_or_recover(&manager.current_transition);
        if let Some(t) = trans_lock.as_ref() {
            let (computed_universe, is_finished) = interpolate_state(t);

            // Mettre à jour l'univers réel avec le calcul de l'interpolation
            *lock_or_recover(&manager.universe) = computed_universe;

            if is_finished {
                println!("[DMX]: Transition finished.");
                *trans_lock = None;
            }
        }
    }

    // --- 2. Récupération des données (verrouillage court) ---
    let mut frame_universe = lock_or_recover(&manager.universe).clone();
    apply_master(&mut frame_universe, &lock_or_recover(&manager.master));

    // --- 3. Tentative d'envoi si le port existe ---
    let mut port_lock = lock_or_recover(&manager.write_port);
    let Some(port) = port_lock.as_mut() else {
        *health = WriteHealth::default();
        return;
    };

    let result = port.write_all(&build_frame(&frame_universe));
    if !health.record(&result, Instant::now()) {
        return;
    }

    // --- 4. Port perdu : on le retire ---
    *health = WriteHealth::default();
    let dead_writer = port_lock.take();
    let dead_reader = lock_or_recover(&manager.read_port).take();
    drop(port_lock);
    // Fermer un périphérique disparu peut bloquer selon le pilote : jamais ici.
    thread::spawn(move || drop((dead_writer, dead_reader)));

    on_port_lost(manager, emit);
}

/// Une tentative de réouverture du port perdu.
fn reconnect_tick(
    manager: &DmxManager,
    open: &dyn Fn(&str) -> Result<OpenedPort, String>,
    emit: &dyn Fn(DmxEvent),
) {
    let target = {
        let link = lock_or_recover(&manager.link);
        if link.status != LinkStatus::Reconnecting {
            return;
        }
        link.target_port.clone()
    };
    let Some(path) = target else {
        return;
    };

    // Aucun verrou pendant l'ouverture, qui peut être lente.
    let Ok((writer, reader)) = open(&path) else {
        return;
    };

    {
        let mut link = lock_or_recover(&manager.link);
        // L'utilisateur a pu se déconnecter pendant l'ouverture.
        if link.status != LinkStatus::Reconnecting
            || link.target_port.as_deref() != Some(path.as_str())
        {
            return;
        }
        *lock_or_recover(&manager.write_port) = Some(writer);
        *lock_or_recover(&manager.read_port) = Some(reader);
        link.status = LinkStatus::Ok;
    }

    emit(DmxEvent::Link(LinkEvent {
        status: LinkStatus::Ok,
        port: Some(path.clone()),
    }));
    emit(DmxEvent::Notification(AppNotification::dmx(
        "success",
        CONNECTION_KEY,
        "DMX interface reconnected",
        Some(format!("Output restored on {}.", path)),
    )));
}

// --- Messages de l'interface ----------------------------------------------------

#[derive(Debug, PartialEq)]
enum InterfaceMessage<'a> {
    Connected,
    Disconnected,
    Error(&'a str),
    Other,
}

fn parse_interface_line(line: &str) -> InterfaceMessage<'_> {
    if let Some((_, message)) = line.split_once("[ERROR]") {
        return InterfaceMessage::Error(message.trim());
    }
    if let Some((_, message)) = line.split_once("[STATUS]") {
        return match message.trim() {
            "CONNECTED" => InterfaceMessage::Connected,
            "DISCONNECTED" => InterfaceMessage::Disconnected,
            _ => InterfaceMessage::Other,
        };
    }
    InterfaceMessage::Other
}

/// Passe de `from` à `to` et prévient l'interface. `false` si l'état était autre.
fn change_link_status(
    manager: &DmxManager,
    from: LinkStatus,
    to: LinkStatus,
    emit: &dyn Fn(DmxEvent),
) -> bool {
    let port = {
        let mut link = lock_or_recover(&manager.link);
        if link.status != from || link.target_port.is_none() {
            return false;
        }
        link.status = to;
        link.target_port.clone()
    };
    emit(DmxEvent::Link(LinkEvent { status: to, port }));
    true
}

fn handle_interface_line(
    manager: &DmxManager,
    last_error_report: &mut Option<Instant>,
    line: &str,
    now: Instant,
    emit: &dyn Fn(DmxEvent),
) {
    match parse_interface_line(line) {
        InterfaceMessage::Error(message) => {
            eprintln!("\x1b[93m[Arduino-Hardware-Error]\x1b[0m {}", line);
            let throttled = last_error_report
                .is_some_and(|last| now.duration_since(last) < INTERFACE_ERROR_PERIOD);
            if !throttled {
                *last_error_report = Some(now);
                emit(DmxEvent::Notification(AppNotification::dmx(
                    "warning",
                    INTERFACE_ERROR_KEY,
                    "DMX interface reported an error",
                    Some(message.to_string()),
                )));
            }
        }
        InterfaceMessage::Disconnected => {
            println!("\x1b[92m[DMX Link]\x1b[0m {}", line);
            if change_link_status(manager, LinkStatus::Ok, LinkStatus::NoSignal, emit) {
                emit(DmxEvent::Notification(AppNotification::dmx(
                    "warning",
                    SIGNAL_KEY,
                    "DMX interface is not receiving data",
                    Some("No frame for 2 seconds. Lights hold their last state.".to_string()),
                )));
            }
        }
        InterfaceMessage::Connected => {
            println!("\x1b[92m[DMX Link]\x1b[0m {}", line);
            // Envoyé à chaque démarrage : silencieux, sauf après une coupure.
            if change_link_status(manager, LinkStatus::NoSignal, LinkStatus::Ok, emit) {
                emit(DmxEvent::Notification(AppNotification::dmx(
                    "success",
                    SIGNAL_KEY,
                    "DMX interface is receiving data again",
                    None,
                )));
            }
        }
        // Log standard (le BOOT_SUCCESS par exemple)
        InterfaceMessage::Other => println!("[Arduino] {}", line),
    }
}

#[derive(Default)]
struct ReaderState {
    line: String,
    last_error_report: Option<Instant>,
}

/// Une itération du lecteur de logs Arduino.
fn read_tick(manager: &DmxManager, state: &mut ReaderState, emit: &dyn Fn(DmxEvent)) {
    let line = {
        let mut read_lock = lock_or_recover(&manager.read_port);
        let Some(reader) = read_lock.as_mut() else {
            state.line.clear();
            return;
        };

        // Grâce au timeout de 10ms fixé dans `open_port`, cette ligne ne bloque
        // pas le thread si l'Arduino ne dit rien. En cas de timeout, le début de
        // ligne déjà lu reste dans `state.line` et sera complété au tour suivant.
        if reader.read_line(&mut state.line).is_err() {
            if state.line.len() > MAX_INTERFACE_LINE {
                state.line.clear();
            }
            return;
        }
        std::mem::take(&mut state.line)
    };

    let trimmed = line.trim();
    if !trimmed.is_empty() {
        handle_interface_line(
            manager,
            &mut state.last_error_report,
            trimmed,
            Instant::now(),
            emit,
        );
    }
}

// Le moteur de rendu DMX (Threads séparés)
pub fn spawn_dmx_thread(manager: &DmxManager, app: AppHandle) {
    // --- THREAD 1 : ÉMISSION DMX ---
    let output_manager = manager.clone();
    let output_app = app.clone();
    thread::spawn(move || {
        let emit = |event| emit_to_ui(&output_app, event);
        let mut health = WriteHealth::default();

        loop {
            // Une panique dans une itération ne doit jamais tuer le thread :
            // on la journalise et on repart à la frame suivante.
            let result = panic::catch_unwind(AssertUnwindSafe(|| {
                output_tick(&output_manager, &mut health, &emit)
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
    let read_manager = manager.clone();
    let read_app = app.clone();
    thread::spawn(move || {
        println!("[DMX-Logger] Thread d'écoute démarré.");
        let emit = |event| emit_to_ui(&read_app, event);
        let mut state = ReaderState::default();

        loop {
            let result = panic::catch_unwind(AssertUnwindSafe(|| {
                read_tick(&read_manager, &mut state, &emit)
            }));
            if result.is_err() {
                eprintln!("[DMX-Logger] Panique dans le thread de lecture, reprise.");
                state.line.clear();
            }

            // Sommeil ultra-léger pour ne pas saturer le CPU si le port n'est pas connecté
            thread::sleep(Duration::from_millis(5));
        }
    });

    // --- THREAD 3 : RECONNEXION (séparé : ouvrir un port peut être lent) ---
    let reconnect_manager = manager.clone();
    thread::spawn(move || {
        let emit = |event| emit_to_ui(&app, event);

        loop {
            let result = panic::catch_unwind(AssertUnwindSafe(|| {
                reconnect_tick(&reconnect_manager, &open_port, &emit)
            }));
            if result.is_err() {
                eprintln!("[DMX] Panique dans le thread de reconnexion, reprise.");
            }

            thread::sleep(RECONNECT_PERIOD);
        }
    });
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use serialport::{ClearBuffer, DataBits, FlowControl, Parity, StopBits};
    use std::cell::RefCell;
    use std::collections::VecDeque;
    use std::io::Read;
    use std::sync::mpsc;

    fn new_manager() -> DmxManager {
        DmxManager::new()
    }

    fn silent(_: DmxEvent) {}

    fn tick(manager: &DmxManager) {
        output_tick(manager, &mut WriteHealth::default(), &silent);
    }

    type Written = Arc<Mutex<Vec<u8>>>;
    type WriteError = Arc<Mutex<Option<io::ErrorKind>>>;

    /// Faux port série : enregistre ce qui est écrit, rejoue ce qui est lu.
    #[derive(Default)]
    struct MockPort {
        written: Written,
        write_error: WriteError,
        incoming: VecDeque<Vec<u8>>,
    }

    impl Read for MockPort {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            let Some(chunk) = self.incoming.pop_front() else {
                return Err(io::ErrorKind::TimedOut.into());
            };
            buf[..chunk.len()].copy_from_slice(&chunk);
            Ok(chunk.len())
        }
    }

    impl Write for MockPort {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            if let Some(kind) = *self.write_error.lock().unwrap() {
                return Err(kind.into());
            }
            self.written.lock().unwrap().extend_from_slice(buf);
            Ok(buf.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    impl SerialPort for MockPort {
        fn name(&self) -> Option<String> {
            None
        }
        fn baud_rate(&self) -> serialport::Result<u32> {
            Ok(115200)
        }
        fn data_bits(&self) -> serialport::Result<DataBits> {
            Ok(DataBits::Eight)
        }
        fn flow_control(&self) -> serialport::Result<FlowControl> {
            Ok(FlowControl::None)
        }
        fn parity(&self) -> serialport::Result<Parity> {
            Ok(Parity::None)
        }
        fn stop_bits(&self) -> serialport::Result<StopBits> {
            Ok(StopBits::Two)
        }
        fn timeout(&self) -> Duration {
            Duration::from_millis(10)
        }
        fn set_baud_rate(&mut self, _: u32) -> serialport::Result<()> {
            Ok(())
        }
        fn set_data_bits(&mut self, _: DataBits) -> serialport::Result<()> {
            Ok(())
        }
        fn set_flow_control(&mut self, _: FlowControl) -> serialport::Result<()> {
            Ok(())
        }
        fn set_parity(&mut self, _: Parity) -> serialport::Result<()> {
            Ok(())
        }
        fn set_stop_bits(&mut self, _: StopBits) -> serialport::Result<()> {
            Ok(())
        }
        fn set_timeout(&mut self, _: Duration) -> serialport::Result<()> {
            Ok(())
        }
        fn write_request_to_send(&mut self, _: bool) -> serialport::Result<()> {
            Ok(())
        }
        fn write_data_terminal_ready(&mut self, _: bool) -> serialport::Result<()> {
            Ok(())
        }
        fn read_clear_to_send(&mut self) -> serialport::Result<bool> {
            Ok(true)
        }
        fn read_data_set_ready(&mut self) -> serialport::Result<bool> {
            Ok(true)
        }
        fn read_ring_indicator(&mut self) -> serialport::Result<bool> {
            Ok(false)
        }
        fn read_carrier_detect(&mut self) -> serialport::Result<bool> {
            Ok(true)
        }
        fn bytes_to_read(&self) -> serialport::Result<u32> {
            Ok(0)
        }
        fn bytes_to_write(&self) -> serialport::Result<u32> {
            Ok(0)
        }
        fn clear(&self, _: ClearBuffer) -> serialport::Result<()> {
            Ok(())
        }
        fn try_clone(&self) -> serialport::Result<Box<dyn SerialPort>> {
            unimplemented!()
        }
        fn set_break(&self) -> serialport::Result<()> {
            Ok(())
        }
        fn clear_break(&self) -> serialport::Result<()> {
            Ok(())
        }
    }

    fn mock_reader(chunks: &[&str]) -> SerialReader {
        let port = MockPort {
            incoming: chunks.iter().map(|c| c.as_bytes().to_vec()).collect(),
            ..MockPort::default()
        };
        BufReader::new(Box::new(port) as Box<dyn SerialPort>)
    }

    /// Une session ouverte sur "COM9". Retourne ce qui part sur le fil et
    /// l'erreur d'écriture à simuler.
    fn open_session(manager: &DmxManager) -> (Written, WriteError) {
        let port = MockPort::default();
        let written = Arc::clone(&port.written);
        let write_error = Arc::clone(&port.write_error);
        *manager.write_port.lock().unwrap() = Some(Box::new(port));
        *manager.read_port.lock().unwrap() = Some(mock_reader(&[]));
        manager.link.lock().unwrap().target_port = Some("COM9".to_string());
        (written, write_error)
    }

    fn notifications(events: &[DmxEvent]) -> Vec<&AppNotification> {
        events
            .iter()
            .filter_map(|event| match event {
                DmxEvent::Notification(n) => Some(n),
                DmxEvent::Link(_) => None,
            })
            .collect()
    }

    fn link_statuses(events: &[DmxEvent]) -> Vec<LinkStatus> {
        events
            .iter()
            .filter_map(|event| match event {
                DmxEvent::Link(link) => Some(link.status),
                DmxEvent::Notification(_) => None,
            })
            .collect()
    }

    /// Régression : `set_universe` pendant une transition en cours ne doit pas
    /// provoquer de deadlock avec le thread d'émission.
    #[test]
    fn no_deadlock_between_manual_update_and_transition() {
        let manager = new_manager();
        let engine = manager.clone();
        let ui = manager.clone();
        let (done_tx, done_rx) = mpsc::channel();

        let tx = done_tx.clone();
        thread::spawn(move || {
            for _ in 0..20_000 {
                engine.begin_transition(vec![255; 512], 10_000, "linear".into());
                tick(&engine);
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
        tick(&manager);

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
        tick(&manager);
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

    /// Vecteur de test de PROTOCOL.md, section 11.
    #[test]
    fn frame_matches_protocol_vector() {
        let mut universe = vec![0; 512];
        universe[0] = 255;
        universe[511] = 128;
        let frame = build_frame(&universe);

        assert_eq!(frame.len(), 517);
        assert_eq!(&frame[..5], &[0x7E, 6, 0x00, 0x02, 0xFF]);
        assert_eq!(&frame[515..], &[0x80, 0xE7]);
    }

    #[test]
    fn master_scales_only_its_channels_on_the_wire() {
        let manager = new_manager();
        let (written, _) = open_session(&manager);
        manager.set_universe(vec![200; 512]);
        manager.set_master(50, vec![1, 512, 0, 513]);
        tick(&manager);

        let wire = written.lock().unwrap();
        assert_eq!(wire[4], 100, "canal 1 sous master");
        assert_eq!(wire[5], 200, "canal 2 hors master");
        assert_eq!(wire[515], 100, "canal 512 sous master");
        assert!(lock_or_recover(&manager.universe).iter().all(|&v| v == 200));
    }

    /// Régression : bouger le master pendant un fondu ne doit pas l'annuler,
    /// et le preset suivant reste soumis au master.
    #[test]
    fn master_does_not_cancel_transition_and_survives_next_preset() {
        let manager = new_manager();
        let (written, _) = open_session(&manager);
        manager.begin_transition(vec![255; 512], 10_000, "linear".into());
        manager.set_master(50, vec![1]);
        assert!(lock_or_recover(&manager.current_transition).is_some());

        manager.set_universe(vec![100; 512]);
        tick(&manager);
        assert_eq!(written.lock().unwrap()[4], 50);
    }

    #[test]
    fn master_rounds_like_the_fader() {
        let mut universe = vec![255, 1];
        apply_master(
            &mut universe,
            &Master {
                percent: 33,
                channels: vec![0, 1],
            },
        );
        assert_eq!(universe, vec![84, 0]);
    }

    #[test]
    fn hard_write_errors_close_the_port_once() {
        let manager = new_manager();
        let (_, write_error) = open_session(&manager);
        *write_error.lock().unwrap() = Some(io::ErrorKind::PermissionDenied);

        let events = RefCell::new(Vec::new());
        let emit = |event| events.borrow_mut().push(event);
        let mut health = WriteHealth::default();

        output_tick(&manager, &mut health, &emit);
        output_tick(&manager, &mut health, &emit);
        assert!(manager.write_port.lock().unwrap().is_some());
        assert!(events.borrow().is_empty());

        output_tick(&manager, &mut health, &emit);
        output_tick(&manager, &mut health, &emit);

        assert!(manager.write_port.lock().unwrap().is_none());
        assert!(manager.read_port.lock().unwrap().is_none());
        let link = manager.link.lock().unwrap();
        assert_eq!(link.status, LinkStatus::Reconnecting);
        assert_eq!(link.target_port.as_deref(), Some("COM9"));

        let events = events.borrow();
        assert_eq!(link_statuses(&events), vec![LinkStatus::Reconnecting]);
        let notes = notifications(&events);
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].severity, "error");
        assert_eq!(notes[0].key, CONNECTION_KEY);
    }

    #[test]
    fn a_stalled_write_needs_two_seconds_without_success() {
        let start = Instant::now();
        let stalled: io::Result<()> = Err(io::ErrorKind::WriteZero.into());
        let mut health = WriteHealth::default();

        assert!(!health.record(&stalled, start));
        assert!(!health.record(&stalled, start + Duration::from_millis(1900)));
        assert!(health.record(&stalled, start + STALL_LIMIT));

        // Une écriture réussie remet le compteur à zéro.
        let mut health = WriteHealth::default();
        assert!(!health.record(&stalled, start));
        assert!(!health.record(&Ok(()), start + Duration::from_millis(1900)));
        assert!(!health.record(&stalled, start + STALL_LIMIT));
    }

    #[test]
    fn reconnect_restores_the_current_universe() {
        let manager = new_manager();
        let (_, write_error) = open_session(&manager);
        *write_error.lock().unwrap() = Some(io::ErrorKind::BrokenPipe);
        let mut health = WriteHealth::default();
        for _ in 0..HARD_FAILURE_LIMIT {
            output_tick(&manager, &mut health, &silent);
        }

        // Le spectacle continue pendant la coupure.
        manager.set_universe(vec![77; 512]);

        let port = MockPort::default();
        let written = Arc::clone(&port.written);
        let opened = RefCell::new(Some(port));
        let open = |path: &str| -> Result<OpenedPort, String> {
            assert_eq!(path, "COM9");
            let port = opened.borrow_mut().take().unwrap();
            Ok((Box::new(port), mock_reader(&[])))
        };
        let events = RefCell::new(Vec::new());
        let emit = |event| events.borrow_mut().push(event);

        reconnect_tick(&manager, &open, &emit);
        // Plus rien à faire au tour suivant : `open` paniquerait.
        reconnect_tick(&manager, &open, &emit);

        assert_eq!(manager.link.lock().unwrap().status, LinkStatus::Ok);
        let events = events.borrow();
        assert_eq!(link_statuses(&events), vec![LinkStatus::Ok]);
        assert_eq!(notifications(&events)[0].severity, "success");
        assert_eq!(notifications(&events)[0].key, CONNECTION_KEY);

        tick(&manager);
        assert_eq!(written.lock().unwrap()[4], 77);
    }

    #[test]
    fn failed_reconnect_keeps_trying_silently() {
        let manager = new_manager();
        {
            let mut link = manager.link.lock().unwrap();
            link.target_port = Some("COM9".to_string());
            link.status = LinkStatus::Reconnecting;
        }
        let open = |_: &str| -> Result<OpenedPort, String> { Err("absent".to_string()) };
        let events = RefCell::new(Vec::new());
        let emit = |event| events.borrow_mut().push(event);

        reconnect_tick(&manager, &open, &emit);

        assert!(events.borrow().is_empty());
        assert_eq!(
            manager.link.lock().unwrap().status,
            LinkStatus::Reconnecting
        );
    }

    /// Une déconnexion pendant la réouverture doit l'emporter.
    #[test]
    fn user_disconnect_during_reconnect_wins() {
        let manager = new_manager();
        {
            let mut link = manager.link.lock().unwrap();
            link.target_port = Some("COM9".to_string());
            link.status = LinkStatus::Reconnecting;
        }
        let closing = manager.clone();
        let open = |_: &str| -> Result<OpenedPort, String> {
            closing.close();
            Ok((Box::new(MockPort::default()), mock_reader(&[])))
        };
        let events = RefCell::new(Vec::new());
        let emit = |event| events.borrow_mut().push(event);

        reconnect_tick(&manager, &open, &emit);

        assert!(manager.write_port.lock().unwrap().is_none());
        assert!(events.borrow().is_empty());
    }

    #[test]
    fn parses_protocol_messages() {
        use InterfaceMessage::*;
        assert_eq!(parse_interface_line("[STATUS] CONNECTED"), Connected);
        assert_eq!(parse_interface_line("[STATUS] DISCONNECTED"), Disconnected);
        assert_eq!(
            parse_interface_line("[ERROR] BAD_END_BYTE_0"),
            Error("BAD_END_BYTE_0")
        );
        assert_eq!(parse_interface_line("[SYSTEM] BOOT_SUCCESS"), Other);
    }

    #[test]
    fn signal_loss_and_recovery_reach_the_ui_once() {
        let manager = new_manager();
        open_session(&manager);
        let events = RefCell::new(Vec::new());
        let emit = |event| events.borrow_mut().push(event);
        let mut last = None;
        let now = Instant::now();

        // Au démarrage, CONNECTED ne doit rien afficher.
        handle_interface_line(&manager, &mut last, "[STATUS] CONNECTED", now, &emit);
        assert!(events.borrow().is_empty());

        handle_interface_line(&manager, &mut last, "[STATUS] DISCONNECTED", now, &emit);
        handle_interface_line(&manager, &mut last, "[STATUS] DISCONNECTED", now, &emit);
        assert_eq!(manager.link.lock().unwrap().status, LinkStatus::NoSignal);

        handle_interface_line(&manager, &mut last, "[STATUS] CONNECTED", now, &emit);
        assert_eq!(manager.link.lock().unwrap().status, LinkStatus::Ok);

        let events = events.borrow();
        assert_eq!(
            link_statuses(&events),
            vec![LinkStatus::NoSignal, LinkStatus::Ok]
        );
        let notes = notifications(&events);
        assert_eq!(notes.len(), 2);
        assert_eq!(notes[0].severity, "warning");
        assert_eq!(notes[1].severity, "success");
        assert_eq!(notes[0].key, notes[1].key);
    }

    #[test]
    fn interface_errors_are_throttled() {
        let manager = new_manager();
        let events = RefCell::new(Vec::new());
        let emit = |event| events.borrow_mut().push(event);
        let mut last = None;
        let start = Instant::now();
        let error = "[ERROR] BAD_END_BYTE_0";

        handle_interface_line(&manager, &mut last, error, start, &emit);
        handle_interface_line(
            &manager,
            &mut last,
            error,
            start + Duration::from_millis(500),
            &emit,
        );
        handle_interface_line(
            &manager,
            &mut last,
            error,
            start + Duration::from_secs(2),
            &emit,
        );

        let events = events.borrow();
        let notes = notifications(&events);
        assert_eq!(notes.len(), 2);
        assert_eq!(notes[0].detail.as_deref(), Some("BAD_END_BYTE_0"));
        assert_eq!(notes[0].key, INTERFACE_ERROR_KEY);
    }

    /// Une ligne coupée par le timeout de lecture ne doit pas être perdue.
    #[test]
    fn a_line_split_by_a_read_timeout_is_reassembled() {
        let manager = new_manager();
        *manager.read_port.lock().unwrap() = Some(mock_reader(&["[ERROR] BAD_E"]));
        let events = RefCell::new(Vec::new());
        let emit = |event| events.borrow_mut().push(event);
        let mut state = ReaderState::default();

        read_tick(&manager, &mut state, &emit);
        assert!(events.borrow().is_empty());
        assert_eq!(state.line, "[ERROR] BAD_E");

        *manager.read_port.lock().unwrap() = Some(mock_reader(&["ND_BYTE_7\r\n"]));
        read_tick(&manager, &mut state, &emit);

        let events = events.borrow();
        assert_eq!(
            notifications(&events)[0].detail.as_deref(),
            Some("BAD_END_BYTE_7")
        );
        assert!(state.line.is_empty());
    }
}
