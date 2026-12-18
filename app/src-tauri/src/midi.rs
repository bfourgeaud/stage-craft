//! MIDI controllers: their ports, and what their buttons and faders do.
//!
//! Two threads:
//! - `midi-ports` looks for controllers, opens them and closes them, which can
//!   be slow. `midir` gives no notice when one is plugged in: it looks again
//!   every two seconds.
//! - `midi` gets the messages and performs the actions at once, straight on the
//!   playback engine: GO works even if the UI is frozen.
//!
//! A controller that is not set up is left alone: on Windows, an open port is
//! taken from the other applications.
#![deny(clippy::unwrap_used, clippy::expect_used)]

use crate::audio::AudioHandler;
use crate::dmx::{lock_or_recover, DmxManager};
use crate::levels;
use crate::midi_map::{
    decode, device_name, Action, Control, Heard, Learner, Mapper, Mapping, Message, Order,
};
use crate::playback::PlaybackEngine;
use crate::project_file::write_atomic;
use midir::{Ignore, MidiInput, MidiInputConnection, MidiInputPort};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::PathBuf;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

// Same names as in `constants.ts`.
const STATE_EVENT: &str = "midi-state";
const REQUEST_EVENT: &str = "midi-request";
const NOTIFICATION_EVENT: &str = "app-notification";

const CLIENT_NAME: &str = "StageCraft";
const MAPPING_FILE: &str = "midi.json";
const PORT_CHECK_INTERVAL: Duration = Duration::from_secs(2);

/// A fader sends hundreds of values a second: the screen gets fewer.
const REPORT_INTERVAL: Duration = Duration::from_millis(40);

// --- What the controllers act on ----------------------------------------------

/// Replaced by a fake in the tests.
trait Desk: Send + 'static {
    fn is_live(&self) -> bool;
    /// GO, pause, skip the delay, emergency stop.
    fn press(&self, action: Action);
    /// `None` turns it over. Returns the new state.
    fn blackout(&self, active: Option<bool>) -> bool;
    /// From 0 to 1. `None`: nothing to act on.
    fn level(&self, action: Action) -> Option<f32>;
    fn set_level(&self, action: Action, level: f32);
    fn report_levels(&self);
    fn emit(&self, event: &str, payload: Value);
    fn save(&self, mapping: &Mapping) -> Result<(), String>;
}

struct TauriDesk(AppHandle);

impl Desk for TauriDesk {
    fn is_live(&self) -> bool {
        self.0.state::<PlaybackEngine>().is_live()
    }

    fn press(&self, action: Action) {
        let engine = self.0.state::<PlaybackEngine>();
        match action {
            Action::Go => engine.go(),
            Action::Pause => engine.toggle_pause(),
            Action::SkipWait => engine.skip_current_wait(),
            Action::EmergencyStop => crate::dmx::stop_everything(self.0.clone()),
            _ => {}
        }
    }

    fn blackout(&self, active: Option<bool>) -> bool {
        self.0.state::<DmxManager>().set_blackout(active)
    }

    fn level(&self, action: Action) -> Option<f32> {
        let masters = || levels::masters(&self.0);
        match action {
            Action::LightMaster => Some(f32::from(masters().light) / 100.0),
            Action::SoundMaster => Some(f32::from(masters().sound) / 100.0),
            Action::SoundVolume => {
                let sound = self.0.state::<AudioHandler>().last_sound();
                sound.map(|s| s.volume)
            }
            _ => Some(0.0),
        }
    }

    fn set_level(&self, action: Action, level: f32) {
        match action {
            Action::LightMaster => levels::set_light(&self.0, levels::percent(level)),
            Action::SoundMaster => levels::set_sound(&self.0, levels::percent(level)),
            Action::SoundVolume => {
                let audio = self.0.state::<AudioHandler>();
                if let Some(sound) = audio.last_sound() {
                    audio.set_volume(&sound.asset_id, level);
                }
            }
            _ => {}
        }
    }

    fn report_levels(&self) {
        levels::emit(&self.0);
    }

    fn emit(&self, event: &str, payload: Value) {
        if let Err(e) = self.0.emit(event, payload) {
            log::error!("[MIDI] {} not sent: {}", event, e);
        }
    }

    fn save(&self, mapping: &Mapping) -> Result<(), String> {
        let path = mapping_path(&self.0)?;
        let content = serde_json::to_vec_pretty(mapping).map_err(|e| e.to_string())?;
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        write_atomic(&path, &content).map_err(|e| e.to_string())
    }
}

