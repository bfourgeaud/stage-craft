//! What the messages of a MIDI controller mean: which action a button or a
//! fader is for, when a press counts, and when a fader takes over.
//!
//! No input or output and no clock here, so that everything can be tested.
//! `midi.rs` brings the messages and performs the actions.
#![deny(clippy::unwrap_used, clippy::expect_used)]

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::time::{Duration, Instant};

/// How long the emergency stop is held down: a touch by mistake would end the
/// show.
pub const LONG_PRESS: Duration = Duration::from_secs(1);

/// Some controllers send the state of all their buttons when they are opened.
pub const SETTLE: Duration = Duration::from_millis(200);

/// From here, a control change is a button held down.
const PRESSED: u8 = 64;

/// How near a fader comes to take over: between two steps of the fader.
const REACH: f32 = 0.02;

/// The levels are kept in percent: what a fader set reads back this near.
const SAME: f32 = 0.006;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    Note,
    Cc,
    /// Has no release.
    Program,
    /// One per channel: the faders of the mixing desks.
    PitchBend,
}

/// A button or a fader of a controller.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Control {
    #[serde(rename = "type")]
    pub kind: Kind,
    /// From 1 to 16.
    pub channel: u8,
    pub number: u8,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Message {
    pub control: Control,
    /// From 0 to 127.
    pub value: u8,
}

impl Message {
    fn is_pressed(self) -> bool {
        match self.control.kind {
            // However softly a pad is hit.
            Kind::Note => self.value > 0,
            _ => self.value >= PRESSED,
        }
    }

    fn level(self) -> f32 {
        f32::from(self.value) / 127.0
    }
}

/// `None`: nothing a button or a fader sends (clock, system messages…).
pub fn decode(bytes: &[u8]) -> Option<Message> {
    let (&status, data) = bytes.split_first()?;
    let data = |i: usize| data.get(i).copied().filter(|&b| b < 128);
    let (kind, number, value) = match status & 0xF0 {
        0x80 => (Kind::Note, data(0)?, 0),
        0x90 => (Kind::Note, data(0)?, data(1)?),
        0xB0 => (Kind::Cc, data(0)?, data(1)?),
        0xC0 => (Kind::Program, data(0)?, 127),
        // The fine part comes first; 128 steps are enough here.
        0xE0 => (Kind::PitchBend, 0, data(1)?),
        _ => return None,
    };
    let channel = (status & 0x0F) + 1;
    Some(Message {
        control: Control {
            kind,
            channel,
            number,
        },
        value,
    })
}

/// `MIDI_ACTIONS` in `midi-store.ts`.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[serde(rename_all = "kebab-case")]
pub enum Action {
    Go,
    Pause,
    SkipWait,
    Back,
    Blackout,
    /// Only while the button is down.
    BlackoutHold,
    EmergencyStop,
    LightMaster,
    SoundMaster,
    /// Of the last sound started.
    SoundVolume,
    /// The fixture selected in the Fixtures view.
    FixtureLevel,
}

impl Action {
    pub fn is_fader(self) -> bool {
        matches!(
            self,
            Self::LightMaster | Self::SoundMaster | Self::SoundVolume | Self::FixtureLevel
        )
    }

    /// Useless on a control that does not say when it is released.
    fn needs_release(self) -> bool {
        matches!(self, Self::BlackoutHold | Self::EmergencyStop)
    }

