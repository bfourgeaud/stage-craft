// Pas de panique dans le moteur DMX : vérifié par clippy en CI.
#![deny(clippy::unwrap_used, clippy::expect_used)]

use crate::enttec::{self, Frame, FrameDecoder, InterfaceCounters};
use crate::firmware_update::{self, FlashPhase, FlashProgress};
use serde::{Deserialize, Serialize};
use serialport::{SerialPort, SerialPortType};
use std::io::{self, Read};
use std::panic::{self, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

// ---------------------------------------------------------------------------
// Règles de verrouillage (à respecter pour éviter tout deadlock)
//
// - Ne JAMAIS prendre `current_transition` en tenant déjà `universe`.
//   Ordre autorisé quand deux verrous sont imbriqués : `current_transition` -> `universe`.
// - `link` -> `write_port` -> `read_port` (open / close / reconnexion du port).
//   Le thread d'émission relâche `write_port` avant de prendre `link`.
// - `master`, `output_size` et `diagnostics` ne sont jamais imbriqués avec un
//   autre verrou.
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
/// de même clé. `dmx-connection` et `dmx-interface-signal` sont partagées avec
/// `dmx-store.ts`.
const CONNECTION_KEY: &str = "dmx-connection";
const SIGNAL_KEY: &str = "dmx-interface-signal";
const INTERFACE_ERROR_KEY: &str = "dmx-interface-error";
const INTERFACE_RESTART_KEY: &str = "dmx-interface-restart";

/// Échecs d'écriture francs d'affilée avant de considérer le port comme perdu.
const HARD_FAILURE_LIMIT: u32 = 3;
/// Durée sans aucune écriture réussie avant de considérer le port comme perdu.
/// Fermer le port à tort redémarre l'Arduino : on reste donc patient.
const STALL_LIMIT: Duration = Duration::from_secs(2);
const RECONNECT_PERIOD: Duration = Duration::from_secs(1);
/// Au plus une notification d'erreur de l'interface par période.
const INTERFACE_ERROR_PERIOD: Duration = Duration::from_secs(2);

/// Timeout du port, commun aux lectures et aux écritures. Il doit dépasser la
/// durée d'une trame sur le fil (45 ms) pour ne jamais en couper une.
const PORT_TIMEOUT: Duration = Duration::from_millis(100);
const WIDGET_BAUD_RATE: u32 = 115_200;
const DMX_BAUD_RATE: u32 = 250_000;

/// Couvre le redémarrage du Nano (bootloader, puis clignotement de `setup`).
const PROBE_TIMEOUT: Duration = Duration::from_millis(3500);
const PROBE_RETRY_PERIOD: Duration = Duration::from_millis(300);
const SERIAL_NUMBER_TIMEOUT: Duration = Duration::from_millis(300);
/// Un ancien bootloader peut attendre plusieurs secondes avant de rendre la main.
const POST_UPDATE_PROBE_TIMEOUT: Duration = Duration::from_secs(8);

const HEARTBEAT_PERIOD: Duration = Duration::from_secs(1);
const HEARTBEAT_TIMEOUT: Duration = Duration::from_secs(3);
const MONITOR_PERIOD: Duration = Duration::from_secs(1);

const IDLE_OUTPUT_PERIOD: Duration = Duration::from_millis(30);
/// 50 Hz : assez pour passer par les 255 niveaux d'un fondu complet de 5 s.
const FASTEST_OUTPUT_PERIOD: Duration = Duration::from_millis(20);
const DMX_SIMPLE_TICKS_PER_SECOND: u32 = 490;
const ENTTEC_PRO_OUTPUT_PERIOD: Duration = Duration::from_millis(30);
/// 513 octets à 250000 bauds prennent 23 ms. La marge évite de lancer un break
/// avant que la trame précédente ait fini de sortir.
const OPEN_DMX_OUTPUT_PERIOD: Duration = Duration::from_millis(33);
const OPEN_DMX_BREAK: Duration = Duration::from_millis(1);

const FTDI_VID: u16 = 0x0403;
const FT232_PID: u16 = 0x6001;

const FULL_UNIVERSE: usize = 512;
/// Le plus petit univers autorisé par l'API Enttec.
const MIN_OUTPUT_CHANNELS: usize = 24;
/// Temps laissé à l'extinction des canaux retirés : au moins deux
/// rafraîchissements complets de la ligne DMX, même à 512 canaux.
const OUTPUT_SHRINK_GRACE: Duration = Duration::from_millis(500);

pub struct Transition {
    pub start_universe: Vec<u8>,
    pub target_universe: Vec<u8>,
    pub start_time: Instant,
    pub duration: Duration,
    pub easing: String,
}

type BoxedPort = Box<dyn SerialPort>;

/// État réel de la liaison pendant une session (un port choisi par l'utilisateur).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum LinkStatus {
    /// Port ouvert, l'interface répond.
    Ok,
    /// Port ouvert, mais l'interface ne répond plus.
    NoSignal,
    /// Port perdu : on essaie de le rouvrir.
    Reconnecting,
}

/// Temps de la trame sur le fil à 115200 bauds en 8N1, plus 10 % de marge pour
/// que les trames ne s'accumulent pas dans le pilote.
fn stagecraft_output_period(channels: usize) -> Duration {
    // En-tête (4), start code, canaux et octet de fin.
    let bytes = channels as u64 + 6;
    let wire_us = bytes * 10 * 1_000_000 / u64::from(WIDGET_BAUD_RATE);
    Duration::from_micros(wire_us + wire_us / 10).max(FASTEST_OUTPUT_PERIOD)
}