fn mapping_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join(MAPPING_FILE))
}

/// A file that cannot be understood is put aside, never overwritten.
fn load_mapping(app: &AppHandle) -> Mapping {
    let read = mapping_path(app).and_then(|path| match fs::read(&path) {
        Ok(content) => Ok(Some((path, content))),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    });
    let (path, content) = match read {
        Ok(Some(found)) => found,
        Ok(None) => return Mapping::default(),
        Err(e) => {
            log::error!("[MIDI] Controllers not read: {}", e);
            return Mapping::default();
        }
    };
    Mapping::parse(&content).unwrap_or_else(|e| {
        log::error!("[MIDI] Unreadable {}, put aside: {}", path.display(), e);
        if let Err(e) = fs::rename(&path, path.with_extension("unreadable.json")) {
            log::error!("[MIDI] Not put aside: {}", e);
        }
        Mapping::default()
    })
}

// --- State shown by the UI ----------------------------------------------------

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "kebab-case")]
enum PortStatus {
    /// Plugged in, but not set up.
    Available,
    /// It cannot be opened: used by another application, usually.
    Busy,
    Connected,
}

#[derive(Clone, Debug, PartialEq)]
struct Port {
    /// Of the system: two identical controllers have the same name.
    id: String,
    name: String,
    status: PortStatus,
}

/// Of two controllers with the same name, the one that works best.
fn status_of(ports: &[Port], name: &str) -> Option<PortStatus> {
    let same_name = ports.iter().filter(|p| p.name == name);
    same_name.map(|p| p.status).max()
}

struct Conflict {
    device: String,
    control: Control,
    action: Action,
    used_by: Action,
}

enum Input {
    Ports(Vec<Port>),
    /// Port, then bytes.
    Message(String, Vec<u8>),
    Setup(bool),
    /// `None`: gives up.
    Learn(Option<Action>),
    /// Takes the control found from the action that uses it.
    Replace,
    Unbind(String, Action),
    Forget(String),
    /// The UI asks for a confirmation: GO waits for the answer.
    Confirming(bool),
}

/// The ports to open.
#[derive(Default)]
struct Wanted {
    /// During the setup, all of them.
    all: bool,
    names: Vec<String>,
}

impl Wanted {
    fn includes(&self, name: &str) -> bool {
        self.all || self.names.iter().any(|n| n == name)
    }
}

// --- The thread of the actions ------------------------------------------------

struct Worker<D: Desk> {
    desk: D,
    mapping: Mapping,
    ports: Vec<Port>,
    /// By port.
    mappers: HashMap<String, Mapper>,
    in_setup: bool,
    learner: Option<Learner>,
    wrong_kind: bool,
    conflict: Option<Conflict>,
    /// The last message, shown during the setup.
    heard: Option<(String, Message)>,
    confirming: bool,
    /// Controllers already announced: once each, when they are not set up.
    announced: HashSet<String>,
    wanted: Arc<Mutex<Wanted>>,
    /// Looks at the ports now: `wanted` changed.
    wake: Sender<()>,
    published: Arc<Mutex<Value>>,
    state_changed: bool,
    levels_changed: bool,
    fixture_level: Option<f32>,
    last_report: Option<Instant>,
}

impl<D: Desk> Worker<D> {
    fn new(
        desk: D,
        mapping: Mapping,
        wanted: Arc<Mutex<Wanted>>,
        wake: Sender<()>,
        published: Arc<Mutex<Value>>,
    ) -> Self {
        let worker = Self {
            desk,
            mapping,
            ports: Vec::new(),
            mappers: HashMap::new(),
            in_setup: false,
            learner: None,
            wrong_kind: false,
            conflict: None,
            heard: None,
            confirming: false,
            announced: HashSet::new(),
            wanted,
            wake,
            published,
            state_changed: false,
            levels_changed: false,
            fixture_level: None,
            last_report: None,
        };
        worker.want();
        *lock_or_recover(&worker.published) = worker.state();
        worker
    }

    fn run(&mut self, inputs: &Receiver<Input>) {
        loop {
            let received = match self.next_wake() {
                Some(at) => inputs.recv_timeout(at.saturating_duration_since(Instant::now())),
                None => inputs.recv().map_err(|_| RecvTimeoutError::Disconnected),
            };
            let input = match received {
                Ok(input) => Some(input),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => return,
            };
            // A panic must not end the thread: the next press still works.
            let step = AssertUnwindSafe(|| self.step(input, Instant::now()));
            if catch_unwind(step).is_err() {
                log::error!("[MIDI] A message failed unexpectedly");
            }
        }
    }