    /// A jump of the light or of the sound would be noticed by the audience.
    /// The fixture fader only works while the show is being prepared.
    fn needs_pickup(self) -> bool {
        self != Self::FixtureLevel
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Binding {
    pub on: Control,
    pub action: Action,
}

// --- Saved mapping ----------------------------------------------------------

const VERSION: u32 = 1;

/// What each controller of this computer does (`midi.json`).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Mapping {
    version: u32,
    pub devices: Vec<DeviceMapping>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct DeviceMapping {
    pub name: String,
    pub bindings: Vec<Binding>,
}

impl Default for Mapping {
    fn default() -> Self {
        Self {
            version: VERSION,
            devices: Vec::new(),
        }
    }
}

impl Mapping {
    pub fn parse(content: &[u8]) -> Result<Self, String> {
        let mapping: Self = serde_json::from_slice(content).map_err(|e| e.to_string())?;
        if mapping.version != VERSION {
            return Err(format!("unknown version {}", mapping.version));
        }
        Ok(mapping)
    }

    pub fn bindings(&self, device: &str) -> &[Binding] {
        self.devices
            .iter()
            .find(|d| d.name == device)
            .map_or(&[], |d| &d.bindings)
    }

    /// Set up at least in part: StageCraft listens to it.
    pub fn knows(&self, device: &str) -> bool {
        !self.bindings(device).is_empty()
    }

    pub fn action_of(&self, device: &str, control: Control) -> Option<Action> {
        self.bindings(device)
            .iter()
            .find(|b| b.on == control)
            .map(|b| b.action)
    }

    /// One control per action and one action per control, on each controller.
    pub fn bind(&mut self, device: &str, on: Control, action: Action) {
        self.unbind(device, action);
        let binding = Binding { on, action };
        match self.devices.iter_mut().find(|d| d.name == device) {
            Some(d) => {
                d.bindings.retain(|b| b.on != on);
                d.bindings.push(binding);
            }
            None => self.devices.push(DeviceMapping {
                name: device.into(),
                bindings: vec![binding],
            }),
        }
    }

    pub fn unbind(&mut self, device: &str, action: Action) {
        for d in self.devices.iter_mut().filter(|d| d.name == device) {
            d.bindings.retain(|b| b.action != action);
        }
        self.devices.retain(|d| !d.bindings.is_empty());
    }

    pub fn forget(&mut self, device: &str) {
        self.devices.retain(|d| d.name != device);
    }
}

/// The name of a controller without what the system adds to tell the USB ports
/// apart: the same one is recognised on another port.
pub fn device_name(port: &str) -> String {
    let is_number = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let mut name = port.trim();
    // Windows: "2- nanoKONTROL2".
    if let Some((number, rest)) = name.split_once("- ") {
        if is_number(number) && !rest.trim().is_empty() {
            name = rest.trim();
        }
    }
    // Linux: "nanoKONTROL2:nanoKONTROL2 MIDI 1 20:0".
    if let Some((rest, address)) = name.rsplit_once(' ') {
        if address
            .split_once(':')
            .is_some_and(|(client, port)| is_number(client) && is_number(port))
        {
            name = rest.trim();
        }
    }
    name.to_string()
}

// --- One controller being played --------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Order {
    Press(Action),
    Release(Action),
    /// From 0 to 1.
    Move(Action, f32),
}

enum Held {
    Down(Option<Action>),
    /// The emergency stop, until this time.
    Until(Instant),
}

#[derive(Default)]
struct Fader {
    position: Option<f32>,
    /// What it set last; the screen may have changed it since.
    set: Option<f32>,
    /// Moved, but it has not reached the current level yet.
    waiting: Option<Action>,
}

/// The state of the buttons and faders of one open controller.
pub struct Mapper {
    opened: Instant,
    held: HashMap<Control, Held>,
    faders: HashMap<Control, Fader>,
}

impl Mapper {
    pub fn new(now: Instant) -> Self {
        Self {
            opened: now,
            held: HashMap::new(),
            faders: HashMap::new(),
        }
    }

    /// `level`: what a fader would change now, `None` if it has nothing to act
    /// on.
    pub fn receive(
        &mut self,
        message: Message,
        bindings: &[Binding],
        now: Instant,
        level: impl Fn(Action) -> Option<f32>,
    ) -> Option<Order> {
        let action = bindings
            .iter()
            .find(|b| b.on == message.control)
            .map(|b| b.action);
        let settled = now.saturating_duration_since(self.opened) >= SETTLE;
        match action {
            Some(action) if action.is_fader() => {
                let fader = self.faders.entry(message.control).or_default();
                if settled {
                    fader.move_to(action, message.level(), level(action))
                } else {
                    fader.position = Some(message.level());
                    None
                }
            }
            _ => self.button(message, action.filter(|_| settled), now),
        }
    }