/// `DmxSimple` envoie 11 canaux par tick de 2,04 ms, ou 8 dans celui du break.
fn stagecraft_dmx_refresh_hz(channels: usize) -> u32 {
    let ticks = 1 + channels.saturating_sub(8).div_ceil(11) as u32;
    DMX_SIMPLE_TICKS_PER_SECOND / ticks
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum InterfaceKind {
    StagecraftBox,
    EnttecUsbPro,
    EnttecOpenDmx,
}

impl InterfaceKind {
    fn name(self) -> &'static str {
        match self {
            InterfaceKind::StagecraftBox => "StageCraft DMX interface",
            InterfaceKind::EnttecUsbPro => "Enttec DMX USB Pro",
            InterfaceKind::EnttecOpenDmx => "Enttec Open DMX",
        }
    }

    fn output_period(self, channels: usize) -> Duration {
        match self {
            InterfaceKind::StagecraftBox => stagecraft_output_period(channels),
            InterfaceKind::EnttecUsbPro => ENTTEC_PRO_OUTPUT_PERIOD,
            InterfaceKind::EnttecOpenDmx => OPEN_DMX_OUTPUT_PERIOD,
        }
    }

    /// Rafraîchissement réel de la ligne DMX, quand il est connu.
    fn dmx_refresh_hz(self, channels: usize, reported: Option<u8>) -> Option<u32> {
        match self {
            InterfaceKind::StagecraftBox => Some(stagecraft_dmx_refresh_hz(channels)),
            InterfaceKind::EnttecUsbPro => reported.map(u32::from),
            InterfaceKind::EnttecOpenDmx => None,
        }
    }

    /// Requête périodique qui prouve que l'interface est vivante. Une Open DMX
    /// est passive : elle ne peut rien répondre.
    fn heartbeat_request(self) -> Option<Vec<u8>> {
        match self {
            InterfaceKind::StagecraftBox => {
                Some(enttec::encode(enttec::LABEL_STAGECRAFT_STATUS, &[]))
            }
            // Le seul message qu'un widget accepte sans arrêter sa sortie DMX.
            InterfaceKind::EnttecUsbPro => Some(enttec::get_params_request(0)),
            InterfaceKind::EnttecOpenDmx => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ConnectMode {
    /// Identifie le widget par une requête : refuse s'il ne répond pas.
    Auto,
    /// Choix explicite : une Open DMX ne peut pas être identifiée.
    OpenDmx,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsbIdentity {
    pub vid: u16,
    pub pid: u16,
    pub serial_number: Option<String>,
    pub manufacturer: Option<String>,
    pub product: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortInfo {
    pub path: String,
    pub usb: Option<UsbIdentity>,
    /// Seule une puce FT232 peut être une Open DMX.
    pub open_dmx_candidate: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InterfaceInfo {
    pub kind: InterfaceKind,
    pub name: String,
    pub firmware: Option<String>,
    pub protocol: Option<u8>,
    pub hardware_revision: Option<u8>,
    pub serial_number: Option<String>,
    pub break_us: Option<u16>,
    pub mab_us: Option<u16>,
    /// Rafraîchissement annoncé par l'interface lors de l'identification.
    pub interface_rate_hz: Option<u8>,
    pub usb: Option<UsbIdentity>,
}

pub struct LinkState {
    /// Port voulu par l'utilisateur. `None` : pas de session en cours.
    pub target_port: Option<String>,
    pub status: LinkStatus,
    pub interface: Option<InterfaceInfo>,
}

#[derive(Default)]
pub struct Diagnostics {
    frames_sent: u64,
    write_errors: u64,
    last_reply: Option<Instant>,
    last_heartbeat: Option<Instant>,
    counters: Option<InterfaceCounters>,
    restarts: u32,
}

/// Master d'intensité, appliqué à chaque trame juste avant l'envoi.
pub struct Master {
    pub percent: u8,
    pub channels: Vec<MasterChannel>,
}

/// Canal soumis au master, sur les seules valeurs qui règlent une intensité :
/// au-delà, un canal « dimmer puis strobe » garde sa valeur.
#[derive(Clone, Copy, Deserialize)]
pub struct MasterChannel {
    /// Numéro du canal DMX, 1 à 512.
    channel: u16,
    /// Valeurs éteinte et à fond (`zero` > `full` pour un canal inversé).
    zero: u8,
    full: u8,
}

impl MasterChannel {
    fn scale(self, value: u8, percent: u8) -> u8 {
        // En bas de course, le noir : même un strobe s'éteint.
        if percent == 0 {
            return self.zero;
        }
        if value < self.zero.min(self.full) || value > self.zero.max(self.full) {
            return value;
        }
        let zero = i32::from(self.zero);
        let level = (i32::from(value) - zero) * i32::from(percent);
        // Arrondi au plus proche, dans les deux sens.
        let rounded = (level + 50 * level.signum()) / 100;
        u8::try_from(zero + rounded).unwrap_or(value)
    }
}

/// Nombre de canaux envoyés : moins il y en a, plus la sortie est rapide.
pub struct OutputSize {
    channels: usize,
    /// Après une réduction, taille précédente et fin de l'extinction. Un canal
    /// qui n'est plus transmis garde sa dernière valeur : on l'éteint d'abord,
    /// sinon un projecteur retiré du patch resterait allumé pour de bon.
    draining: Option<(usize, Instant)>,
}

impl OutputSize {
    fn new() -> Self {
        OutputSize {
            channels: FULL_UNIVERSE,
            draining: None,
        }
    }

    fn set(&mut self, requested: usize, now: Instant) {
        let channels = requested.clamp(MIN_OUTPUT_CHANNELS, FULL_UNIVERSE);
        let (sent, _) = self.frame(now);
        self.draining = (channels < sent).then_some((sent, now + OUTPUT_SHRINK_GRACE));
        self.channels = channels;
    }

    /// Canaux à envoyer, et premier canal (base 0) à forcer à zéro.
    fn frame(&mut self, now: Instant) -> (usize, usize) {
        match self.draining {
            Some((previous, until)) if now < until => (previous, self.channels),
            _ => {
                self.draining = None;
                (self.channels, self.channels)
            }
        }
    }
}

/// Une interface ouverte et identifiée, prête à recevoir des trames.
pub struct Connection {
    path: String,
    writer: BoxedPort,
    reader: Option<BoxedPort>,
    interface: InterfaceInfo,
}

#[derive(Clone)]
pub struct DmxManager {
    pub universe: Arc<Mutex<Vec<u8>>>,
    pub read_port: Arc<Mutex<Option<BoxedPort>>>,
    pub write_port: Arc<Mutex<Option<BoxedPort>>>,
    pub current_transition: Arc<Mutex<Option<Transition>>>,
    pub link: Arc<Mutex<LinkState>>,
    pub master: Arc<Mutex<Master>>,
    /// Blackout : toutes les trames partent à zéro, quel que soit l'univers.
    /// Un atomique plutôt qu'un mutex : rien ne peut le bloquer, et l'univers
    /// comme les fondus continuent dessous sans être modifiés.
    pub blackout: Arc<AtomicBool>,
    pub output_size: Arc<Mutex<OutputSize>>,
    /// Dernière trame, telle qu'envoyée : fondu, master et blackout compris.
    /// Calculée même sans interface, pour l'aperçu de la scène.
    pub output: Arc<Mutex<Vec<u8>>>,
    pub diagnostics: Arc<Mutex<Diagnostics>>,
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
                interface: None,
            })),
            master: Arc::new(Mutex::new(Master {
                percent: 100,
                channels: Vec::new(),
            })),
            blackout: Arc::new(AtomicBool::new(false)),
            output_size: Arc::new(Mutex::new(OutputSize::new())),
            output: Arc::new(Mutex::new(vec![0; 512])),
            diagnostics: Arc::new(Mutex::new(Diagnostics::default())),
        }
    }

    /// Démarre une transition depuis l'univers courant vers `target_universe`.
    pub(crate) fn begin_transition(
        &self,
        target_universe: Vec<u8>,
        duration_ms: u64,
        easing: String,
    ) {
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
    pub(crate) fn set_universe(&self, new_universe: Vec<u8>) {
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
    pub(crate) fn set_master_percent(&self, percent: u8) {
        lock_or_recover(&self.master).percent = percent.min(100);
    }

    pub(crate) fn master_percent(&self) -> u8 {
        lock_or_recover(&self.master).percent
    }

    /// Sans canal, le master n'a aucun effet : c'est le cas hors du live.
    fn set_master_channels(&self, channels: Vec<MasterChannel>) {
        lock_or_recover(&self.master).channels = channels;
    }

    /// Active, coupe ou inverse (`None`) le blackout. Retourne le nouvel état.
    pub(crate) fn set_blackout(&self, active: Option<bool>) -> bool {
        let active = match active {
            Some(active) => {
                self.blackout.store(active, Ordering::SeqCst);
                active
            }
            None => !self.blackout.fetch_xor(true, Ordering::SeqCst),
        };
        log::info!("[DMX] Blackout {}", if active { "on" } else { "off" });
        active
    }

    /// Arrêt d'urgence de la lumière : blackout, et le fondu en cours s'arrête
    /// là où il en est (il ne reprendra pas à la levée du blackout).
    fn emergency_stop(&self) {
        self.blackout.store(true, Ordering::SeqCst);
        *lock_or_recover(&self.current_transition) = None;
        log::warn!("[DMX] Emergency stop: blackout on, transition cancelled");
    }

    fn start_session(&self, connection: Connection) {
        let mut link = lock_or_recover(&self.link);
        *lock_or_recover(&self.write_port) = Some(connection.writer);
        *lock_or_recover(&self.read_port) = connection.reader;
        link.target_port = Some(connection.path);
        link.status = LinkStatus::Ok;
        link.interface = Some(connection.interface);
        drop(link);
        self.reset_diagnostics();
    }

    /// L'identification vient de prouver que l'interface répond.
    fn reset_diagnostics(&self) {
        *lock_or_recover(&self.diagnostics) = Diagnostics {
            last_reply: Some(Instant::now()),
            ..Diagnostics::default()
        };
    }

    fn close(&self) {
        let mut link = lock_or_recover(&self.link);
        link.target_port = None;
        link.status = LinkStatus::Ok;
        link.interface = None;
        *lock_or_recover(&self.write_port) = None;
        *lock_or_recover(&self.read_port) = None;
        drop(link);
        *lock_or_recover(&self.diagnostics) = Diagnostics::default();
    }

    fn output_period(&self) -> Duration {
        let (channels, _) = lock_or_recover(&self.output_size).frame(Instant::now());
        lock_or_recover(&self.link)
            .interface
            .as_ref()
            .map_or(IDLE_OUTPUT_PERIOD, |interface| {
                interface.kind.output_period(channels)
            })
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
    interface: Option<InterfaceInfo>,
}

/// Charge utile de `dmx-health`, envoyée une fois par seconde pendant une session.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthEvent {
    output_hz: f32,
    target_hz: f32,
    dmx_refresh_hz: Option<u32>,
    channels: u16,
    frames_sent: u64,
    write_errors: u64,
    last_reply_ms: Option<u64>,
    interface_uptime_s: Option<u32>,
    interface_frames_ok: Option<u32>,
    interface_frames_bad: Option<u32>,
    restarts: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub enum DmxEvent {
    Notification(AppNotification),
    Link(LinkEvent),
    Health(HealthEvent),
}

/// Garde une trace horodatée des messages de l'interface dans le fichier de log.
fn log_event(event: &DmxEvent) {
    match event {
        DmxEvent::Notification(n) => {
            let level = match n.severity {
                "error" => log::Level::Error,
                "warning" => log::Level::Warn,
                _ => log::Level::Info,
            };
            match &n.detail {
                Some(detail) => log::log!(level, "[DMX] {}: {}", n.title, detail),
                None => log::log!(level, "[DMX] {}", n.title),
            }
        }
        DmxEvent::Link(link) => log::info!(
            "[DMX] Link {:?} on {}",
            link.status,
            link.port.as_deref().unwrap_or("-")
        ),
        // Une fois par seconde : trop bavard pour le fichier.
        DmxEvent::Health(_) => {}
    }
}

fn emit_to_ui(app: &AppHandle, event: DmxEvent) {
    log_event(&event);
    let result = match event {
        DmxEvent::Notification(notification) => app.emit("app-notification", notification),
        DmxEvent::Link(link) => app.emit("dmx-link", link),
        DmxEvent::Health(health) => app.emit("dmx-health", health),
    };
    if let Err(e) = result {
        log::error!("[DMX] Événement non transmis à l'interface: {}", e);
    }
}

// --- Détection et identification des interfaces ---------------------------------

fn is_open_dmx_candidate(usb: Option<&UsbIdentity>) -> bool {
    usb.is_some_and(|usb| usb.vid == FTDI_VID && usb.pid == FT232_PID)
}

fn list_ports() -> Vec<PortInfo> {
    let mut ports: Vec<PortInfo> = serialport::available_ports()
        .unwrap_or_default()
        .into_iter()
        .map(|port| {
            let usb = match port.port_type {
                SerialPortType::UsbPort(usb) => Some(UsbIdentity {
                    vid: usb.vid,
                    pid: usb.pid,
                    serial_number: usb.serial_number,
                    manufacturer: usb.manufacturer,
                    product: usb.product,
                }),
                _ => None,
            };
            PortInfo {
                path: port.port_name,
                open_dmx_candidate: is_open_dmx_candidate(usb.as_ref()),
                usb,
            }
        })
        .collect();
    ports.sort_by_key(|port| port.usb.is_none());
    ports
}

/// Retrouve un périphérique après une coupure : son numéro de port peut changer.
fn match_port(ports: &[PortInfo], path: &str, wanted: Option<&UsbIdentity>) -> Option<String> {
    let Some(wanted) = wanted else {
        return ports
            .iter()
            .find(|port| port.path == path)
            .map(|port| port.path.clone());
    };

    let candidates: Vec<&PortInfo> = ports
        .iter()
        .filter(|port| {
            port.usb.as_ref().is_some_and(|usb| {
                usb.vid == wanted.vid
                    && usb.pid == wanted.pid
                    && (wanted.serial_number.is_none() || usb.serial_number == wanted.serial_number)
            })
        })
        .collect();

    if candidates.iter().any(|port| port.path == path) {
        return Some(path.to_string());
    }
    match candidates.as_slice() {
        [only] => Some(only.path.clone()),
        _ => None,
    }
}

fn open_serial(
    path: &str,
    baud_rate: u32,
    stop_bits: serialport::StopBits,
) -> Result<BoxedPort, String> {
    serialport::new(path, baud_rate)
        .timeout(PORT_TIMEOUT)
        .stop_bits(stop_bits)
        .data_bits(serialport::DataBits::Eight)
        .parity(serialport::Parity::None)
        .flow_control(serialport::FlowControl::None)
        .open()
        .map_err(|e| format!("Could not open {}: {}", path, e))
}

/// Réponse d'un widget à l'identification.
#[derive(Debug, PartialEq, Eq)]
struct ProbedWidget {
    params: enttec::WidgetParams,
    serial_number: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
enum ProbeError {
    NoAnswer,
    LegacyFirmware,
    Port(String),
}

/// Un ancien firmware (protocole v0) parle en texte, jamais en trames.
fn looks_like_legacy_firmware(received: &[u8]) -> bool {
    let text = String::from_utf8_lossy(received);
    ["[SYSTEM]", "[STATUS]", "[ERROR]"]
        .iter()
        .any(|tag| text.contains(tag))
}

fn write_tolerating_stalls(port: &mut dyn SerialPort, message: &[u8]) -> Result<(), ProbeError> {
    match port.write_all(message) {
        Err(e) if !matches!(e.kind(), io::ErrorKind::TimedOut | io::ErrorKind::WriteZero) => {
            Err(ProbeError::Port(e.to_string()))
        }
        _ => Ok(()),
    }
}

/// Attend un message portant `label`. `retry` est renvoyé périodiquement, car
/// l'interface peut être encore en train de démarrer.
fn wait_for_reply(
    port: &mut dyn SerialPort,
    label: u8,
    retry: &[u8],
    timeout: Duration,
) -> Result<Frame, ProbeError> {
    let started = Instant::now();
    let mut decoder = FrameDecoder::default();
    let mut received = Vec::new();
    let mut last_sent: Option<Instant> = None;
    let mut buffer = [0u8; 256];

    while started.elapsed() < timeout {
        if last_sent.is_none_or(|sent| sent.elapsed() >= PROBE_RETRY_PERIOD) {
            write_tolerating_stalls(port, retry)?;
            last_sent = Some(Instant::now());
        }

        let count = match port.read(&mut buffer) {
            Ok(count) => count,
            Err(e) if e.kind() == io::ErrorKind::TimedOut => continue,
            Err(e) => return Err(ProbeError::Port(e.to_string())),
        };

        for &byte in &buffer[..count] {
            if let Some(frame) = decoder.push(byte) {
                if frame.label == label {
                    return Ok(frame);
                }
            }
        }

        if received.len() < 512 {
            received.extend_from_slice(&buffer[..count]);
            if looks_like_legacy_firmware(&received) {
                return Err(ProbeError::LegacyFirmware);
            }
        }
    }
    Err(ProbeError::NoAnswer)
}

fn probe_widget(port: &mut dyn SerialPort, timeout: Duration) -> Result<ProbedWidget, ProbeError> {
    let request = enttec::get_params_request(enttec::STAGECRAFT_CONFIG_LEN);
    let reply = wait_for_reply(port, enttec::LABEL_GET_PARAMS, &request, timeout)?;
    let params = enttec::parse_params(&reply.data).ok_or(ProbeError::NoAnswer)?;

    // Facultatif : une réponse manquante n'invalide pas l'interface.
    let request = enttec::encode(enttec::LABEL_GET_SERIAL, &[]);
    let serial_number = wait_for_reply(
        port,
        enttec::LABEL_GET_SERIAL,
        &request,
        SERIAL_NUMBER_TIMEOUT,
    )
    .ok()
    .and_then(|reply| enttec::parse_serial_number(&reply.data));

    Ok(ProbedWidget {
        params,
        serial_number,
    })
}

/// Proposition de mise à jour faite à l'utilisateur avant de se connecter.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FirmwareOffer {
    /// `None` : un firmware trop ancien pour annoncer sa version.
    installed: Option<String>,
    available: String,
    can_connect_anyway: bool,
}

#[derive(Debug, PartialEq, Eq)]
enum ConnectError {
    Failed(String),
    OutdatedFirmware(FirmwareOffer),
}

impl From<String> for ConnectError {
    fn from(message: String) -> Self {
        ConnectError::Failed(message)
    }
}

impl ConnectError {
    fn into_message(self) -> String {
        match self {
            ConnectError::Failed(message) => message,
            ConnectError::OutdatedFirmware(_) => "The firmware is out of date".to_string(),
        }
    }
}

/// Un firmware dépassé n'est pas une erreur : c'est une décision à proposer.
#[derive(Serialize)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub enum ConnectOutcome {
    Connected { interface: InterfaceInfo },
    OutdatedFirmware(FirmwareOffer),
}

fn required_update(installed: Option<String>) -> ConnectError {
    ConnectError::OutdatedFirmware(FirmwareOffer {
        installed,
        available: firmware_update::bundled_version(),
        can_connect_anyway: false,
    })
}

/// Une version plus ancienne mais compatible n'empêche pas de se connecter.
fn optional_update(interface: &InterfaceInfo) -> Option<FirmwareOffer> {
    if interface.kind != InterfaceKind::StagecraftBox {
        return None;
    }
    let installed = interface.firmware.as_deref()?;
    firmware_update::is_older_than_bundled(installed).then(|| FirmwareOffer {
        installed: Some(installed.to_string()),
        available: firmware_update::bundled_version(),
        can_connect_anyway: true,
    })
}

fn describe_widget(
    probed: ProbedWidget,
    usb: Option<UsbIdentity>,
    path: &str,
) -> Result<InterfaceInfo, ConnectError> {
    let ProbedWidget {
        params,
        serial_number,
    } = probed;

    let (kind, firmware, protocol, hardware_revision) = match &params.stagecraft {
        Some(info) => {
            let (major, minor, patch) = info.firmware;
            if info.protocol < enttec::STAGECRAFT_PROTOCOL {
                return Err(required_update(Some(format!(
                    "{}.{}.{}",
                    major, minor, patch
                ))));
            }
            if info.protocol > enttec::STAGECRAFT_PROTOCOL {
                return Err(ConnectError::Failed(format!(
                    "The StageCraft interface on {} speaks protocol v{}, this app needs v{}. Update the app.",
                    path, info.protocol, enttec::STAGECRAFT_PROTOCOL
                )));
            }
            (
                InterfaceKind::StagecraftBox,
                format!("{}.{}.{}", major, minor, patch),
                Some(info.protocol),
                Some(info.hardware_revision),
            )
        }
        None => (
            InterfaceKind::EnttecUsbPro,
            format!("{}.{}", params.firmware >> 8, params.firmware & 0xFF),
            None,
            None,
        ),
    };

    Ok(InterfaceInfo {
        kind,
        name: kind.name().to_string(),
        firmware: Some(firmware),
        protocol,
        hardware_revision,
        serial_number,
        break_us: Some(params.break_us),
        mab_us: Some(params.mab_us),
        interface_rate_hz: Some(params.rate_hz),
        usb,
    })
}

fn connect_widget(
    path: &str,
    usb: Option<UsbIdentity>,
    timeout: Duration,
    allow_outdated: bool,
) -> Result<Connection, ConnectError> {
    let mut port = open_serial(path, WIDGET_BAUD_RATE, serialport::StopBits::One)?;

    let probed = probe_widget(port.as_mut(), timeout).map_err(|error| match error {
        ProbeError::NoAnswer => ConnectError::Failed(format!(
            "No DMX interface answered on {}. StageCraft only connects to a StageCraft interface or an Enttec DMX USB Pro.",
            path
        )),
        ProbeError::LegacyFirmware => required_update(None),
        ProbeError::Port(detail) => {
            ConnectError::Failed(format!("Communication with {} failed: {}", path, detail))
        }
    })?;

    let interface = describe_widget(probed, usb, path)?;
    if !allow_outdated {
        if let Some(offer) = optional_update(&interface) {
            return Err(ConnectError::OutdatedFirmware(offer));
        }
    }

    let reader = port
        .try_clone()
        .map_err(|e| format!("Could not read from {}: {}", path, e))?;

    Ok(Connection {
        path: path.to_string(),
        writer: port,
        reader: Some(reader),
        interface,
    })
}

fn connect_open_dmx(path: &str, usb: Option<UsbIdentity>) -> Result<Connection, String> {
    if !is_open_dmx_candidate(usb.as_ref()) {
        return Err(format!(
            "{} is not an FTDI FT232 port, so it cannot be an Enttec Open DMX.",
            path
        ));
    }

    let writer = open_serial(path, DMX_BAUD_RATE, serialport::StopBits::Two)?;
    let kind = InterfaceKind::EnttecOpenDmx;

    Ok(Connection {
        path: path.to_string(),
        writer,
        reader: None,
        interface: InterfaceInfo {
            kind,
            name: kind.name().to_string(),
            firmware: None,
            protocol: None,
            hardware_revision: None,
            serial_number: usb.as_ref().and_then(|usb| usb.serial_number.clone()),
            break_us: None,
            mab_us: None,
            interface_rate_hz: None,
            usb,
        },
    })
}

fn port_usb_identity(path: &str) -> Option<UsbIdentity> {
    list_ports()
        .into_iter()
        .find(|port| port.path == path)
        .and_then(|port| port.usb)
}

fn connect_port(
    path: &str,
    mode: ConnectMode,
    allow_outdated: bool,
) -> Result<Connection, ConnectError> {
    let usb = port_usb_identity(path);

    match mode {
        ConnectMode::Auto => connect_widget(path, usb, PROBE_TIMEOUT, allow_outdated),
        ConnectMode::OpenDmx => connect_open_dmx(path, usb).map_err(ConnectError::Failed),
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
pub(crate) fn apply_easing(t: f32, easing: &str) -> f32 {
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
pub fn list_serial_ports() -> Vec<PortInfo> {
    list_ports()
}

/// `async` : l'identification peut durer plusieurs secondes, jamais sur le
/// thread principal.
#[tauri::command(async)]
pub fn open_dmx_port(
    state: State<'_, DmxManager>,
    path: String,
    mode: ConnectMode,
    allow_outdated: bool,
) -> Result<ConnectOutcome, String> {
    let connection = match connect_port(&path, mode, allow_outdated) {
        Ok(connection) => connection,
        Err(ConnectError::OutdatedFirmware(offer)) => {
            return Ok(ConnectOutcome::OutdatedFirmware(offer));
        }
        Err(ConnectError::Failed(message)) => return Err(message),
    };
    let interface = connection.interface.clone();
    state.start_session(connection);
    log::info!("[DMX Port]: {} prête sur {}.", interface.name, path);
    Ok(ConnectOutcome::Connected { interface })
}

/// Installe le firmware embarqué, vérifie que la carte répond et se connecte.
/// `async` : l'opération dure plusieurs secondes.
#[tauri::command(async)]
pub fn update_dmx_firmware(
    app: AppHandle,
    state: State<'_, DmxManager>,
    path: String,
) -> Result<InterfaceInfo, String> {
    if lock_or_recover(&state.link).target_port.is_some() {
        return Err("Disconnect the DMX interface before updating its firmware.".to_string());
    }

    let usb = port_usb_identity(&path);
    let send_progress = |progress: FlashProgress| {
        if let Err(e) = app.emit("dmx-firmware-progress", progress) {
            log::warn!("[DMX] Progression non transmise à l'interface: {}", e);
        }
    };

    firmware_update::flash_bundled_firmware(&path, &send_progress)?;
    send_progress(FlashProgress {
        phase: FlashPhase::Restarting,
        percent: 100,
    });

    let connection = connect_widget(&path, usb, POST_UPDATE_PROBE_TIMEOUT, true).map_err(|_| {
        format!(
            "The firmware was installed, but the interface on {} did not restart. Unplug it, plug it back in and connect again.",
            path
        )
    })?;
    let interface = connection.interface.clone();
    state.start_session(connection);
    Ok(interface)
}

#[derive(Serialize)]
pub struct DmxSnapshot {
    port: Option<String>,
    universe: Vec<u8>,
    status: LinkStatus,
    interface: Option<InterfaceInfo>,
    blackout: bool,
}

/// Port de la session en cours, dernier univers et état de la liaison.
#[tauri::command]
pub fn get_dmx_state(state: State<'_, DmxManager>) -> DmxSnapshot {
    let (port, status, interface) = {
        let link = lock_or_recover(&state.link);
        (
            link.target_port.clone(),
            link.status,
            link.interface.clone(),
        )
    };
    DmxSnapshot {
        port,
        universe: lock_or_recover(&state.universe).clone(),
        status,
        interface,
        blackout: state.blackout.load(Ordering::SeqCst),
    }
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

/// `channels` : dernier canal DMX à envoyer, le plus haut du patch.
#[tauri::command]
pub fn set_dmx_output_channels(state: State<'_, DmxManager>, channels: u16) {
    lock_or_recover(&state.output_size).set(usize::from(channels), Instant::now());
}

#[tauri::command]
pub fn set_dmx_master_channels(state: State<'_, DmxManager>, channels: Vec<MasterChannel>) {
    state.set_master_channels(channels);
}

/// Les 512 valeurs de la dernière trame, en octets bruts : l'aperçu de la scène
/// les lit plusieurs dizaines de fois par seconde.
#[tauri::command(async)]
pub fn get_dmx_output(state: State<'_, DmxManager>) -> tauri::ipc::Response {
    tauri::ipc::Response::new(lock_or_recover(&state.output).clone())
}

/// `active` : `None` inverse l'état. Retourne l'état du blackout après l'appel.
/// Ne dépend d'aucun état de l'interface : la trame suivante part à zéro.
#[tauri::command]
pub fn set_dmx_blackout(state: State<'_, DmxManager>, active: Option<bool>) -> bool {
    state.set_blackout(active)
}

/// Arrêt d'urgence (`Échap` en live) : blackout, fin du fondu en cours, arrêt
/// de tous les sons et de la projection. Tout se fait côté Rust : il marche
/// même si l'interface React ou le moteur de lecture sont bloqués.
#[tauri::command]
pub fn emergency_stop(app: AppHandle) {
    stop_everything(app);
}

/// L'arrêt d'urgence, demandé par l'écran, le clavier ou un contrôleur MIDI.
pub(crate) fn stop_everything(app: AppHandle) {
    app.state::<DmxManager>().emergency_stop();
    app.state::<crate::audio::AudioHandler>().stop_all();
    // Écouté par la fenêtre de projection, comme l'événement envoyé par le front.
    if let Err(e) = app.emit("stop-media", ()) {
        log::error!("[Emergency stop] Projection not reached: {}", e);
    }
    // En dernier, la scène : aucune cue ne part plus, et ce qu'elle aurait lancé
    // entre-temps s'arrête. Dans son propre thread : cette commande tourne sur le
    // thread principal, qui ne doit jamais attendre le moteur de lecture.
    let spawned = std::thread::Builder::new()
        .name("emergency-stop".into())
        .spawn(move || app.state::<crate::playback::PlaybackEngine>().abort());
    if let Err(e) = spawned {
        log::error!("[Emergency stop] Scene not stopped: {}", e);
    }
}

// --- Moteur d'émission ---------------------------------------------------------

/// Calcule l'univers intermédiaire à l'instant `now`.
/// Retourne (L'univers calculé, si la transition est terminée)
fn interpolate_state(t: &Transition, now: Instant) -> (Vec<u8>, bool) {
    let elapsed = now.saturating_duration_since(t.start_time).as_secs_f32();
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
    for channel in &master.channels {
        let index = usize::from(channel.channel).wrapping_sub(1);
        if let Some(value) = frame_universe.get_mut(index) {
            *value = channel.scale(*value, master.percent);
        }
    }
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
            log::warn!("[DMX] Erreur d'écriture: {}", error);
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
    let (port, interface) = {
        let mut link = lock_or_recover(&manager.link);
        // Fermé par l'utilisateur entre-temps : rien à signaler.
        let Some(port) = link.target_port.clone() else {
            return;
        };
        link.status = LinkStatus::Reconnecting;
        (port, link.interface.clone())
    };

    emit(DmxEvent::Link(LinkEvent {
        status: LinkStatus::Reconnecting,
        port: Some(port.clone()),
        interface,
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

fn write_universe(
    port: &mut dyn SerialPort,
    kind: InterfaceKind,
    universe: &[u8],
) -> io::Result<()> {
    match kind {
        InterfaceKind::StagecraftBox | InterfaceKind::EnttecUsbPro => {
            port.write_all(&enttec::dmx_message(universe))
        }
        InterfaceKind::EnttecOpenDmx => {
            // L'Open DMX n'a aucune intelligence : le PC produit lui-même le
            // break. Sa durée n'est pas limitée par le haut par la norme.
            port.set_break().map_err(io::Error::from)?;
            thread::sleep(OPEN_DMX_BREAK);
            port.clear_break().map_err(io::Error::from)?;
            port.write_all(&enttec::raw_dmx_packet(universe))
        }
    }
}

/// Envoie la requête de vie si elle est due. Une erreur ici est sans conséquence :
/// l'écriture des trames surveille déjà l'état du port.
fn send_heartbeat(manager: &DmxManager, port: &mut dyn SerialPort, kind: InterfaceKind) {
    let Some(request) = kind.heartbeat_request() else {
        return;
    };
    let now = Instant::now();
    {
        let mut diagnostics = lock_or_recover(&manager.diagnostics);
        let due = diagnostics
            .last_heartbeat
            .is_none_or(|last| now.duration_since(last) >= HEARTBEAT_PERIOD);
        if !due {
            return;
        }
        diagnostics.last_heartbeat = Some(now);
    }
    let _ = port.write_all(&request);
}

/// Une itération du moteur d'émission : avance la transition éventuelle,
/// puis envoie l'univers courant sur le port série s'il est ouvert.
fn output_tick(manager: &DmxManager, health: &mut WriteHealth, emit: &dyn Fn(DmxEvent)) {
    // --- 1. LOGIQUE DE TRANSITION & MISE À JOUR ---
    // Ordre des verrous : current_transition -> universe.
    {
        let mut trans_lock = lock_or_recover(&manager.current_transition);
        if let Some(t) = trans_lock.as_ref() {
            let (computed_universe, is_finished) = interpolate_state(t, Instant::now());

            // Mettre à jour l'univers réel avec le calcul de l'interpolation
            *lock_or_recover(&manager.universe) = computed_universe;

            if is_finished {
                log::debug!("[DMX] Transition finished.");
                *trans_lock = None;
            }
        }
    }

    // --- 2. Récupération des données (verrouillage court) ---
    let mut frame_universe = lock_or_recover(&manager.universe).clone();
    apply_master(&mut frame_universe, &lock_or_recover(&manager.master));
    // Tout dernier étage : le blackout l'emporte sur tout le reste.
    if manager.blackout.load(Ordering::SeqCst) {
        frame_universe.fill(0);
    }
    let (length, zero_from) = lock_or_recover(&manager.output_size).frame(Instant::now());
    if let Some(removed) = frame_universe.get_mut(zero_from..length) {
        removed.fill(0);
    }
    lock_or_recover(&manager.output).copy_from_slice(&frame_universe);
    frame_universe.truncate(length);
    let kind = lock_or_recover(&manager.link)
        .interface
        .as_ref()
        .map(|interface| interface.kind);

    // --- 3. Tentative d'envoi si le port existe ---
    let mut port_lock = lock_or_recover(&manager.write_port);
    let (Some(port), Some(kind)) = (port_lock.as_mut(), kind) else {
        *health = WriteHealth::default();
        return;
    };

    let result = write_universe(port.as_mut(), kind, &frame_universe);
    {
        let mut diagnostics = lock_or_recover(&manager.diagnostics);
        if result.is_ok() {
            diagnostics.frames_sent += 1;
        } else {
            diagnostics.write_errors += 1;
        }
    }
    if result.is_ok() {
        send_heartbeat(manager, port.as_mut(), kind);
    }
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

struct ReconnectTarget {
    path: String,
    kind: InterfaceKind,
    usb: Option<UsbIdentity>,
}

fn reopen(target: &ReconnectTarget) -> Result<Connection, String> {
    let path = match_port(&list_ports(), &target.path, target.usb.as_ref())
        .ok_or_else(|| format!("{} is not plugged in", target.path))?;
    let mode = match target.kind {
        InterfaceKind::EnttecOpenDmx => ConnectMode::OpenDmx,
        _ => ConnectMode::Auto,
    };
    // Une reconnexion en plein spectacle n'attend jamais de décision.
    connect_port(&path, mode, true).map_err(ConnectError::into_message)
}

/// Une tentative de réouverture du port perdu.
fn reconnect_tick(
    manager: &DmxManager,
    open: &dyn Fn(&ReconnectTarget) -> Result<Connection, String>,
    emit: &dyn Fn(DmxEvent),
) {
    let (target_port, target) = {
        let link = lock_or_recover(&manager.link);
        if link.status != LinkStatus::Reconnecting {
            return;
        }
        let (Some(path), Some(interface)) = (link.target_port.clone(), link.interface.as_ref())
        else {
            return;
        };
        (
            path.clone(),
            ReconnectTarget {
                path,
                kind: interface.kind,
                usb: interface.usb.clone(),
            },
        )
    };

    // Aucun verrou pendant l'ouverture et l'identification, qui peuvent être lentes.
    let Ok(connection) = open(&target) else {
        return;
    };
    // Un autre périphérique a pris la place : surtout ne pas lui envoyer de DMX.
    if connection.interface.kind != target.kind {
        return;
    }

    let path = connection.path.clone();
    let interface = connection.interface.clone();
    {
        let mut link = lock_or_recover(&manager.link);
        // L'utilisateur a pu se déconnecter pendant l'ouverture.
        if link.status != LinkStatus::Reconnecting
            || link.target_port.as_deref() != Some(target_port.as_str())
        {
            return;
        }
        *lock_or_recover(&manager.write_port) = Some(connection.writer);
        *lock_or_recover(&manager.read_port) = connection.reader;
        link.target_port = Some(connection.path);
        link.interface = Some(connection.interface);
        link.status = LinkStatus::Ok;
    }
    manager.reset_diagnostics();

    emit(DmxEvent::Link(LinkEvent {
        status: LinkStatus::Ok,
        port: Some(path.clone()),
        interface: Some(interface),
    }));
    emit(DmxEvent::Notification(AppNotification::dmx(
        "success",
        CONNECTION_KEY,
        "DMX interface reconnected",
        Some(format!("Output restored on {}.", path)),
    )));
}

// --- Messages de l'interface ----------------------------------------------------

/// Passe de `from` à `to` et prévient l'interface. `false` si l'état était autre.
fn change_link_status(
    manager: &DmxManager,
    from: LinkStatus,
    to: LinkStatus,
    emit: &dyn Fn(DmxEvent),
) -> bool {
    let (port, interface) = {
        let mut link = lock_or_recover(&manager.link);
        if link.status != from || link.target_port.is_none() {
            return false;
        }
        link.status = to;
        (link.target_port.clone(), link.interface.clone())
    };
    emit(DmxEvent::Link(LinkEvent {
        status: to,
        port,
        interface,
    }));
    true
}

fn on_interface_reply(manager: &DmxManager, now: Instant, emit: &dyn Fn(DmxEvent)) {
    lock_or_recover(&manager.diagnostics).last_reply = Some(now);
    if change_link_status(manager, LinkStatus::NoSignal, LinkStatus::Ok, emit) {
        emit(DmxEvent::Notification(AppNotification::dmx(
            "success",
            SIGNAL_KEY,
            "DMX interface is answering again",
            None,
        )));
    }
}

fn on_interface_status(
    manager: &DmxManager,
    last_error_report: &mut Option<Instant>,
    counters: InterfaceCounters,
    now: Instant,
    emit: &dyn Fn(DmxEvent),
) {
    let previous = {
        let mut diagnostics = lock_or_recover(&manager.diagnostics);
        let previous = diagnostics.counters.replace(counters);
        if previous.is_some_and(|before| counters.uptime_s < before.uptime_s) {
            diagnostics.restarts += 1;
        }
        previous
    };
    let Some(previous) = previous else {
        return;
    };

    if counters.uptime_s < previous.uptime_s {
        emit(DmxEvent::Notification(AppNotification::dmx(
            "warning",
            INTERFACE_RESTART_KEY,
            "DMX interface restarted",
            Some("It lost power or was reset. The current state was sent again.".to_string()),
        )));
    } else if counters.frames_bad > previous.frames_bad {
        let throttled =
            last_error_report.is_some_and(|last| now.duration_since(last) < INTERFACE_ERROR_PERIOD);
        if !throttled {
            *last_error_report = Some(now);
            emit(DmxEvent::Notification(AppNotification::dmx(
                "warning",
                INTERFACE_ERROR_KEY,
                "DMX interface rejected corrupted data",
                Some(format!(
                    "{} bad frames since it started. Check the USB cable.",
                    counters.frames_bad
                )),
            )));
        }
    }
}

fn handle_interface_frame(
    manager: &DmxManager,
    last_error_report: &mut Option<Instant>,
    frame: &Frame,
    now: Instant,
    emit: &dyn Fn(DmxEvent),
) {
    match frame.label {
        enttec::LABEL_GET_PARAMS => on_interface_reply(manager, now, emit),
        enttec::LABEL_STAGECRAFT_STATUS => {
            on_interface_reply(manager, now, emit);
            if let Some(counters) = enttec::parse_status(&frame.data) {
                on_interface_status(manager, last_error_report, counters, now, emit);
            }
        }
        _ => {}
    }
}

#[derive(Default)]
struct ReaderState {
    decoder: FrameDecoder,
    last_error_report: Option<Instant>,
}

/// Une itération du lecteur des réponses de l'interface.
fn read_tick(manager: &DmxManager, state: &mut ReaderState, emit: &dyn Fn(DmxEvent)) {
    let mut buffer = [0u8; 256];
    let read_result = {
        let mut read_lock = lock_or_recover(&manager.read_port);
        let Some(port) = read_lock.as_mut() else {
            state.decoder.reset();
            return;
        };
        // Sous Windows, une lecture en attente bloque les écritures sur le même
        // port : on ne lit donc que ce qui est déjà arrivé. Une erreur franche
        // sera détectée par l'écriture, qui gère la perte du port.
        if !matches!(port.bytes_to_read(), Ok(count) if count > 0) {
            return;
        }
        port.read(&mut buffer)
    };
    let Ok(count) = read_result else {
        return;
    };

    let now = Instant::now();
    for &byte in &buffer[..count] {
        if let Some(frame) = state.decoder.push(byte) {
            handle_interface_frame(manager, &mut state.last_error_report, &frame, now, emit);
        }
    }
}

// --- Surveillance ---------------------------------------------------------------

#[derive(Default)]
struct MonitorState {
    last_sample: Option<(Instant, u64)>,
}

/// Une fois par seconde : détecte une interface muette et publie les mesures.
fn monitor_tick(
    manager: &DmxManager,
    state: &mut MonitorState,
    now: Instant,
    emit: &dyn Fn(DmxEvent),
) {
    let (channels, _) = lock_or_recover(&manager.output_size).frame(now);
    let (status, expects_replies, target_hz, dmx_refresh_hz) = {
        let link = lock_or_recover(&manager.link);
        if link.target_port.is_none() {
            state.last_sample = None;
            return;
        }
        let interface = link.interface.as_ref();
        (
            link.status,
            interface.is_some_and(|i| i.kind.heartbeat_request().is_some()),
            interface.map_or(0.0, |i| 1.0 / i.kind.output_period(channels).as_secs_f32()),
            interface.and_then(|i| i.kind.dmx_refresh_hz(channels, i.interface_rate_hz)),
        )
    };

    let (frames_sent, write_errors, last_reply, counters, restarts) = {
        let diagnostics = lock_or_recover(&manager.diagnostics);
        (
            diagnostics.frames_sent,
            diagnostics.write_errors,
            diagnostics.last_reply,
            diagnostics.counters,
            diagnostics.restarts,
        )
    };

    let silent_for = last_reply.map(|last| now.saturating_duration_since(last));
    if expects_replies
        && status == LinkStatus::Ok
        && silent_for.is_some_and(|silence| silence >= HEARTBEAT_TIMEOUT)
        && change_link_status(manager, LinkStatus::Ok, LinkStatus::NoSignal, emit)
    {
        emit(DmxEvent::Notification(AppNotification::dmx(
            "warning",
            SIGNAL_KEY,
            "DMX interface is not answering",
            Some("No reply for 3 seconds. Lights hold their last state.".to_string()),
        )));
    }

    let output_hz = state.last_sample.map_or(0.0, |(at, frames)| {
        let elapsed = now.saturating_duration_since(at).as_secs_f32();
        if elapsed > 0.0 {
            frames_sent.saturating_sub(frames) as f32 / elapsed
        } else {
            0.0
        }
    });
    state.last_sample = Some((now, frames_sent));

    emit(DmxEvent::Health(HealthEvent {
        output_hz,
        target_hz,
        dmx_refresh_hz,
        channels: channels as u16,
        frames_sent,
        write_errors,
        last_reply_ms: silent_for
            .filter(|_| expects_replies)
            .map(|silence| silence.as_millis() as u64),
        interface_uptime_s: counters.map(|c| c.uptime_s),
        interface_frames_ok: counters.map(|c| c.frames_ok),
        interface_frames_bad: counters.map(|c| c.frames_bad),
        restarts,
    }));
}

// Le moteur de rendu DMX (Threads séparés)
pub fn spawn_dmx_thread(manager: &DmxManager, app: AppHandle) {
    // --- THREAD 1 : ÉMISSION DMX ---
    let output_manager = manager.clone();
    let output_app = app.clone();
    thread::spawn(move || {
        let emit = |event| emit_to_ui(&output_app, event);
        let mut health = WriteHealth::default();
        let mut next_tick = Instant::now();

        loop {
            // Une panique dans une itération ne doit jamais tuer le thread :
            // on la journalise et on repart à la frame suivante.
            let result = panic::catch_unwind(AssertUnwindSafe(|| {
                output_tick(&output_manager, &mut health, &emit)
            }));
            if result.is_err() {
                log::error!(
                    "[DMX] Panique dans le thread d'émission, reprise à la frame suivante."
                );
            }

            // Cadence absolue : le temps passé à écrire compte dans la période.
            next_tick += output_manager.output_period();
            let now = Instant::now();
            if next_tick > now {
                thread::sleep(next_tick - now);
            } else {
                next_tick = now;
            }
        }
    });

    // --- THREAD 2 : LECTURE DES RÉPONSES (Totalement asynchrone) ---
    let read_manager = manager.clone();
    let read_app = app.clone();
    thread::spawn(move || {
        let emit = |event| emit_to_ui(&read_app, event);
        let mut state = ReaderState::default();

        loop {
            let result = panic::catch_unwind(AssertUnwindSafe(|| {
                read_tick(&read_manager, &mut state, &emit)
            }));
            if result.is_err() {
                log::error!("[DMX-Reader] Panique dans le thread de lecture, reprise.");
                state.decoder.reset();
            }

            // Sommeil ultra-léger pour ne pas saturer le CPU si le port n'est pas connecté
            thread::sleep(Duration::from_millis(5));
        }
    });

    // --- THREAD 3 : RECONNEXION (séparé : ouvrir un port peut être lent) ---
    let reconnect_manager = manager.clone();
    let reconnect_app = app.clone();
    thread::spawn(move || {
        let emit = |event| emit_to_ui(&reconnect_app, event);

        loop {
            let result = panic::catch_unwind(AssertUnwindSafe(|| {
                reconnect_tick(&reconnect_manager, &reopen, &emit)
            }));
            if result.is_err() {
                log::error!("[DMX] Panique dans le thread de reconnexion, reprise.");
            }

            thread::sleep(RECONNECT_PERIOD);
        }
    });

    // --- THREAD 4 : SURVEILLANCE ET MESURES ---
    let monitor_manager = manager.clone();
    thread::spawn(move || {
        let emit = |event| emit_to_ui(&app, event);
        let mut state = MonitorState::default();

        loop {
            let result = panic::catch_unwind(AssertUnwindSafe(|| {
                monitor_tick(&monitor_manager, &mut state, Instant::now(), &emit)
            }));
            if result.is_err() {
                log::error!("[DMX] Panique dans le thread de surveillance, reprise.");
            }

            thread::sleep(MONITOR_PERIOD);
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
    use std::io::Write;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::mpsc;

    const SHORT_PROBE: Duration = Duration::from_millis(20);

    fn new_manager() -> DmxManager {
        DmxManager::new()
    }

    fn silent(_: DmxEvent) {}

    impl DmxManager {
        fn set_master(&self, percent: u8, channels: Vec<MasterChannel>) {
            self.set_master_percent(percent);
            self.set_master_channels(channels);
        }
    }

    fn plain_dimmer(channel: u16) -> MasterChannel {
        MasterChannel {
            channel,
            zero: 0,
            full: 255,
        }
    }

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
        breaks: Arc<AtomicU32>,
        read_calls: Arc<AtomicU32>,
    }

    impl Read for MockPort {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            self.read_calls.fetch_add(1, Ordering::SeqCst);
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
            Ok(StopBits::One)
        }
        fn timeout(&self) -> Duration {
            PORT_TIMEOUT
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
            Ok(self.incoming.front().map_or(0, |chunk| chunk.len() as u32))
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
            self.breaks.fetch_add(1, Ordering::SeqCst);
            Ok(())
        }
        fn clear_break(&self) -> serialport::Result<()> {
            Ok(())
        }
    }

    fn mock_reader(chunks: &[Vec<u8>]) -> BoxedPort {
        Box::new(MockPort {
            incoming: chunks.iter().cloned().collect(),
            ..MockPort::default()
        })
    }

    fn interface_of(kind: InterfaceKind) -> InterfaceInfo {
        InterfaceInfo {
            kind,
            name: kind.name().to_string(),
            firmware: None,
            protocol: None,
            hardware_revision: None,
            serial_number: None,
            break_us: None,
            mab_us: None,
            interface_rate_hz: None,
            usb: None,
        }
    }

    fn connection_of(path: &str, kind: InterfaceKind, port: MockPort) -> Connection {
        Connection {
            path: path.to_string(),
            writer: Box::new(port),
            reader: Some(mock_reader(&[])),
            interface: interface_of(kind),
        }
    }

    /// Une session ouverte sur "COM9". Retourne ce qui part sur le fil et
    /// l'erreur d'écriture à simuler.
    fn open_session_of(manager: &DmxManager, kind: InterfaceKind) -> (Written, WriteError) {
        let port = MockPort::default();
        let written = Arc::clone(&port.written);
        let write_error = Arc::clone(&port.write_error);
        manager.start_session(connection_of("COM9", kind, port));
        (written, write_error)
    }

    fn open_session(manager: &DmxManager) -> (Written, WriteError) {
        open_session_of(manager, InterfaceKind::StagecraftBox)
    }

    fn notifications(events: &[DmxEvent]) -> Vec<&AppNotification> {
        events
            .iter()
            .filter_map(|event| match event {
                DmxEvent::Notification(n) => Some(n),
                _ => None,
            })
            .collect()
    }

    fn link_statuses(events: &[DmxEvent]) -> Vec<LinkStatus> {
        events
            .iter()
            .filter_map(|event| match event {
                DmxEvent::Link(link) => Some(link.status),
                _ => None,
            })
            .collect()
    }

    fn set_reconnecting(manager: &DmxManager) {
        let mut link = manager.link.lock().unwrap();
        link.target_port = Some("COM9".to_string());
        link.status = LinkStatus::Reconnecting;
        link.interface = Some(interface_of(InterfaceKind::StagecraftBox));
    }

    fn stagecraft_params_reply(protocol: u8) -> Vec<u8> {
        enttec::encode(
            enttec::LABEL_GET_PARAMS,
            &[0, 1, 9, 1, 10, b'S', b'C', protocol, 1, 0, 0, 1, 0],
        )
    }

    fn probe(chunks: &[Vec<u8>]) -> (Result<ProbedWidget, ProbeError>, Vec<u8>) {
        let mut port = MockPort {
            incoming: chunks.iter().cloned().collect(),
            ..MockPort::default()
        };
        let written = Arc::clone(&port.written);
        let result = probe_widget(&mut port, SHORT_PROBE);
        let wire = written.lock().unwrap().clone();
        (result, wire)
    }

    // --- Easing et interpolation ---------------------------------------------

    const EASINGS: [&str; 4] = ["linear", "ease-in", "ease-out", "ease-in-out"];

    fn assert_close(actual: f32, expected: f32) {
        assert!(
            (actual - expected).abs() < 1e-6,
            "attendu {expected}, obtenu {actual}"
        );
    }

    #[test]
    fn every_easing_starts_at_zero_and_ends_at_one() {
        for easing in EASINGS {
            assert_close(apply_easing(0.0, easing), 0.0);
            assert_close(apply_easing(1.0, easing), 1.0);
        }
    }

    #[test]
    fn easing_values_at_midpoint() {
        assert_close(apply_easing(0.5, "linear"), 0.5);
        assert_close(apply_easing(0.5, "ease-in"), 0.25);
        assert_close(apply_easing(0.5, "ease-out"), 0.75);
        assert_close(apply_easing(0.5, "ease-in-out"), 0.5);
        assert_close(apply_easing(0.25, "ease-in-out"), 0.125);
        assert_close(apply_easing(0.75, "ease-in-out"), 0.875);
    }

    /// Un fondu ne doit jamais repartir en arrière ni sortir de [0, 1] :
    /// sinon une lampe clignote pendant la transition.
    #[test]
    fn every_easing_is_monotonic_and_bounded() {
        for easing in EASINGS {
            let mut previous = 0.0;
            for step in 0..=1000 {
                let value = apply_easing(step as f32 / 1000.0, easing);
                assert!(
                    (0.0..=1.0).contains(&value),
                    "{easing}: {value} hors bornes"
                );
                assert!(value >= previous, "{easing} décroît au pas {step}");
                previous = value;
            }
        }
    }

    #[test]
    fn ease_in_out_is_symmetric() {
        for step in 0..=100 {
            let t = step as f32 / 100.0;
            let sum = apply_easing(t, "ease-in-out") + apply_easing(1.0 - t, "ease-in-out");
            assert!((sum - 1.0).abs() < 1e-5, "asymétrie à t = {t}");
        }
    }

    #[test]
    fn unknown_easing_falls_back_to_linear() {
        for t in [0.0, 0.3, 0.5, 0.9, 1.0] {
            assert_close(apply_easing(t, "bounce"), t);
            assert_close(apply_easing(t, ""), t);
        }
    }

    fn transition(start: Vec<u8>, target: Vec<u8>, duration_ms: u64, easing: &str) -> Transition {
        Transition {
            start_universe: start,
            target_universe: target,
            start_time: Instant::now(),
            duration: Duration::from_millis(duration_ms),
            easing: easing.into(),
        }
    }

    fn at(t: &Transition, elapsed_ms: u64) -> (Vec<u8>, bool) {
        interpolate_state(t, t.start_time + Duration::from_millis(elapsed_ms))
    }

    #[test]
    fn interpolation_starts_from_the_current_state() {
        let t = transition(vec![10; 512], vec![200; 512], 1000, "linear");
        let (universe, finished) = at(&t, 0);
        assert_eq!(universe.len(), 512);
        assert!(universe.iter().all(|&v| v == 10));
        assert!(!finished);
    }

    #[test]
    fn linear_interpolation_halfway_rounds_to_nearest() {
        let t = transition(vec![0; 512], vec![255; 512], 1000, "linear");
        let (universe, finished) = at(&t, 500);
        assert!(universe.iter().all(|&v| v == 128), "127.5 arrondi à 128");
        assert!(!finished);
    }

    #[test]
    fn interpolation_fades_down_as_well_as_up() {
        let mut start = vec![0; 512];
        let mut target = vec![0; 512];
        start[0] = 200; // descend
        target[1] = 200; // monte
        start[2] = 77; // ne bouge pas
        target[2] = 77;
        let t = transition(start, target, 1000, "linear");
        let (universe, _) = at(&t, 250);
        assert_eq!(&universe[..3], &[150, 50, 77]);
    }

    #[test]
    fn interpolation_follows_the_easing() {
        let t = transition(vec![0; 512], vec![200; 512], 1000, "ease-in");
        assert_eq!(at(&t, 500).0[0], 50);
        let t = transition(vec![0; 512], vec![200; 512], 1000, "ease-out");
        assert_eq!(at(&t, 500).0[0], 150);
    }

    #[test]
    fn interpolation_ends_exactly_on_target() {
        let target: Vec<u8> = (0..512).map(|i| (i % 256) as u8).collect();
        let t = transition(vec![255; 512], target.clone(), 1000, "ease-in-out");
        let (universe, finished) = at(&t, 1000);
        assert_eq!(universe, target);
        assert!(finished);

        // Une frame en retard ne dépasse pas la cible.
        let (universe, finished) = at(&t, 5000);
        assert_eq!(universe, target);
        assert!(finished);
    }

    #[test]
    fn zero_duration_jumps_to_target() {
        let t = transition(vec![0; 512], vec![99; 512], 0, "linear");
        let (universe, finished) = at(&t, 0);
        assert!(universe.iter().all(|&v| v == 99));
        assert!(finished);
    }

    /// Une horloge qui semble revenir avant le début ne doit pas paniquer.
    #[test]
    fn time_before_start_stays_on_start_state() {
        let t = transition(vec![30; 512], vec![90; 512], 1000, "linear");
        let earlier = t.start_time.checked_sub(Duration::from_millis(10));
        if let Some(earlier) = earlier {
            let (universe, finished) = interpolate_state(&t, earlier);
            assert!(universe.iter().all(|&v| v == 30));
            assert!(!finished);
        }
    }

    /// Des univers incomplets sont complétés par des zéros, jamais d'accès hors bornes.
    #[test]
    fn short_universes_are_padded_with_zeros() {
        let t = transition(vec![100; 3], vec![200; 5], 1000, "linear");
        let (universe, _) = at(&t, 500);
        assert_eq!(universe.len(), 512);
        assert_eq!(&universe[..6], &[150, 150, 150, 100, 100, 0]);
        assert!(universe[5..].iter().all(|&v| v == 0));
    }

    #[test]
    fn output_tick_clears_a_finished_transition() {
        let manager = new_manager();
        manager.begin_transition(vec![60; 512], 0, "linear".into());
        tick(&manager);
        assert!(lock_or_recover(&manager.current_transition).is_none());
        assert!(lock_or_recover(&manager.universe).iter().all(|&v| v == 60));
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

    #[test]
    fn master_scales_only_its_channels_on_the_wire() {
        let manager = new_manager();
        let (written, _) = open_session(&manager);
        manager.set_universe(vec![200; 512]);
        manager.set_master(50, [1, 512, 0, 513].map(plain_dimmer).to_vec());
        tick(&manager);

        let wire = written.lock().unwrap();
        assert_eq!(wire[5], 100, "canal 1 sous master");
        assert_eq!(wire[6], 200, "canal 2 hors master");
        assert_eq!(wire[516], 100, "canal 512 sous master");
        assert!(lock_or_recover(&manager.universe).iter().all(|&v| v == 200));
    }

    #[test]
    fn blackout_zeroes_the_wire_and_keeps_the_universe_underneath() {
        let manager = new_manager();
        let (written, _) = open_session(&manager);
        manager.set_universe(vec![200; 512]);
        assert!(manager.set_blackout(None), "inverse : actif");
        tick(&manager);
        {
            let mut wire = written.lock().unwrap();
            assert!(wire[5..517].iter().all(|&v| v == 0));
            wire.clear();
        }
        // Un preset envoyé pendant le blackout ne rallume rien.
        manager.set_universe(vec![150; 512]);
        tick(&manager);
        {
            let mut wire = written.lock().unwrap();
            assert!(wire[5..517].iter().all(|&v| v == 0));
            wire.clear();
        }
        // À la levée, le plateau retrouve l'état courant.
        assert!(!manager.set_blackout(Some(false)));
        tick(&manager);
        assert_eq!(written.lock().unwrap()[5], 150);
    }

    #[test]
    fn emergency_stop_blacks_out_and_freezes_the_fade() {
        let manager = new_manager();
        let (written, _) = open_session(&manager);
        manager.begin_transition(vec![255; 512], 10_000, "linear".into());
        manager.emergency_stop();
        assert!(lock_or_recover(&manager.current_transition).is_none());
        tick(&manager);
        assert!(written.lock().unwrap()[5..517].iter().all(|&v| v == 0));
        assert!(manager.blackout.load(Ordering::SeqCst));
    }

    /// Régression : bouger le master pendant un fondu ne doit pas l'annuler,
    /// et le preset suivant reste soumis au master.
    #[test]
    fn master_does_not_cancel_transition_and_survives_next_preset() {
        let manager = new_manager();
        let (written, _) = open_session(&manager);
        manager.begin_transition(vec![255; 512], 10_000, "linear".into());
        manager.set_master(50, vec![plain_dimmer(1)]);
        assert!(lock_or_recover(&manager.current_transition).is_some());

        manager.set_universe(vec![100; 512]);
        tick(&manager);
        assert_eq!(written.lock().unwrap()[5], 50);
    }

    #[test]
    fn master_rounds_like_the_fader() {
        let mut universe = vec![255, 1];
        apply_master(
            &mut universe,
            &Master {
                percent: 33,
                channels: vec![plain_dimmer(1), plain_dimmer(2)],
            },
        );
        assert_eq!(universe, vec![84, 0]);
    }

    #[test]
    fn master_leaves_the_values_that_are_not_a_level() {
        // Dimmer de 8 à 134, puis strobe, puis ouvert.
        let channel = MasterChannel {
            channel: 1,
            zero: 8,
            full: 134,
        };
        assert_eq!(channel.scale(134, 50), 71);
        assert_eq!(channel.scale(134, 0), 8);
        assert_eq!(channel.scale(3, 50), 3, "fermé");
        assert_eq!(channel.scale(240, 50), 240, "strobe");
        assert_eq!(channel.scale(240, 0), 8, "strobe, master en bas");
        // Canal inversé : 255 est éteint.
        let inverted = MasterChannel {
            channel: 1,
            zero: 255,
            full: 0,
        };
        assert_eq!(inverted.scale(0, 0), 255);
        assert_eq!(inverted.scale(55, 50), 155);
    }

    #[test]
    fn output_is_what_goes_on_the_wire_even_without_interface() {
        let manager = new_manager();
        manager.set_universe(vec![200; 512]);
        manager.set_master(50, vec![plain_dimmer(1)]);
        tick(&manager);
        assert_eq!(lock_or_recover(&manager.output)[..2], [100, 200]);

        manager.set_blackout(Some(true));
        tick(&manager);
        assert!(lock_or_recover(&manager.output).iter().all(|&v| v == 0));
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
        let open = |target: &ReconnectTarget| -> Result<Connection, String> {
            assert_eq!(target.path, "COM9");
            let port = opened.borrow_mut().take().unwrap();
            Ok(connection_of("COM9", target.kind, port))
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
        assert_eq!(written.lock().unwrap()[5], 77);
    }

    #[test]
    fn reconnect_follows_a_new_port_number() {
        let manager = new_manager();
        set_reconnecting(&manager);
        let open = |target: &ReconnectTarget| -> Result<Connection, String> {
            Ok(connection_of("COM12", target.kind, MockPort::default()))
        };

        reconnect_tick(&manager, &open, &silent);

        let link = manager.link.lock().unwrap();
        assert_eq!(link.status, LinkStatus::Ok);
        assert_eq!(link.target_port.as_deref(), Some("COM12"));
    }

    #[test]
    fn reconnect_refuses_a_different_kind_of_interface() {
        let manager = new_manager();
        set_reconnecting(&manager);
        let open = |_: &ReconnectTarget| -> Result<Connection, String> {
            Ok(connection_of(
                "COM9",
                InterfaceKind::EnttecUsbPro,
                MockPort::default(),
            ))
        };

        reconnect_tick(&manager, &open, &silent);

        assert!(manager.write_port.lock().unwrap().is_none());
        assert_eq!(
            manager.link.lock().unwrap().status,
            LinkStatus::Reconnecting
        );
    }

    #[test]
    fn failed_reconnect_keeps_trying_silently() {
        let manager = new_manager();
        set_reconnecting(&manager);
        let open =
            |_: &ReconnectTarget| -> Result<Connection, String> { Err("absent".to_string()) };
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
        set_reconnecting(&manager);
        let closing = manager.clone();
        let open = |target: &ReconnectTarget| -> Result<Connection, String> {
            closing.close();
            Ok(connection_of("COM9", target.kind, MockPort::default()))
        };
        let events = RefCell::new(Vec::new());
        let emit = |event| events.borrow_mut().push(event);

        reconnect_tick(&manager, &open, &emit);

        assert!(manager.write_port.lock().unwrap().is_none());
        assert!(events.borrow().is_empty());
    }

    #[test]
    fn a_silent_port_is_refused() {
        let (result, wire) = probe(&[]);
        assert_eq!(result, Err(ProbeError::NoAnswer));
        assert_eq!(&wire[..7], &enttec::get_params_request(8)[..]);
    }

    #[test]
    fn random_bytes_are_not_an_interface() {
        let (result, _) = probe(&[vec![0x12, 0x34, 0x56, 0xE7, 0x00]]);
        assert_eq!(result, Err(ProbeError::NoAnswer));
    }

    #[test]
    fn a_stagecraft_box_is_identified() {
        let (result, _) = probe(&[stagecraft_params_reply(1)]);
        let probed = result.unwrap();
        let info = describe_widget(probed, None, "COM9").unwrap();
        assert_eq!(info.kind, InterfaceKind::StagecraftBox);
        assert_eq!(info.firmware.as_deref(), Some("1.0.0"));
        assert_eq!(info.interface_rate_hz, Some(10));
    }

    /// Régression : sous Windows, une lecture en attente bloque l'écriture, ce
    /// qui faisait tomber la sortie à 7 Hz.
    #[test]
    fn the_reader_never_waits_on_a_silent_interface() {
        let manager = new_manager();
        open_session(&manager);
        let port = MockPort::default();
        let read_calls = Arc::clone(&port.read_calls);
        *manager.read_port.lock().unwrap() = Some(Box::new(port));

        read_tick(&manager, &mut ReaderState::default(), &silent);

        assert_eq!(read_calls.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn only_the_patched_channels_go_on_the_wire() {
        let manager = new_manager();
        let (written, _) = open_session(&manager);
        manager
            .output_size
            .lock()
            .unwrap()
            .set(30, Instant::now() - OUTPUT_SHRINK_GRACE);
        manager.set_universe(vec![9; 512]);

        tick(&manager);

        let wire = written.lock().unwrap();
        assert_eq!(&wire[..5], &[0x7E, 6, 31, 0, 0]);
        assert_eq!(wire[5], 9);
        assert_eq!(wire[35], 0xE7);
    }

    #[test]
    fn a_removed_channel_is_switched_off_before_it_stops_being_sent() {
        let start = Instant::now();
        let mut size = OutputSize::new();

        size.set(30, start);

        assert_eq!(size.frame(start), (512, 30));
        assert_eq!(size.frame(start + OUTPUT_SHRINK_GRACE), (30, 30));
    }

    #[test]
    fn removed_channels_are_zero_on_the_wire_while_draining() {
        let manager = new_manager();
        let (written, _) = open_session(&manager);
        manager.set_universe(vec![9; 512]);
        manager.output_size.lock().unwrap().set(30, Instant::now());

        tick(&manager);

        let wire = written.lock().unwrap();
        assert_eq!(wire[5 + 29], 9, "dernier canal conservé");
        assert_eq!(wire[5 + 30], 0, "premier canal retiré");
        assert_eq!(wire[5 + 511], 0, "dernier canal retiré");
    }

    #[test]
    fn growing_the_universe_takes_effect_at_once() {
        let start = Instant::now();
        let mut size = OutputSize::new();
        size.set(30, start);
        size.set(512, start);
        assert_eq!(size.frame(start), (512, 512));
    }

    #[test]
    fn output_size_stays_within_the_enttec_limits() {
        let start = Instant::now() - OUTPUT_SHRINK_GRACE;
        let mut size = OutputSize::new();
        size.set(3, start);
        assert_eq!(size.channels, MIN_OUTPUT_CHANNELS);
        size.set(9000, start);
        assert_eq!(size.channels, FULL_UNIVERSE);
    }

    #[test]
    fn the_output_rate_follows_the_universe_size() {
        let full = stagecraft_output_period(512);
        assert!(full >= Duration::from_millis(45) && full <= Duration::from_millis(50));
        assert_eq!(stagecraft_output_period(27), FASTEST_OUTPUT_PERIOD);

        assert_eq!(stagecraft_dmx_refresh_hz(512), 10);
        assert_eq!(stagecraft_dmx_refresh_hz(100), 49);
        assert_eq!(stagecraft_dmx_refresh_hz(24), 163);
    }

    #[test]
    fn a_genuine_pro_is_identified_with_its_serial_number() {
        let (result, _) = probe(&[
            enttec::encode(
                enttec::LABEL_GET_PARAMS,
                &[44, 1, 9, 1, 40, 0, 0, 0, 0, 0, 0, 0, 0],
            ),
            enttec::encode(enttec::LABEL_GET_SERIAL, &[0x78, 0x56, 0x34, 0x12]),
        ]);
        let info = describe_widget(result.unwrap(), None, "COM9").unwrap();
        assert_eq!(info.kind, InterfaceKind::EnttecUsbPro);
        assert_eq!(info.firmware.as_deref(), Some("1.44"));
        assert_eq!(info.serial_number.as_deref(), Some("12345678"));
    }

    #[test]
    fn a_v0_firmware_is_reported_as_outdated() {
        let (result, _) = probe(&[b"[STATUS] CONNECTED\r\n".to_vec()]);
        assert_eq!(result, Err(ProbeError::LegacyFirmware));
    }

    #[test]
    fn an_incompatible_protocol_is_refused() {
        let (result, _) = probe(&[stagecraft_params_reply(2)]);
        let error = describe_widget(result.unwrap(), None, "COM9").unwrap_err();
        assert!(error.into_message().contains("protocol v2"));
    }

    #[test]
    fn an_older_protocol_requires_an_update() {
        let (result, _) = probe(&[stagecraft_params_reply(0)]);
        let error = describe_widget(result.unwrap(), None, "COM9").unwrap_err();
        let ConnectError::OutdatedFirmware(offer) = error else {
            panic!("une mise à jour était attendue");
        };
        assert!(!offer.can_connect_anyway);
        assert_eq!(offer.available, firmware_update::bundled_version());
    }

    #[test]
    fn an_older_compatible_firmware_gets_an_optional_offer() {
        let mut interface = interface_of(InterfaceKind::StagecraftBox);
        interface.firmware = Some("0.9.0".to_string());
        let offer = optional_update(&interface).unwrap();
        assert!(offer.can_connect_anyway);
        assert_eq!(offer.installed.as_deref(), Some("0.9.0"));

        interface.firmware = Some(firmware_update::bundled_version());
        assert_eq!(optional_update(&interface), None);
    }

    #[test]
    fn a_genuine_pro_is_never_offered_our_firmware() {
        let mut interface = interface_of(InterfaceKind::EnttecUsbPro);
        interface.firmware = Some("0.1.0".to_string());
        assert_eq!(optional_update(&interface), None);
    }

    #[test]
    fn open_dmx_needs_an_ft232() {
        let ftdi = UsbIdentity {
            vid: FTDI_VID,
            pid: FT232_PID,
            serial_number: None,
            manufacturer: None,
            product: None,
        };
        let ch340 = UsbIdentity {
            vid: 0x1A86,
            pid: 0x7523,
            ..ftdi.clone()
        };
        assert!(is_open_dmx_candidate(Some(&ftdi)));
        assert!(!is_open_dmx_candidate(Some(&ch340)));
        assert!(!is_open_dmx_candidate(None));
        assert!(connect_open_dmx("COM9", Some(ch340)).is_err());
    }

    #[test]
    fn open_dmx_gets_a_break_and_a_raw_packet() {
        let manager = new_manager();
        let port = MockPort::default();
        let written = Arc::clone(&port.written);
        let breaks = Arc::clone(&port.breaks);
        manager.start_session(connection_of("COM9", InterfaceKind::EnttecOpenDmx, port));
        manager.set_universe(vec![9; 512]);

        tick(&manager);

        assert_eq!(breaks.load(Ordering::SeqCst), 1);
        let wire = written.lock().unwrap();
        assert_eq!(wire.len(), 513);
        assert_eq!(&wire[..2], &[0, 9]);
    }

    #[test]
    fn heartbeat_goes_out_at_most_once_per_period() {
        let manager = new_manager();
        let (written, _) = open_session(&manager);

        tick(&manager);
        tick(&manager);

        let wire = written.lock().unwrap();
        assert_eq!(wire.len(), 518 * 2 + 5);
        assert_eq!(&wire[518..523], &[0x7E, 128, 0, 0, 0xE7]);
    }

    #[test]
    fn a_genuine_pro_is_only_polled_with_get_parameters() {
        let manager = new_manager();
        let (written, _) = open_session_of(&manager, InterfaceKind::EnttecUsbPro);

        tick(&manager);

        assert_eq!(
            &written.lock().unwrap()[518..],
            &[0x7E, 3, 2, 0, 0, 0, 0xE7]
        );
    }

    fn monitor(manager: &DmxManager, state: &mut MonitorState, now: Instant) -> Vec<DmxEvent> {
        let events = RefCell::new(Vec::new());
        monitor_tick(manager, state, now, &|event| {
            events.borrow_mut().push(event)
        });
        events.into_inner()
    }

    #[test]
    fn a_mute_interface_reaches_the_ui_once_then_recovers() {
        let manager = new_manager();
        open_session(&manager);
        let start = Instant::now();
        let mut state = MonitorState::default();

        let first = monitor(&manager, &mut state, start + Duration::from_secs(1));
        assert!(link_statuses(&first).is_empty());

        let lost = monitor(&manager, &mut state, start + Duration::from_secs(4));
        assert_eq!(link_statuses(&lost), vec![LinkStatus::NoSignal]);
        assert_eq!(notifications(&lost)[0].severity, "warning");
        let again = monitor(&manager, &mut state, start + Duration::from_secs(5));
        assert!(link_statuses(&again).is_empty());

        let events = RefCell::new(Vec::new());
        let emit = |event| events.borrow_mut().push(event);
        let reply = Frame {
            label: enttec::LABEL_GET_PARAMS,
            data: vec![],
        };
        let at = start + Duration::from_secs(6);
        handle_interface_frame(&manager, &mut None, &reply, at, &emit);
        handle_interface_frame(&manager, &mut None, &reply, at, &emit);

        assert_eq!(manager.link.lock().unwrap().status, LinkStatus::Ok);
        let events = events.borrow();
        assert_eq!(link_statuses(&events), vec![LinkStatus::Ok]);
        assert_eq!(notifications(&events)[0].key, SIGNAL_KEY);
    }

    #[test]
    fn open_dmx_never_times_out_on_silence() {
        let manager = new_manager();
        open_session_of(&manager, InterfaceKind::EnttecOpenDmx);
        let later = Instant::now() + Duration::from_secs(60);

        let events = monitor(&manager, &mut MonitorState::default(), later);

        assert!(link_statuses(&events).is_empty());
        assert_eq!(manager.link.lock().unwrap().status, LinkStatus::Ok);
    }

    #[test]
    fn health_measures_the_real_output_rate() {
        let manager = new_manager();
        open_session(&manager);
        let start = Instant::now();
        let mut state = MonitorState::default();
        monitor(&manager, &mut state, start);

        for _ in 0..20 {
            tick(&manager);
        }
        let events = monitor(&manager, &mut state, start + Duration::from_secs(2));

        let health = events
            .iter()
            .find_map(|event| match event {
                DmxEvent::Health(health) => Some(health),
                _ => None,
            })
            .unwrap();
        assert_eq!(health.output_hz, 10.0);
        assert_eq!(health.frames_sent, 20);
    }

    fn status_frame(uptime: u32, ok: u32, bad: u32) -> Frame {
        let mut data = uptime.to_le_bytes().to_vec();
        data.extend(ok.to_le_bytes());
        data.extend(bad.to_le_bytes());
        Frame {
            label: enttec::LABEL_STAGECRAFT_STATUS,
            data,
        }
    }

    #[test]
    fn a_rebooted_interface_is_counted_and_reported() {
        let manager = new_manager();
        open_session(&manager);
        let events = RefCell::new(Vec::new());
        let emit = |event| events.borrow_mut().push(event);
        let now = Instant::now();
        let mut last = None;

        handle_interface_frame(&manager, &mut last, &status_frame(100, 5, 0), now, &emit);
        assert!(events.borrow().is_empty());

        handle_interface_frame(&manager, &mut last, &status_frame(2, 1, 0), now, &emit);

        assert_eq!(manager.diagnostics.lock().unwrap().restarts, 1);
        let events = events.borrow();
        assert_eq!(notifications(&events)[0].key, INTERFACE_RESTART_KEY);
    }

    #[test]
    fn bad_frames_are_reported_with_a_throttle() {
        let manager = new_manager();
        open_session(&manager);
        let events = RefCell::new(Vec::new());
        let emit = |event| events.borrow_mut().push(event);
        let start = Instant::now();
        let mut last = None;

        // Les erreurs d'avant la connexion ne comptent pas.
        handle_interface_frame(&manager, &mut last, &status_frame(1, 5, 9), start, &emit);
        handle_interface_frame(&manager, &mut last, &status_frame(2, 5, 10), start, &emit);
        handle_interface_frame(
            &manager,
            &mut last,
            &status_frame(3, 5, 11),
            start + Duration::from_millis(500),
            &emit,
        );
        handle_interface_frame(
            &manager,
            &mut last,
            &status_frame(4, 5, 12),
            start + Duration::from_secs(2),
            &emit,
        );

        let events = events.borrow();
        let notes = notifications(&events);
        assert_eq!(notes.len(), 2);
        assert_eq!(notes[0].key, INTERFACE_ERROR_KEY);
    }

    /// Une réponse coupée par le timeout de lecture ne doit pas être perdue.
    #[test]
    fn a_reply_split_across_reads_is_reassembled() {
        let manager = new_manager();
        open_session(&manager);
        let reply = status_frame(1, 2, 3);
        let bytes = enttec::encode(reply.label, &reply.data);
        let (head, tail) = bytes.split_at(6);
        let mut state = ReaderState::default();

        *manager.read_port.lock().unwrap() = Some(mock_reader(&[head.to_vec()]));
        read_tick(&manager, &mut state, &silent);
        assert!(manager.diagnostics.lock().unwrap().counters.is_none());

        *manager.read_port.lock().unwrap() = Some(mock_reader(&[tail.to_vec()]));
        read_tick(&manager, &mut state, &silent);
        assert_eq!(
            manager.diagnostics.lock().unwrap().counters,
            Some(InterfaceCounters {
                uptime_s: 1,
                frames_ok: 2,
                frames_bad: 3
            })
        );
    }

    fn usb_port(path: &str, serial: Option<&str>) -> PortInfo {
        PortInfo {
            path: path.to_string(),
            usb: Some(UsbIdentity {
                vid: FTDI_VID,
                pid: FT232_PID,
                serial_number: serial.map(str::to_string),
                manufacturer: None,
                product: None,
            }),
            open_dmx_candidate: true,
        }
    }

    #[test]
    fn a_device_is_found_again_by_its_serial_number() {
        let wanted = usb_port("COM5", Some("A")).usb;
        let ports = [usb_port("COM7", Some("B")), usb_port("COM8", Some("A"))];
        assert_eq!(
            match_port(&ports, "COM5", wanted.as_ref()).as_deref(),
            Some("COM8")
        );
    }

    #[test]
    fn an_ambiguous_device_without_serial_number_is_not_guessed() {
        let wanted = usb_port("COM5", None).usb;
        let ports = [usb_port("COM7", None), usb_port("COM8", None)];
        assert_eq!(match_port(&ports, "COM5", wanted.as_ref()), None);

        let ports = [usb_port("COM7", None), usb_port("COM5", None)];
        assert_eq!(
            match_port(&ports, "COM5", wanted.as_ref()).as_deref(),
            Some("COM5")
        );
    }

    #[test]
    fn a_missing_device_is_not_matched() {
        let wanted = usb_port("COM5", Some("A")).usb;
        assert_eq!(match_port(&[], "COM5", wanted.as_ref()), None);
    }
}