    fn next_wake(&self) -> Option<Instant> {
        let long_press = self.mappers.values().filter_map(Mapper::next_due).min();
        let has_news = self.state_changed || self.levels_changed || self.fixture_level.is_some();
        let report = has_news.then(|| {
            self.last_report
                .map_or_else(Instant::now, |at| at + REPORT_INTERVAL)
        });
        long_press.into_iter().chain(report).min()
    }

    fn step(&mut self, input: Option<Input>, now: Instant) {
        // Before the message: the release must not cancel a press long enough.
        let due: Vec<Order> = self
            .mappers
            .values_mut()
            .filter_map(|m| m.due(now))
            .collect();
        self.perform_all(due);

        match input {
            Some(Input::Message(port, bytes)) => self.receive(&port, &bytes, now),
            Some(Input::Ports(ports)) => self.set_ports(ports, now),
            Some(Input::Setup(open)) => self.set_setup(open),
            Some(Input::Learn(action)) => {
                self.stop_learning();
                self.learner = action.filter(|_| self.in_setup).map(Learner::new);
            }
            Some(Input::Replace) => {
                if let Some(c) = self.conflict.take() {
                    self.bind(&c.device, c.control, c.action);
                }
            }
            Some(Input::Unbind(device, action)) => {
                self.mapping.unbind(&device, action);
                self.mapping_changed();
            }
            Some(Input::Forget(device)) => {
                self.mapping.forget(&device);
                self.mapping_changed();
            }
            Some(Input::Confirming(confirming)) => self.confirming = confirming,
            None => {}
        }
        self.report(now);
    }

    // --- Messages ---

    fn receive(&mut self, port: &str, bytes: &[u8], now: Instant) {
        let Some(message) = decode(bytes) else { return };
        let Some(device) = self.ports.iter().find(|p| p.id == port) else {
            return; // Closed since.
        };
        let device = device.name.clone();
        // The setup never stays in the way of a live.
        if self.in_setup && self.desk.is_live() {
            self.set_setup(false);
        }
        self.state_changed = true;
        if self.in_setup {
            self.heard = Some((device.clone(), message));
            self.learn(&device, message);
            return; // Nothing acts: the controls can be tried out.
        }
        let Some(mapper) = self.mappers.get_mut(port) else {
            return;
        };
        let desk = &self.desk;
        let order = mapper.receive(message, self.mapping.bindings(&device), now, |action| {
            // The fixture fader would fight with the cues.
            let works_now = desk.is_live() != (action == Action::FixtureLevel);
            works_now.then(|| desk.level(action)).flatten()
        });
        self.perform_all(order);
    }

    fn perform_all(&mut self, orders: impl IntoIterator<Item = Order>) {
        for order in orders {
            match order {
                Order::Press(action) => {
                    log::info!("[MIDI] {:?}", action);
                    self.press(action);
                }
                Order::Release(_) => self.blackout(Some(false)),
                Order::Move(Action::FixtureLevel, to) => self.fixture_level = Some(to),
                Order::Move(action, to) => {
                    self.desk.set_level(action, to);
                    self.levels_changed = true;
                }
            }
        }
    }

    fn press(&self, action: Action) {
        match action {
            // Like the keyboard: an answer is expected first.
            Action::Go if self.confirming => log::info!("[MIDI] GO ignored: a dialog is open"),
            Action::Go | Action::Pause | Action::SkipWait => {
                if self.desk.is_live() {
                    self.desk.press(action);
                }
            }
            // Always confirmed: the dialog is in the UI.
            Action::Back => {
                if self.desk.is_live() {
                    self.request(json!({ "type": "back" }));
                }
            }
            Action::Blackout => self.blackout(None),
            Action::BlackoutHold => self.blackout(Some(true)),
            Action::EmergencyStop => {
                self.desk.press(action);
                self.request(json!({ "type": "emergency-stop" }));
            }
            Action::LightMaster
            | Action::SoundMaster
            | Action::SoundVolume
            | Action::FixtureLevel => {}
        }
    }

    fn blackout(&self, active: Option<bool>) {
        let active = self.desk.blackout(active);
        self.request(json!({ "type": "blackout", "active": active }));
    }