    /// Only the press counts, once, until the button is released.
    fn button(&mut self, message: Message, action: Option<Action>, now: Instant) -> Option<Order> {
        if message.control.kind == Kind::Program {
            return action.filter(|a| !a.needs_release()).map(Order::Press);
        }
        if !message.is_pressed() {
            return match self.held.remove(&message.control)? {
                Held::Down(Some(Action::BlackoutHold)) => {
                    Some(Order::Release(Action::BlackoutHold))
                }
                _ => None,
            };
        }
        if self.held.contains_key(&message.control) {
            return None;
        }
        let is_long = action == Some(Action::EmergencyStop);
        let held = if is_long {
            Held::Until(now + LONG_PRESS)
        } else {
            Held::Down(action)
        };
        self.held.insert(message.control, held);
        action.filter(|_| !is_long).map(Order::Press)
    }

    /// A long press that is over.
    pub fn due(&mut self, now: Instant) -> Option<Order> {
        let held = self
            .held
            .values_mut()
            .find(|h| matches!(h, Held::Until(at) if *at <= now))?;
        *held = Held::Down(None);
        Some(Order::Press(Action::EmergencyStop))
    }

    pub fn next_due(&self) -> Option<Instant> {
        self.held
            .values()
            .filter_map(|h| match h {
                Held::Until(at) => Some(*at),
                Held::Down(_) => None,
            })
            .min()
    }

    /// Unplugged, or being set up: no button acts as held down any more.
    pub fn let_go(&mut self) -> Option<Order> {
        let held_dark = self
            .held
            .drain()
            .any(|(_, h)| matches!(h, Held::Down(Some(Action::BlackoutHold))));
        held_dark.then_some(Order::Release(Action::BlackoutHold))
    }

    /// The faders moved that have no effect yet, with their position.
    pub fn waiting(&self) -> impl Iterator<Item = (Action, f32)> + '_ {
        self.faders
            .values()
            .filter_map(|f| Some((f.waiting?, f.position?)))
    }
}

impl Fader {
    fn move_to(&mut self, action: Action, to: f32, level: Option<f32>) -> Option<Order> {
        let from = self.position.replace(to);
        let Some(level) = level else {
            self.set = None;
            self.waiting = None;
            return None;
        };
        let in_hand = self.set.is_some_and(|set| (set - level).abs() <= SAME);
        let reached = (to - level).abs() <= REACH
            || from.is_some_and(|from| (from - level) * (to - level) <= 0.0);
        if !action.needs_pickup() || in_hand || reached {
            self.set = Some(to);
            self.waiting = None;
            Some(Order::Move(action, to))
        } else {
            self.set = None;
            self.waiting = Some(action);
            None
        }
    }
}

// --- Learning ---------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Heard {
    NotYet,
    /// A fader where a button is expected, or the other way round.
    WrongKind,
    Found(Control),
}

/// Finds the control the user touches for an action.
pub struct Learner {
    pub action: Action,
    /// The values each control sent, by controller.
    seen: HashMap<(String, Control), Vec<u8>>,
}

impl Learner {
    pub fn new(action: Action) -> Self {
        Self {
            action,
            seen: HashMap::new(),
        }
    }