    fn request(&self, request: Value) {
        self.desk.emit(REQUEST_EVENT, request);
    }

    // --- Setup ---

    fn set_setup(&mut self, open: bool) {
        self.in_setup = open && !self.desk.is_live();
        self.stop_learning();
        self.heard = None;
        let released: Vec<Order> = self
            .mappers
            .values_mut()
            .filter_map(Mapper::let_go)
            .collect();
        self.perform_all(released);
        self.want();
    }

    fn stop_learning(&mut self) {
        self.learner = None;
        self.wrong_kind = false;
        self.conflict = None;
        self.state_changed = true;
    }

    fn learn(&mut self, device: &str, message: Message) {
        let Some(learner) = &mut self.learner else {
            return;
        };
        let action = learner.action;
        match learner.hear(device, message) {
            Heard::NotYet => {}
            Heard::WrongKind => self.wrong_kind = true,
            Heard::Found(control) => {
                self.stop_learning();
                match self.mapping.action_of(device, control) {
                    Some(used_by) if used_by != action => {
                        self.conflict = Some(Conflict {
                            device: device.to_string(),
                            control,
                            action,
                            used_by,
                        });
                    }
                    _ => self.bind(device, control, action),
                }
            }
        }
    }

    fn bind(&mut self, device: &str, control: Control, action: Action) {
        self.mapping.bind(device, control, action);
        self.mapping_changed();
    }

    fn mapping_changed(&mut self) {
        self.want();
        self.state_changed = true;
        if let Err(e) = self.desk.save(&self.mapping) {
            log::error!("[MIDI] Controllers not saved: {}", e);
            let title = "The settings of the controller could not be saved";
            self.notify("error", "midi-save", title, Some(&e));
        }
    }

    fn want(&self) {
        let names = self.mapping.devices.iter().map(|d| d.name.clone());
        *lock_or_recover(&self.wanted) = Wanted {
            all: self.in_setup,
            names: names.collect(),
        };
        let _ = self.wake.send(());
    }

    // --- Ports ---

    fn set_ports(&mut self, ports: Vec<Port>, now: Instant) {
        let before = std::mem::replace(&mut self.ports, ports);
        let open: HashSet<&String> = self
            .ports
            .iter()
            .filter(|p| p.status == PortStatus::Connected)
            .map(|p| &p.id)
            .collect();
        let mut released = Vec::new();
        self.mappers.retain(|id, mapper| {
            let is_open = open.contains(id);
            if !is_open {
                released.extend(mapper.let_go());
            }
            is_open
        });
        for id in open {
            self.mappers
                .entry(id.clone())
                .or_insert_with(|| Mapper::new(now));
        }
        self.perform_all(released);
        self.announce(&before);
        self.state_changed = true;
    }

    /// Says what changed for the controllers, in plain words.
    fn announce(&mut self, before: &[Port]) {
        let mut names: Vec<String> = before
            .iter()
            .chain(&self.ports)
            .map(|p| p.name.clone())
            .collect();
        names.sort_unstable();
        names.dedup();

        for name in names {
            let is = status_of(&self.ports, &name);
            if status_of(before, &name) == is {
                continue;
            }
            let (severity, title, detail) = match is {
                _ if !self.mapping.knows(&name) => {
                    if is.is_none() || self.in_setup || !self.announced.insert(name.clone()) {
                        continue;
                    }
                    (
                        "info",
                        format!("MIDI controller found: {name}"),
                        Some("Choose what its buttons and faders do with “Set up controller”."),
                    )
                }
                Some(PortStatus::Available) => continue,
                Some(PortStatus::Connected) => ("success", format!("{name} is ready"), None),
                Some(PortStatus::Busy) => (
                    "warning",
                    format!("{name} cannot be used"),
                    Some(
                        "Another application probably uses it: close it. StageCraft keeps trying.",
                    ),
                ),
                None => (
                    "warning",
                    format!("{name} is unplugged"),
                    Some("Nothing else changes. Use the keyboard (Space for GO) until it is back."),
                ),
            };
            self.notify(severity, &format!("midi:{name}"), &title, detail);
        }
    }

    fn notify(&self, severity: &str, key: &str, title: &str, detail: Option<&str>) {
        log::info!("[MIDI] {}", title);
        self.desk.emit(
            NOTIFICATION_EVENT,
            json!({
                "severity": severity,
                "source": "midi",
                "key": key,
                "title": title,
                "detail": detail,
            }),
        );
    }

    // --- Report to the UI ---

    fn report(&mut self, now: Instant) {
        if self
            .last_report
            .is_some_and(|at| now.saturating_duration_since(at) < REPORT_INTERVAL)
        {
            return; // `next_wake` comes back to it.
        }
        let mut sent = false;
        if std::mem::take(&mut self.levels_changed) {
            self.desk.report_levels();
            sent = true;
        }
        if let Some(level) = self.fixture_level.take() {
            self.request(json!({ "type": "fixture-level", "level": level }));
            sent = true;
        }
        if std::mem::take(&mut self.state_changed) {
            let state = self.state();
            let is_new = {
                let mut published = lock_or_recover(&self.published);
                let is_new = *published != state;
                published.clone_from(&state);
                is_new
            };
            if is_new {
                self.desk.emit(STATE_EVENT, state);
                sent = true;
            }
        }
        if sent {
            self.last_report = Some(now);
        }
    }

    /// `midiStateSchema` in `midi-store.ts`.
    fn state(&self) -> Value {
        let mut names: Vec<&str> = self.ports.iter().map(|p| p.name.as_str()).collect();
        names.extend(self.mapping.devices.iter().map(|d| d.name.as_str()));
        names.sort_unstable();
        names.dedup();
        let devices: Vec<Value> = names
            .into_iter()
            .map(|name| {
                json!({
                    "name": name,
                    // `null`: not plugged in.
                    "status": status_of(&self.ports, name),
                    "bindings": self.mapping.bindings(name),
                })
            })
            .collect();

        let mut waiting: Vec<(Action, f32)> =
            self.mappers.values().flat_map(Mapper::waiting).collect();
        waiting.sort_by_key(|(action, _)| format!("{action:?}"));
        let waiting: Vec<Value> = waiting
            .into_iter()
            .map(|(action, at)| json!({ "action": action, "position": levels::percent(at) }))
            .collect();

        json!({
            "devices": devices,
            "inSetup": self.in_setup,
            "learning": self.learner.as_ref().map(|l| json!({
                "action": l.action,
                "wrongKind": self.wrong_kind,
            })),
            "conflict": self.conflict.as_ref().map(|c| json!({
                "device": c.device,
                "control": c.control,
                "action": c.action,
                "usedBy": c.used_by,
            })),
            "heard": self.heard.as_ref().map(|(device, m)| json!({
                "device": device,
                "control": m.control,
                "value": m.value,
            })),
            "waiting": waiting,
        })
    }
}

// --- The thread of the ports --------------------------------------------------

struct Ports {
    inputs: Sender<Input>,
    wanted: Arc<Mutex<Wanted>>,
    open: HashMap<String, MidiInputConnection<()>>,
    last: Vec<Port>,
    /// Errors already in the log.
    failed: HashSet<String>,
}