    pub fn hear(&mut self, device: &str, message: Message) -> Heard {
        let control = message.control;
        if matches!(control.kind, Kind::Note | Kind::Program) {
            let without_release = control.kind == Kind::Program && self.action.needs_release();
            return match message.is_pressed() {
                false => Heard::NotYet,
                true if self.action.is_fader() || without_release => Heard::WrongKind,
                true => Heard::Found(control),
            };
        }
        // The fine part of a precise fader: the other control is the one.
        if control.kind == Kind::Cc && (32..64).contains(&control.number) {
            let coarse = Control {
                number: control.number - 32,
                ..control
            };
            if self.seen.contains_key(&(device.to_string(), coarse)) {
                return Heard::NotYet;
            }
        }
        let values = self.seen.entry((device.to_string(), control)).or_default();
        if !values.contains(&message.value) {
            values.push(message.value);
        }
        // A button only has two values; a fader goes through many.
        let is_fader = values.len() > 2;
        let is_button = !is_fader && !message.is_pressed() && values.iter().any(|&v| v >= PRESSED);
        if !is_fader && !is_button {
            Heard::NotYet
        } else if is_fader == self.action.is_fader() {
            Heard::Found(control)
        } else {
            Heard::WrongKind
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    const GO: Control = cc(41);
    const FADER: Control = cc(0);

    const fn cc(number: u8) -> Control {
        Control {
            kind: Kind::Cc,
            channel: 1,
            number,
        }
    }

    const fn note(number: u8) -> Control {
        Control {
            kind: Kind::Note,
            channel: 1,
            number,
        }
    }

    /// One controller, opened long enough ago, and its clock.
    struct Desk {
        mapper: Mapper,
        bindings: Vec<Binding>,
        now: Instant,
        level: Option<f32>,
    }

    impl Desk {
        fn new(bindings: &[(Control, Action)]) -> Self {
            let opened = Instant::now();
            Self {
                mapper: Mapper::new(opened),
                bindings: bindings
                    .iter()
                    .map(|&(on, action)| Binding { on, action })
                    .collect(),
                now: opened + SETTLE,
                level: Some(1.0),
            }
        }

        fn send(&mut self, control: Control, value: u8) -> Option<Order> {
            let level = self.level;
            let message = Message { control, value };
            let order = self
                .mapper
                .receive(message, &self.bindings, self.now, |_| level);
            if let Some(Order::Move(_, to)) = order {
                self.level = Some((to * 100.0).round() / 100.0);
            }
            order
        }

        fn after(&mut self, ms: u64) -> Option<Order> {
            self.now += Duration::from_millis(ms);
            self.mapper.due(self.now)
        }
    }

    #[test]
    fn reads_the_messages_of_buttons_and_faders() {
        let message = |control, value| Some(Message { control, value });
        assert_eq!(decode(&[0x90, 60, 1]), message(note(60), 1));
        assert_eq!(decode(&[0x80, 60, 64]), message(note(60), 0));
        let last_channel = Control {
            channel: 16,
            ..cc(7)
        };
        assert_eq!(decode(&[0xBF, 7, 127]), message(last_channel, 127));
        let kind = |bytes: &[u8]| decode(bytes).map(|m| (m.control.kind, m.control.number));
        assert_eq!(kind(&[0xC0, 5]), Some((Kind::Program, 5)));
        assert_eq!(decode(&[0xE2, 0, 127]).unwrap().control.channel, 3);
        // Clock, active sensing, system exclusive, cut or wrong messages.
        for bytes in [
            &[][..],
            &[0xF8],
            &[0xFE],
            &[0xF0, 1, 2, 0xF7],
            &[0x90, 60],
            &[0xB0, 200, 1],
            &[60, 60, 60],
        ] {
            assert_eq!(decode(bytes), None, "{bytes:?}");
        }
    }

    #[test]
    fn a_press_counts_once() {
        let mut desk = Desk::new(&[(GO, Action::Go), (note(1), Action::Pause)]);
        assert_eq!(desk.send(GO, 127), Some(Order::Press(Action::Go)));
        // A value that shakes while the button is down.
        for value in [90, 127, 64] {
            assert_eq!(desk.send(GO, value), None);
        }
        assert_eq!(desk.send(GO, 0), None);
        assert_eq!(desk.send(GO, 127), Some(Order::Press(Action::Go)));

        // A soft hit on a pad, released with a velocity of zero.
        assert_eq!(desk.send(note(1), 5), Some(Order::Press(Action::Pause)));
        assert_eq!(desk.send(note(1), 0), None);
        assert_eq!(desk.send(cc(99), 127), None, "not set up");
    }

    #[test]
    fn a_pedal_without_release_works_every_time() {
        let pedal = Control {
            kind: Kind::Program,
            channel: 1,
            number: 3,
        };
        let mut desk = Desk::new(&[(pedal, Action::Go)]);
        assert_eq!(desk.send(pedal, 127), Some(Order::Press(Action::Go)));
        assert_eq!(desk.send(pedal, 127), Some(Order::Press(Action::Go)));
    }

    #[test]
    fn the_state_sent_at_the_connection_does_nothing() {
        let mut desk = Desk::new(&[(GO, Action::Go), (FADER, Action::LightMaster)]);
        desk.now -= Duration::from_millis(1);
        assert_eq!(desk.send(GO, 127), None);
        assert_eq!(desk.send(FADER, 127), None);
        desk.now += Duration::from_secs(1);
        // Still down since the connection.
        assert_eq!(desk.send(GO, 127), None);
        assert_eq!(desk.send(GO, 0), None);
        assert_eq!(desk.send(GO, 127), Some(Order::Press(Action::Go)));
    }

    #[test]
    fn the_emergency_stop_is_a_long_press() {
        let mut desk = Desk::new(&[(GO, Action::EmergencyStop)]);
        assert_eq!(desk.send(GO, 127), None);
        assert_eq!(desk.after(900), None);
        assert_eq!(desk.send(GO, 0), None, "released too early");
        assert_eq!(desk.after(5000), None);
        assert_eq!(desk.mapper.next_due(), None);

        desk.send(GO, 127);
        assert_eq!(desk.mapper.next_due(), Some(desk.now + LONG_PRESS));
        assert_eq!(desk.after(1000), Some(Order::Press(Action::EmergencyStop)));
        // Once, however long it is held.
        assert_eq!(desk.after(5000), None);

        // Unplugged while held: not a long press.
        desk.send(GO, 0);
        desk.send(GO, 127);
        assert_eq!(desk.mapper.let_go(), None);
        assert_eq!(desk.after(5000), None);
    }

    #[test]
    fn a_held_blackout_ends_with_the_button_or_the_cable() {
        let mut desk = Desk::new(&[(GO, Action::BlackoutHold)]);
        let off = Some(Order::Release(Action::BlackoutHold));
        assert_eq!(desk.send(GO, 127), Some(Order::Press(Action::BlackoutHold)));
        assert_eq!(desk.send(GO, 0), off);
        desk.send(GO, 127);
        assert_eq!(desk.mapper.let_go(), off);
        assert_eq!(desk.mapper.let_go(), None);
    }

    #[test]
    fn a_fader_takes_over_where_the_level_is() {
        let moves = |order| matches!(order, Some(Order::Move(Action::LightMaster, _)));
        for (start, steps, end) in [(0, [40, 60], 70), (127, [100, 70], 60)] {
            let mut desk = Desk::new(&[(FADER, Action::LightMaster)]);
            desk.level = Some(0.5);
            assert_eq!(desk.send(FADER, start), None, "from {start}");
            assert_eq!(desk.mapper.waiting().count(), 1);
            assert_eq!(desk.send(FADER, steps[0]), None);
            assert_eq!(desk.send(FADER, steps[1]), None);
            // Past the level, even with a jump over it.
            assert!(moves(desk.send(FADER, end)), "from {start}");
            assert_eq!(desk.mapper.waiting().count(), 0);
            // Then it follows everywhere, to the ends.
            assert!(moves(desk.send(FADER, 5)));
            let moved = |to| Some(Order::Move(Action::LightMaster, to));
            assert_eq!(desk.send(FADER, 0), moved(0.0));
            assert_eq!(desk.send(FADER, 127), moved(1.0));
        }
    }

    #[test]
    fn a_level_changed_on_screen_is_picked_up_again() {
        let mut desk = Desk::new(&[(FADER, Action::SoundMaster)]);
        assert!(desk.send(FADER, 127).is_some());
        for value in (30..127).rev() {
            assert!(desk.send(FADER, value).is_some(), "{value}");
        }
        desk.level = Some(0.8);
        assert_eq!(desk.send(FADER, 31), None);
        assert!(desk.send(FADER, 110).is_some());

        // The sound it was for is over: then nothing to wait for.
        desk.level = None;
        assert_eq!(desk.send(FADER, 50), None);
        assert_eq!(desk.mapper.waiting().count(), 0);
        desk.level = Some(1.0);
        assert_eq!(desk.send(FADER, 51), None, "another sound");
    }

    #[test]
    fn learns_a_button_or_a_fader_and_tells_them_apart() {
        let hear = |action, messages: &[(Control, u8)]| {
            let mut learner = Learner::new(action);
            messages
                .iter()
                .map(|&(control, value)| learner.hear("desk", Message { control, value }))
                .find(|heard| *heard != Heard::NotYet)
                .unwrap_or(Heard::NotYet)
        };
        let button = [(GO, 127), (GO, 0)];
        let fader = [(FADER, 90), (FADER, 91), (FADER, 92)];
        assert_eq!(hear(Action::Go, &button[..1]), Heard::NotYet);
        assert_eq!(hear(Action::Go, &button), Heard::Found(GO));
        assert_eq!(hear(Action::Go, &fader), Heard::WrongKind);
        assert_eq!(hear(Action::LightMaster, &button), Heard::WrongKind);
        assert_eq!(hear(Action::LightMaster, &fader), Heard::Found(FADER));
        assert_eq!(hear(Action::Go, &[(note(9), 3)]), Heard::Found(note(9)));
        assert_eq!(hear(Action::LightMaster, &[(note(9), 3)]), Heard::WrongKind);
        // A fader brought down to its end is not a button.
        let to_zero = [(FADER, 127), (FADER, 80), (FADER, 0)];
        assert_eq!(hear(Action::Go, &to_zero), Heard::WrongKind);
        // The fine part of a fader on two controls.
        let fine = [
            (FADER, 50),
            (cc(32), 1),
            (cc(32), 60),
            (cc(32), 90),
            (FADER, 51),
            (FADER, 52),
        ];
        assert_eq!(hear(Action::LightMaster, &fine), Heard::Found(FADER));
        let program = Control {
            kind: Kind::Program,
            ..GO
        };
        let pedal = [(program, 127)];
        assert_eq!(hear(Action::Go, &pedal), Heard::Found(program));
        assert_eq!(hear(Action::EmergencyStop, &pedal), Heard::WrongKind);
    }

    #[test]
    fn a_control_has_one_action_on_each_controller() {
        let mut mapping = Mapping::default();
        mapping.bind("a", GO, Action::Go);
        mapping.bind("b", GO, Action::Pause);
        mapping.bind("a", GO, Action::Blackout);
        assert_eq!(mapping.action_of("a", GO), Some(Action::Blackout));
        mapping.bind("a", cc(1), Action::Blackout);
        assert_eq!(mapping.action_of("a", GO), None);
        assert_eq!(mapping.action_of("b", GO), Some(Action::Pause));

        let saved = serde_json::to_vec(&mapping).unwrap();
        assert_eq!(Mapping::parse(&saved).unwrap(), mapping);
        assert!(Mapping::parse(br#"{"version":2,"devices":[]}"#).is_err());

        mapping.unbind("a", Action::Blackout);
        assert!(!mapping.knows("a") && mapping.knows("b"));
        mapping.forget("b");
        assert_eq!(mapping, Mapping::default());
    }

    /// The format of `docs/MIDI.md`: files already saved must still open.
    #[test]
    fn reads_the_documented_format() {
        let mapping = Mapping::parse(
            br#"{ "version": 1, "devices": [{ "name": "nanoKONTROL2", "bindings": [
                { "on": { "type": "cc", "channel": 1, "number": 41 }, "action": "go" },
                { "on": { "type": "cc", "channel": 1, "number": 0 }, "action": "light-master" }
            ]}]}"#,
        )
        .unwrap();
        let action = |control| mapping.action_of("nanoKONTROL2", control);
        assert_eq!(action(GO), Some(Action::Go));
        assert_eq!(action(FADER), Some(Action::LightMaster));
    }

    #[test]
    fn a_controller_keeps_its_name_on_another_port() {
        for (port, name) in [
            ("nanoKONTROL2", "nanoKONTROL2"),
            ("2- nanoKONTROL2", "nanoKONTROL2"),
            ("12- X-Touch MINI", "X-Touch MINI"),
            ("X-Touch - MINI", "X-Touch - MINI"),
            ("APC MINI:APC MINI MIDI 1 20:0", "APC MINI:APC MINI MIDI 1"),
        ] {
            assert_eq!(device_name(port), name);
        }
    }
}