impl Ports {
    fn run(&mut self, wake: &Receiver<()>) {
        loop {
            let check = AssertUnwindSafe(|| self.check());
            if catch_unwind(check).is_err() {
                log::error!("[MIDI] The controllers could not be listed");
            }
            match wake.recv_timeout(PORT_CHECK_INTERVAL) {
                Ok(()) | Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
    }

    fn is_wanted(&self, name: &str) -> bool {
        lock_or_recover(&self.wanted).includes(name)
    }

    fn check(&mut self) {
        let Ok(input) = MidiInput::new(CLIENT_NAME) else {
            return; // No MIDI on this system.
        };
        let mut found: Vec<(String, String, MidiInputPort)> = Vec::new();
        for port in input.ports() {
            let Ok(name) = input.port_name(&port) else {
                continue; // Unplugged just now.
            };
            // A port of Linux itself, always there.
            if !name.starts_with("Midi Through") {
                found.push((port.id(), device_name(&name), port));
            }
        }

        let kept = |id: &String| {
            found
                .iter()
                .any(|(found_id, name, _)| found_id == id && self.is_wanted(name))
        };
        let closing: Vec<String> = self.open.keys().filter(|id| !kept(id)).cloned().collect();
        for id in closing {
            if let Some(connection) = self.open.remove(&id) {
                close(connection);
            }
        }

        let mut ports = Vec::new();
        for (id, name, port) in found {
            let status = if self.open.contains_key(&id) {
                PortStatus::Connected
            } else if self.is_wanted(&name) {
                self.connect(&id, &name, &port)
            } else {
                PortStatus::Available
            };
            ports.push(Port { id, name, status });
        }
        if self.last != ports {
            self.last.clone_from(&ports);
            let _ = self.inputs.send(Input::Ports(ports));
        }
    }

    fn connect(&mut self, id: &str, name: &str, port: &MidiInputPort) -> PortStatus {
        let inputs = self.inputs.clone();
        let port_id = id.to_string();
        // Called by the driver: only passes the message on.
        let on_message = move |_: u64, bytes: &[u8], (): &mut ()| {
            let _ = inputs.send(Input::Message(port_id.clone(), bytes.to_vec()));
        };
        let opened = MidiInput::new(CLIENT_NAME)
            .map_err(|e| e.to_string())
            .and_then(|mut input| {
                input.ignore(Ignore::All);
                input
                    .connect(port, "stagecraft-in", on_message, ())
                    .map_err(|e| e.to_string())
            });
        match opened {
            Ok(connection) => {
                self.failed.remove(id);
                self.open.insert(id.to_string(), connection);
                PortStatus::Connected
            }
            Err(e) => {
                if self.failed.insert(id.to_string()) {
                    log::warn!("[MIDI] {} not opened: {}", name, e);
                }
                PortStatus::Busy
            }
        }
    }
}

/// Some drivers hang on a controller that was unplugged: never wait for them.
fn close(connection: MidiInputConnection<()>) {
    let spawned = std::thread::Builder::new()
        .name("midi-close".into())
        .spawn(move || drop(connection));
    if let Err(e) = spawned {
        log::warn!("[MIDI] Port not closed: {}", e);
    }
}

// --- Commands -----------------------------------------------------------------
// Not `async`: they only leave a message, and their order matters.

pub struct Midi {
    inputs: Mutex<Sender<Input>>,
    published: Arc<Mutex<Value>>,
}

impl Midi {
    pub fn start(app: AppHandle) -> Result<Self, io::Error> {
        let (inputs, received) = channel();
        let (wake, woken) = channel();
        let wanted = Arc::new(Mutex::new(Wanted::default()));
        let published = Arc::new(Mutex::new(Value::Null));

        let mapping = load_mapping(&app);
        let (w, p) = (Arc::clone(&wanted), Arc::clone(&published));
        let mut worker = Worker::new(TauriDesk(app), mapping, w, wake, p);
        let thread = |name: &str| std::thread::Builder::new().name(name.into());
        thread("midi").spawn(move || worker.run(&received))?;

        let mut ports = Ports {
            inputs: inputs.clone(),
            wanted,
            open: HashMap::new(),
            last: Vec::new(),
            failed: HashSet::new(),
        };
        thread("midi-ports").spawn(move || ports.run(&woken))?;
        Ok(Self {
            inputs: Mutex::new(inputs),
            published,
        })
    }

    fn send(&self, input: Input) {
        // Fails only if the thread is gone, which ends with the app.
        let _ = lock_or_recover(&self.inputs).send(input);
    }
}

#[tauri::command]
pub fn get_midi_state(midi: State<'_, Midi>) -> Value {
    lock_or_recover(&midi.published).clone()
}

/// While the setup is open, every controller is listened to and none acts.
#[tauri::command]
pub fn midi_setup(open: bool, midi: State<'_, Midi>) {
    midi.send(Input::Setup(open));
}

/// The next button or fader touched gets this action. `None`: gives up.
#[tauri::command]
pub fn midi_learn(action: Option<Action>, midi: State<'_, Midi>) {
    midi.send(Input::Learn(action));
}

/// The control found has another action: it loses it.
#[tauri::command]
pub fn midi_replace(midi: State<'_, Midi>) {
    midi.send(Input::Replace);
}

#[tauri::command]
pub fn midi_unbind(device: String, action: Action, midi: State<'_, Midi>) {
    midi.send(Input::Unbind(device, action));
}

#[tauri::command]
pub fn midi_forget(device: String, midi: State<'_, Midi>) {
    midi.send(Input::Forget(device));
}

#[tauri::command]
pub fn midi_set_confirming(confirming: bool, midi: State<'_, Midi>) {
    midi.send(Input::Confirming(confirming));
}

/// Development only, without a controller: `connected` plugs a pretend one in
/// or out, `bytes` is a message it sends. See `docs/MIDI.md`.
#[cfg(debug_assertions)]
#[tauri::command]
pub fn midi_simulate(name: String, connected: bool, bytes: Vec<u8>, midi: State<'_, Midi>) {
    if !bytes.is_empty() {
        midi.send(Input::Message(name, bytes));
        return;
    }
    let port = Port {
        id: name.clone(),
        name,
        status: PortStatus::Connected,
    };
    midi.send(Input::Ports(if connected { vec![port] } else { vec![] }));
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::midi_map::{Binding, LONG_PRESS, SETTLE};

    #[derive(Default)]
    struct Log {
        live: bool,
        blackout: bool,
        light: f32,
        calls: Vec<String>,
        events: Vec<(String, Value)>,
        saved: Option<Mapping>,
    }

    struct FakeDesk(Arc<Mutex<Log>>);

    impl Desk for FakeDesk {
        fn is_live(&self) -> bool {
            self.0.lock().unwrap().live
        }
        fn press(&self, action: Action) {
            self.0.lock().unwrap().calls.push(format!("{action:?}"));
        }
        fn blackout(&self, active: Option<bool>) -> bool {
            let mut log = self.0.lock().unwrap();
            log.blackout = active.unwrap_or(!log.blackout);
            log.blackout
        }
        fn level(&self, _: Action) -> Option<f32> {
            Some(self.0.lock().unwrap().light)
        }
        fn set_level(&self, _: Action, level: f32) {
            self.0.lock().unwrap().light = level;
        }
        fn report_levels(&self) {
            self.0.lock().unwrap().calls.push("levels".into());
        }
        fn emit(&self, event: &str, payload: Value) {
            let mut log = self.0.lock().unwrap();
            log.events.push((event.into(), payload));
        }
        fn save(&self, mapping: &Mapping) -> Result<(), String> {
            self.0.lock().unwrap().saved = Some(mapping.clone());
            Ok(())
        }
    }

    struct Rig {
        worker: Worker<FakeDesk>,
        log: Arc<Mutex<Log>>,
        now: Instant,
    }

    const GO: u8 = 41;
    const STOP: u8 = 42;
    const DARK: u8 = 43;
    const LIGHT: u8 = 0;

    impl Rig {
        fn new() -> Self {
            let log = Arc::new(Mutex::new(Log::default()));
            let worker = Worker::new(
                FakeDesk(Arc::clone(&log)),
                Mapping::default(),
                Arc::default(),
                channel().0,
                Arc::default(),
            );
            let now = Instant::now();
            Self { worker, log, now }
        }

        /// A live with a controller already set up.
        fn live() -> Self {
            let mut rig = Self::new();
            for (number, action) in [
                (GO, "go"),
                (STOP, "emergency-stop"),
                (DARK, "blackout-hold"),
                (LIGHT, "light-master"),
            ] {
                let binding: Binding = serde_json::from_value(json!({
                    "on": { "type": "cc", "channel": 1, "number": number }, "action": action,
                }))
                .unwrap();
                rig.worker.mapping.bind("desk", binding.on, binding.action);
            }
            rig.log.lock().unwrap().live = true;
            rig.log.lock().unwrap().light = 1.0;
            rig.plug(&["desk"]);
            rig
        }

        fn step(&mut self, input: Option<Input>) {
            self.worker.step(input, self.now);
        }

        fn plug(&mut self, names: &[&str]) {
            let port = |name: &&str| Port {
                id: format!("id {name}"),
                name: name.to_string(),
                status: PortStatus::Connected,
            };
            self.step(Some(Input::Ports(names.iter().map(port).collect())));
            self.now += SETTLE;
        }

        fn send(&mut self, number: u8, value: u8) {
            self.now += REPORT_INTERVAL;
            let bytes = vec![0xB0, number, value];
            self.step(Some(Input::Message("id desk".into(), bytes)));
        }

        fn press(&mut self, number: u8) {
            self.send(number, 127);
            self.send(number, 0);
        }

        /// Since the last time.
        fn calls(&self) -> Vec<String> {
            std::mem::take(&mut self.log.lock().unwrap().calls)
        }

        fn notified(&self, text: &str) -> bool {
            self.log.lock().unwrap().events.iter().any(|(event, p)| {
                event == NOTIFICATION_EVENT && p["title"].as_str().unwrap().contains(text)
            })
        }
    }

    #[test]
    fn a_show_goes_on_around_an_unplugged_controller() {
        let mut rig = Rig::live();
        rig.press(GO);
        assert_eq!(rig.calls(), ["Go"]);
        rig.plug(&[]);
        assert!(rig.notified("is unplugged"));
        assert_eq!(rig.worker.state()["devices"][0]["status"], Value::Null);
        rig.press(GO);
        assert!(rig.calls().is_empty());
        rig.plug(&["desk"]);
        rig.press(GO);
        assert_eq!(rig.calls(), ["Go"]);
    }

    #[test]
    fn go_waits_for_a_confirmation_and_for_the_live() {
        let mut rig = Rig::live();
        rig.step(Some(Input::Confirming(true)));
        rig.press(GO);
        assert!(rig.calls().is_empty());
        rig.step(Some(Input::Confirming(false)));
        rig.press(GO);
        assert_eq!(rig.calls(), ["Go"]);
        rig.log.lock().unwrap().live = false;
        rig.press(GO);
        assert!(rig.calls().is_empty());
    }

    #[test]
    fn the_emergency_stop_needs_no_live_and_no_second_message() {
        let mut rig = Rig::live();
        rig.log.lock().unwrap().live = false;
        rig.send(STOP, 127);
        assert!(rig.calls().is_empty());
        assert!(rig.worker.next_wake().unwrap() <= rig.now + LONG_PRESS);
        rig.now += LONG_PRESS;
        rig.step(None);
        assert_eq!(rig.calls(), ["EmergencyStop"]);
    }

    #[test]
    fn unplugging_ends_a_held_blackout() {
        let mut rig = Rig::live();
        rig.send(DARK, 127);
        assert!(rig.log.lock().unwrap().blackout);
        rig.plug(&[]);
        assert!(!rig.log.lock().unwrap().blackout);
    }

    #[test]
    fn a_flood_of_fader_values_ends_on_the_last_one() {
        let mut rig = Rig::live();
        for value in (0..=127).rev() {
            let bytes = vec![0xB0, LIGHT, value];
            rig.step(Some(Input::Message("id desk".into(), bytes)));
        }
        assert_eq!(rig.log.lock().unwrap().light, 0.0);
        // All in the same instant: the screen is told once, then at the end.
        assert_eq!(rig.calls(), ["levels"]);
        assert!(rig.worker.next_wake().is_some());
        rig.now += REPORT_INTERVAL;
        rig.step(None);
        assert_eq!(rig.calls(), ["levels"]);
        assert!(rig.worker.next_wake().is_none());
    }

    #[test]
    fn a_fader_waiting_is_shown() {
        let mut rig = Rig::live();
        rig.send(LIGHT, 64);
        let waiting = json!([{ "action": "light-master", "position": 50 }]);
        assert_eq!(rig.worker.state()["waiting"], waiting);
        assert_eq!(rig.log.lock().unwrap().light, 1.0);
        rig.send(LIGHT, 127);
        assert_eq!(rig.worker.state()["waiting"], json!([]));
    }

    #[test]
    fn learning_acts_on_nothing_and_asks_before_replacing() {
        let mut rig = Rig::new();
        rig.step(Some(Input::Setup(true)));
        assert!(lock_or_recover(&rig.worker.wanted).includes("anything"));
        rig.plug(&["desk"]);
        rig.step(Some(Input::Learn(Some(Action::Go))));
        rig.press(GO);
        assert_eq!(rig.worker.state()["learning"], Value::Null);
        let saved = rig.log.lock().unwrap().saved.clone().unwrap();
        assert!(saved.knows("desk"));

        rig.step(Some(Input::Learn(Some(Action::Pause))));
        rig.press(GO);
        assert_eq!(rig.worker.state()["conflict"]["usedBy"], "go");
        rig.step(Some(Input::Replace));
        let bindings = rig.worker.state()["devices"][0]["bindings"].clone();
        assert_eq!(bindings.as_array().unwrap().len(), 1);
        assert_eq!(bindings[0]["action"], "pause");
        assert!(rig.calls().is_empty());

        // A live starts with the setup still open: it does not stay in the way.
        rig.step(Some(Input::Learn(Some(Action::Back))));
        rig.log.lock().unwrap().live = true;
        rig.press(GO);
        assert_eq!(rig.calls(), ["Pause"]);
        assert_eq!(rig.worker.state()["inSetup"], false);
        rig.step(Some(Input::Setup(true)));
        assert_eq!(rig.worker.state()["inSetup"], false);
    }

    #[test]
    fn only_controllers_set_up_are_opened() {
        let rig = Rig::live();
        rig.worker.want();
        let wanted = lock_or_recover(&rig.worker.wanted);
        assert!(wanted.includes("desk") && !wanted.includes("piano"));
    }
}
