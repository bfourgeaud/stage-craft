//! The show as one list of cues, and the rules that play it.
//!
//! The cues play in order, from one scene to the next: GO always plays the next
//! cue. A scene is a heading in that list. The trigger of its first cue says
//! how it starts, like for any other cue.
//!
//! No I/O, no thread and no clock here: the time is given by the caller, so
//! every rule is tested without waiting. `playback.rs` runs it for real.
#![deny(clippy::unwrap_used, clippy::expect_used)]

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::time::{Duration, Instant};

// --- The show, as sent by the front (`types.ts`) -----------------------------

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Show {
    pub scenes: Vec<Scene>,
    pub presets: Vec<Preset>,
    /// With the paths to play from (the local copies, during a live).
    pub media_assets: Vec<MediaAsset>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Scene {
    pub id: String,
    #[serde(default)]
    pub name: String,
    /// Stops the sounds and the projection when its first cue plays.
    pub stop_media: bool,
    pub cues: Vec<Cue>,
}

#[derive(Deserialize, Clone, Debug)]
pub struct Cue {
    #[serde(default)]
    pub id: String,
    pub trigger: CueTrigger,
    pub actions: Vec<CueAction>,
}

#[derive(Deserialize, Clone, Copy, Debug)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum CueTrigger {
    /// The operator presses GO.
    Go,
    /// On its own, this many seconds after the cue before it.
    Follow { delay: f64 },
}

#[derive(Deserialize, Clone, Debug)]
pub struct Preset {
    pub id: String,
    /// 0-based channel → value; the channels left out are at zero.
    pub universe: HashMap<u16, u8>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct MediaAsset {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub source: String,
    pub url: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Fade {
    /// Seconds.
    pub duration: f64,
    pub easing: String,
}

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum MediaAction {
    Play,
    Pause,
    /// Plays again what a cue paused.
    Resume,
    Stop,
}

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Default)]
#[serde(rename_all = "kebab-case")]
pub enum ProjectionMode {
    #[default]
    Video,
    Image,
    Color,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum CueAction {
    LightPreset {
        id: String,
        label: Option<String>,
        preset_id: Option<String>,
        transition: Option<Fade>,
    },
    Audio {
        id: String,
        label: Option<String>,
        asset_id: Option<String>,
        volume: f32,
        #[serde(rename = "loop")]
        looped: bool,
        action: MediaAction,
        /// Fade-in of "play" and "resume", fade-out of "pause" and "stop".
        transition: Option<Fade>,
    },
    Video {
        id: String,
        label: Option<String>,
        #[serde(default)]
        mode: ProjectionMode,
        asset_id: Option<String>,
        color: Option<String>,
        volume: f32,
        #[serde(rename = "loop")]
        looped: bool,
        action: MediaAction,
        /// Fade-in of "play", fade-out of "stop".
        transition: Option<Fade>,
    },
}

/// Seconds of the project file. Never panics, whatever the file says.
pub fn seconds(value: f64) -> Duration {
    Duration::try_from_secs_f64(value).unwrap_or_default()
}

// --- What the show looks like at a cue ----------------------------------------

/// An action of the show, and where it is.
#[derive(Clone, Copy, Debug)]
pub struct Played<'a> {
    pub scene: usize,
    pub cue: usize,
    pub action: &'a CueAction,
    /// Paused by a cue since.
    pub held: bool,
}

/// What should be on stage, from the cues played.
#[derive(Clone, Debug, Default)]
pub struct StageState<'a> {
    /// `None`: dark.
    pub light: Option<Played<'a>>,
    pub projection: Option<Played<'a>>,
    /// Not stopped by a cue. One that plays once may be over.
    pub sounds: Vec<Played<'a>>,
}

impl Show {
    /// The stage just before a cue, had the show been played in order from its
    /// beginning. Actions that cannot play (media removed…) are left out.
    pub fn stage_before(&self, scene: usize, cue: usize) -> StageState<'_> {
        let has_media = |id: &Option<String>| {
            id.as_ref()
                .is_some_and(|id| self.media_assets.iter().any(|a| &a.id == id))
        };
        let mut stage = StageState::default();

        for (s, played) in self.scenes.iter().enumerate().take(scene + 1) {
            let cues = if s == scene { cue } else { played.cues.len() };
            // With its first cue: a scene without cue does nothing.
            if played.stop_media && cues.min(played.cues.len()) > 0 {
                stage.sounds.clear();
                stage.projection = None;
            }
            for (c, cue) in played.cues.iter().enumerate().take(cues) {
                for action in &cue.actions {
                    let this = Played {
                        scene: s,
                        cue: c,
                        action,
                        held: false,
                    };
                    match action {
                        CueAction::LightPreset { preset_id, .. } => {
                            let exists = preset_id
                                .as_ref()
                                .is_some_and(|id| self.presets.iter().any(|p| &p.id == id));
                            if exists {
                                stage.light = Some(this);
                            }
                        }
                        CueAction::Audio {
                            asset_id, action, ..
                        } => {
                            let concerns = |p: &Played| {
                                asset_id
                                    .as_ref()
                                    .is_none_or(|id| id.is_empty() || p.asset_id() == Some(id))
                            };
                            match action {
                                MediaAction::Play if has_media(asset_id) => {
                                    stage.sounds.retain(|p| !concerns(p));
                                    stage.sounds.push(this);
                                }
                                MediaAction::Play => {}
                                MediaAction::Stop => stage.sounds.retain(|p| !concerns(p)),
                                MediaAction::Pause | MediaAction::Resume => {
                                    for sound in stage.sounds.iter_mut().filter(|p| concerns(p)) {
                                        sound.held = *action == MediaAction::Pause;
                                    }
                                }
                            }
                        }
                        CueAction::Video {
                            mode,
                            asset_id,
                            action,
                            ..
                        } => match action {
                            MediaAction::Play => {
                                if *mode == ProjectionMode::Color || has_media(asset_id) {
                                    stage.projection = Some(this);
                                }
                            }
                            MediaAction::Stop => stage.projection = None,
                            MediaAction::Pause | MediaAction::Resume => {
                                if let Some(projection) = &mut stage.projection {
                                    projection.held = *action == MediaAction::Pause;
                                }
                            }
                        },
                    }
                }
            }
        }
        stage
    }

    fn cue(&self, at: Position) -> Option<&Cue> {
        self.scenes.get(at.scene)?.cues.get(at.cue)
    }

    /// The cue there, or the first one after it, whatever its scene.
    fn cue_from(&self, at: Position) -> Option<Position> {
        (at.scene..self.scenes.len())
            .map(|scene| Position {
                scene,
                cue: if scene == at.scene { at.cue } else { 0 },
            })
            .find(|&position| self.cue(position).is_some())
    }

    /// The cue just before, whatever its scene.
    fn cue_before(&self, at: Position) -> Option<Position> {
        if let Some(cue) = at.cue.checked_sub(1) {
            return Some(Position { cue, ..at });
        }
        (0..at.scene).rev().find_map(|scene| {
            let cue = self.scenes.get(scene)?.cues.len().checked_sub(1)?;
            Some(Position { scene, cue })
        })
    }
}

impl Played<'_> {
    pub fn asset_id(&self) -> Option<&String> {
        match self.action {
            CueAction::Audio { asset_id, .. } | CueAction::Video { asset_id, .. } => {
                asset_id.as_ref()
            }
            CueAction::LightPreset { .. } => None,
        }
    }
}

// --- Playing it ---------------------------------------------------------------

/// A cue of the show, by its place in the list.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Position {
    pub scene: usize,
    pub cue: usize,
}

/// A GO this soon after another is a finger that bounced, not the next cue.
pub const GO_GUARD: Duration = Duration::from_millis(500);

/// A wait that only counts the time spent playing.
#[derive(Clone, Copy, Debug)]
struct Countdown {
    total: Duration,
    remaining: Duration,
    /// `None` while paused.
    since: Option<Instant>,
}

impl Countdown {
    fn new(total: Duration, now: Instant) -> Self {
        Self {
            total,
            remaining: total,
            since: Some(now),
        }
    }

    fn left(&self, now: Instant) -> Duration {
        let elapsed = self
            .since
            .map_or(Duration::ZERO, |t| now.saturating_duration_since(t));
        self.remaining.saturating_sub(elapsed)
    }

    fn freeze(&mut self, now: Instant) {
        self.remaining = self.left(now);
        self.since = None;
    }
}

/// What the next cue waits for.
#[derive(Clone, Copy, Debug, Default)]
enum Wait {
    #[default]
    Go,
    /// Plays at the end of the countdown.
    Timer(Countdown),
    /// Nothing: the operator asked for it.
    Now,
}

/// What GO does now.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum GoAction {
    /// Plays the next cue.
    Cue,
    None {
        reason: NoGo,
    },
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum NoGo {
    NotLive,
    Paused,
    Running,
    EndOfShow,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum Waiting {
    Go,
    Time { remaining_ms: u64, total_ms: u64 },
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CueRef {
    pub scene_id: String,
    pub cue_index: usize,
}

/// Where the show is (`PlaybackSnapshot` in `playback-store.ts`).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub is_live: bool,
    /// Started, and not stopped since. Still true once every cue has played.
    pub is_playing: bool,
    pub is_paused: bool,
    /// Every cue has played: those of the show, or of the scene tried out.
    pub has_ended: bool,
    /// The cue on stage: the last one played.
    pub current: Option<CueRef>,
    /// The cue that plays next, maybe in another scene.
    pub next: Option<CueRef>,
    pub waiting: Option<Waiting>,
    pub go: GoAction,
}

/// Plays a show: its cues in order, through all its scenes. Outside a live,
/// only the cues of one scene, to try it out.
#[derive(Default)]
pub struct Runner {
    show: Show,
    live: bool,
    paused: bool,
    /// Between the first cue and a stop. Before, the next cue waits for GO
    /// whatever its trigger: the operator starts the show.
    playing: bool,
    /// The cue on stage.
    current: Option<Position>,
    /// `None`: every cue has played, or there is nothing to play.
    next: Option<Position>,
    wait: Wait,
    /// The last GO, or what must not be followed at once by one.
    last_go: Option<Instant>,
}

impl Runner {
    pub fn show(&self) -> &Show {
        &self.show
    }

    pub fn is_paused(&self) -> bool {
        self.paused
    }

    pub fn is_playing(&self) -> bool {
        self.playing
    }

    /// Replaces the show. Nothing plays any more.
    pub fn load(&mut self, show: Show, live: bool) {
        let first = Position { scene: 0, cue: 0 };
        *self = Self {
            next: show.cue_from(first).filter(|_| live),
            show,
            live,
            ..Self::default()
        };
    }

    pub fn end_live(&mut self) {
        self.stop();
        self.live = false;
        self.next = None;
    }

    /// Plays the first cue of a scene now, whatever its trigger. The cues of
    /// the scene playing that are left do not play.
    pub fn play(&mut self, scene_id: &str) -> Result<(), String> {
        let first = Position {
            scene: self.position_of(scene_id)?,
            cue: 0,
        };
        if self.show.cue(first).is_none() {
            return Err("This scene has no cue.".into());
        }
        self.paused = false;
        self.playing = true;
        self.next = Some(first);
        self.wait = Wait::Now;
        Ok(())
    }

    fn position_of(&self, scene_id: &str) -> Result<usize, String> {
        self.show
            .scenes
            .iter()
            .position(|s| s.id == scene_id)
            .ok_or_else(|| "This scene is not in the show.".into())
    }

    /// Returns false when GO has nothing to do, or comes too soon after
    /// another one (`GO_GUARD`).
    pub fn go(&mut self, now: Instant) -> bool {
        let bounced = self
            .last_go
            .is_some_and(|last| now.saturating_duration_since(last) < GO_GUARD);
        if bounced || self.go_action() != GoAction::Cue {
            return false;
        }
        self.playing = true;
        self.wait = Wait::Now;
        self.guard_go(now);
        true
    }

    /// No GO for a moment: the key that confirmed a jump, pressed twice, must
    /// not also play a cue.
    pub fn guard_go(&mut self, now: Instant) {
        self.last_go = Some(now);
    }

    /// Goes to a cue, whatever its trigger: with `play` it plays now, otherwise
    /// it waits for GO. After the last one of a scene (`cue` is their number),
    /// the first cue of the next scene waits for GO. Returns the position asked
    /// for.
    pub fn go_to(&mut self, scene_id: &str, cue: usize, play: bool) -> Result<Position, String> {
        if !self.live {
            return Err("The show is not live.".into());
        }
        let scene = self.position_of(scene_id)?;
        if cue > self.show.scenes.get(scene).map_or(0, |s| s.cues.len()) {
            return Err("This cue is not in the scene.".into());
        }
        let position = Position { scene, cue };
        self.paused = false;
        self.playing = true;
        self.current = self.show.cue_before(position);
        self.next = self.show.cue_from(position);
        self.wait = if play && self.next == Some(position) {
            Wait::Now
        } else {
            Wait::Go
        };
        Ok(position)
    }

    /// Plays now the cue that was counting down. It is named: a click that
    /// comes late never skips the delay of the cue after it.
    pub fn skip_wait(&mut self, scene_id: &str, cue: usize) -> bool {
        let Ok(scene) = self.position_of(scene_id) else {
            return false;
        };
        let counts_down = !self.paused
            && self.next == Some(Position { scene, cue })
            && matches!(self.wait, Wait::Timer(_));
        if counts_down {
            self.wait = Wait::Now;
        }
        counts_down
    }

    /// Where the live is: the cue that plays next. Once the show is over, the
    /// end of its last scene.
    pub fn position(&self) -> Option<Position> {
        if !self.live || !self.playing {
            return None;
        }
        self.next.or_else(|| {
            let last = self.show.scenes.last()?;
            Some(Position {
                scene: self.show.scenes.len() - 1,
                cue: last.cues.len(),
            })
        })
    }

    /// Also without a scene playing: the media played by hand pause too.
    pub fn pause(&mut self, now: Instant) -> bool {
        if self.paused {
            return false;
        }
        self.paused = true;
        if let Wait::Timer(countdown) = &mut self.wait {
            countdown.freeze(now);
        }
        true
    }

    pub fn resume(&mut self, now: Instant) -> bool {
        if !self.paused {
            return false;
        }
        self.paused = false;
        if let Wait::Timer(countdown) = &mut self.wait {
            countdown.since = Some(now);
        }
        true
    }

    /// GO then plays again, from its first cue, the scene that was interrupted:
    /// the stage is dark, and the cues in the middle of a scene count on those
    /// before them.
    pub fn stop(&mut self) {
        self.paused = false;
        self.playing = false;
        self.current = None;
        self.wait = Wait::Go;
        self.next = self
            .next
            .filter(|_| self.live)
            .map(|next| Position { cue: 0, ..next });
    }

    /// The cue due now. Call it until it returns `None`.
    pub fn next_step(&mut self, now: Instant) -> Option<Position> {
        if !self.due_in(now)?.is_zero() {
            return None;
        }
        let played = self.next?;
        self.current = Some(played);
        let after = Position {
            cue: played.cue + 1,
            ..played
        };
        self.next = if self.live {
            self.show.cue_from(after)
        } else {
            self.show.cue(after).map(|_| after)
        };
        self.wait = match self.next.and_then(|next| self.show.cue(next)) {
            Some(Cue {
                trigger: CueTrigger::Follow { delay },
                ..
            }) => Wait::Timer(Countdown::new(seconds(*delay), now)),
            _ => Wait::Go,
        };
        Some(played)
    }

    /// How long until `next_step` has something, if nothing else happens.
    pub fn due_in(&self, now: Instant) -> Option<Duration> {
        if self.paused || !self.playing {
            return None;
        }
        self.next?;
        match self.wait {
            Wait::Now => Some(Duration::ZERO),
            Wait::Timer(countdown) => Some(countdown.left(now)),
            Wait::Go => None,
        }
    }

    pub fn go_action(&self) -> GoAction {
        let none = |reason| GoAction::None { reason };
        if self.paused {
            none(NoGo::Paused)
        } else if self.next.is_none() {
            none(if self.live {
                NoGo::EndOfShow
            } else {
                NoGo::NotLive
            })
        } else if matches!(self.wait, Wait::Go) {
            GoAction::Cue
        } else {
            none(NoGo::Running)
        }
    }

    pub fn snapshot(&self, now: Instant) -> Snapshot {
        let cue_ref = |at: Position| {
            Some(CueRef {
                scene_id: self.show.scenes.get(at.scene)?.id.clone(),
                cue_index: at.cue,
            })
        };
        let waiting = match self.wait {
            _ if !self.playing || self.next.is_none() => None,
            Wait::Go => Some(Waiting::Go),
            Wait::Timer(countdown) if !countdown.total.is_zero() => Some(Waiting::Time {
                remaining_ms: countdown.left(now).as_millis() as u64,
                total_ms: countdown.total.as_millis() as u64,
            }),
            _ => None,
        };
        Snapshot {
            is_live: self.live,
            is_playing: self.playing,
            is_paused: self.paused,
            has_ended: self.playing && self.next.is_none(),
            current: self.current.and_then(cue_ref),
            next: self.next.and_then(cue_ref),
            waiting,
            go: self.go_action(),
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use serde_json::json;

    const GO: f64 = -1.0;

    /// A scene whose cues have these triggers: `GO`, or a delay in seconds.
    fn scene(id: &str, triggers: &[f64]) -> Scene {
        Scene {
            id: id.into(),
            name: id.to_uppercase(),
            stop_media: false,
            cues: triggers
                .iter()
                .map(|&t| Cue {
                    id: String::new(),
                    trigger: if t == GO {
                        CueTrigger::Go
                    } else {
                        CueTrigger::Follow { delay: t }
                    },
                    actions: vec![],
                })
                .collect(),
        }
    }

    fn runner(live: bool, scenes: Vec<Scene>) -> Runner {
        let mut runner = Runner::default();
        runner.load(
            Show {
                scenes,
                ..Show::default()
            },
            live,
        );
        runner
    }

    /// The cues played now, as (scene, cue).
    fn played(runner: &mut Runner, now: Instant) -> Vec<(usize, usize)> {
        std::iter::from_fn(|| runner.next_step(now))
            .map(|at| (at.scene, at.cue))
            .collect()
    }

    /// The cue that plays next, as (scene id, cue).
    fn current(runner: &Runner) -> Option<(String, usize)> {
        let current = runner.snapshot(Instant::now()).current?;
        Some((current.scene_id, current.cue_index))
    }

    fn current_scene(runner: &Runner) -> Option<String> {
        current(runner).map(|(scene_id, _)| scene_id)
    }

    fn next(runner: &Runner) -> Option<(String, usize)> {
        let next = runner.snapshot(Instant::now()).next?;
        Some((next.scene_id, next.cue_index))
    }

    fn at(scene: &str, cue: usize) -> Option<(String, usize)> {
        Some((scene.into(), cue))
    }

    fn none(reason: NoGo) -> GoAction {
        GoAction::None { reason }
    }

    const SECOND: Duration = Duration::from_secs(1);

    #[test]
    fn each_go_plays_one_cue_through_all_the_scenes() {
        let t = Instant::now();
        let mut r = runner(
            true,
            vec![
                scene("a", &[GO, 0.0, GO]),
                scene("empty", &[]),
                scene("b", &[GO, 0.0]),
            ],
        );
        assert_eq!(r.go_action(), GoAction::Cue);
        assert!(!r.is_playing());
        for (i, expected) in [vec![(0, 0), (0, 1)], vec![(0, 2)], vec![(2, 0), (2, 1)]]
            .into_iter()
            .enumerate()
        {
            let now = t + SECOND * i as u32;
            assert!(r.go(now));
            assert_eq!(played(&mut r, now), expected);
        }
        assert!(r.snapshot(t).has_ended);
        assert_eq!(current_scene(&r).as_deref(), Some("b"));
        assert_eq!(r.go_action(), none(NoGo::EndOfShow));
        r.end_live();
        assert_eq!(r.go_action(), none(NoGo::NotLive));
    }

    #[test]
    fn the_next_cue_is_known_before_its_scene_starts() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", &[GO]), scene("b", &[GO])]);
        r.go(t);
        played(&mut r, t);
        let snapshot = r.snapshot(t);
        assert_eq!(
            snapshot.current.as_ref().map(|c| c.scene_id.as_str()),
            Some("a")
        );
        assert_eq!(snapshot.waiting, Some(Waiting::Go));
        assert!(!snapshot.has_ended);
        assert_eq!(next(&r), at("b", 0));
    }

    #[test]
    fn the_first_cue_of_the_show_waits_for_go_whatever_its_trigger() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", &[3.0, 0.0])]);
        assert_eq!(played(&mut r, t + SECOND * 60), []);
        assert!(r.go(t));
        assert_eq!(played(&mut r, t), [(0, 0), (0, 1)]);
    }

    #[test]
    fn a_show_without_cue_is_over() {
        for scenes in [vec![], vec![scene("a", &[])]] {
            let mut r = runner(true, scenes);
            assert_eq!(r.go_action(), none(NoGo::EndOfShow));
            assert!(!r.go(Instant::now()));
            assert!(r.play("a").is_err());
            assert!(!r.is_playing());
        }
    }

    #[test]
    fn a_delay_counts_from_the_cue_before_it_also_in_the_scene_before() {
        let t = Instant::now();
        for scenes in [
            vec![scene("a", &[0.0, 5.0])],
            vec![scene("a", &[0.0]), scene("b", &[5.0])],
        ] {
            let mut r = runner(true, scenes);
            r.play("a").unwrap();
            assert_eq!(played(&mut r, t), [(0, 0)]);
            assert_eq!(r.due_in(t), Some(SECOND * 5));
            assert_eq!(r.go_action(), none(NoGo::Running));
            assert!(!r.go(t));

            let later = t + SECOND * 4;
            assert_eq!(played(&mut r, later), []);
            assert_eq!(
                r.snapshot(later).waiting,
                Some(Waiting::Time {
                    remaining_ms: 1000,
                    total_ms: 5000
                })
            );
            assert_eq!(played(&mut r, t + SECOND * 5).len(), 1);
            assert!(r.snapshot(t).has_ended);
        }
    }

    #[test]
    fn a_pause_freezes_the_delay() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", &[GO]), scene("b", &[2.0])]);
        r.go(t);
        played(&mut r, t);
        assert!(r.pause(t + SECOND));
        assert_eq!(played(&mut r, t + SECOND * 60), []);
        assert_eq!(r.due_in(t), None);
        assert_eq!(r.go_action(), none(NoGo::Paused));

        let resumed = t + SECOND * 60;
        assert!(r.resume(resumed));
        assert_eq!(r.due_in(resumed), Some(SECOND));
        assert_eq!(played(&mut r, resumed + SECOND), [(1, 0)]);
    }

    #[test]
    fn go_does_nothing_while_paused() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", &[GO])]);
        r.pause(t);
        assert!(!r.go(t));
        r.resume(t);
        assert!(r.go(t));
        assert_eq!(played(&mut r, t), [(0, 0)]);
    }

    #[test]
    fn a_scene_tried_out_stops_at_its_end() {
        let t = Instant::now();
        let mut r = runner(false, vec![scene("a", &[GO, GO]), scene("b", &[0.0])]);
        assert_eq!(r.go_action(), none(NoGo::NotLive));
        r.play("a").unwrap();
        assert_eq!(played(&mut r, t), [(0, 0)]);
        assert!(r.go(t));
        assert_eq!(played(&mut r, t + SECOND), [(0, 1)]);
        assert!(r.snapshot(t).has_ended);
        assert_eq!(r.go_action(), none(NoGo::NotLive));
        r.stop();
        assert_eq!(r.go_action(), none(NoGo::NotLive));
        assert!(!r.is_playing());
    }

    #[test]
    fn after_a_stop_go_plays_the_interrupted_scene_again() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", &[GO, 5.0, GO]), scene("b", &[GO])]);
        r.go(t);
        played(&mut r, t);
        r.stop();
        // A second stop (emergency stop, then the UI) changes nothing.
        r.stop();
        assert!(!r.is_playing());
        assert_eq!(played(&mut r, t + SECOND * 60), []);
        assert_eq!(next(&r), at("a", 0));

        // Scene a was over: GO goes on with b.
        r.go_to("a", 3, false).unwrap();
        r.stop();
        assert_eq!(next(&r), at("b", 0));
        assert!(r.go(t + SECOND));
        assert_eq!(played(&mut r, t + SECOND), [(1, 0)]);
        r.stop();
        assert_eq!(r.go_action(), none(NoGo::EndOfShow));
    }

    #[test]
    fn playing_another_scene_drops_the_cues_left() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", &[GO, 1.0]), scene("b", &[GO, 2.0])]);
        r.go(t);
        played(&mut r, t);
        r.play("b").unwrap();
        assert_eq!(played(&mut r, t), [(1, 0)]);
        assert_eq!(played(&mut r, t + SECOND * 5), [(1, 1)]);
        assert!(r.play("gone").is_err());
    }

    #[test]
    fn a_go_that_bounces_plays_one_cue() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", &[GO]), scene("b", &[GO])]);
        assert!(r.go(t));
        played(&mut r, t);
        let bounce = t + GO_GUARD - Duration::from_millis(1);
        assert!(!r.go(bounce));
        assert_eq!(played(&mut r, bounce), []);
        assert_eq!(r.go_action(), GoAction::Cue);
        assert!(r.go(t + GO_GUARD));
        assert_eq!(played(&mut r, t + GO_GUARD), [(1, 0)]);
    }

    #[test]
    fn a_go_that_did_nothing_does_not_hold_back_the_next() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", &[GO, 0.1, GO])]);
        r.play("a").unwrap();
        played(&mut r, t);
        assert!(!r.go(t + Duration::from_millis(90)));
        let due = t + Duration::from_millis(100);
        assert_eq!(played(&mut r, due), [(0, 1)]);
        assert!(r.go(due));
    }

    #[test]
    fn go_to_a_cue_waits_for_go_whatever_its_trigger() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", &[GO, 3.0, 0.0]), scene("b", &[0.0])]);
        r.go_to("a", 1, false).unwrap();
        assert_eq!(played(&mut r, t + SECOND * 60), []);
        assert_eq!(r.snapshot(t).waiting, Some(Waiting::Go));
        assert_eq!(r.position(), Some(Position { scene: 0, cue: 1 }));
        assert!(r.go(t));
        assert_eq!(played(&mut r, t), [(0, 1), (0, 2), (1, 0)]);

        // Back, also once the show is over or while paused.
        r.pause(t);
        r.go_to("a", 0, false).unwrap();
        assert!(!r.is_paused());
        assert_eq!(current(&r), None);
        assert_eq!(r.go_action(), GoAction::Cue);
    }

    #[test]
    fn go_to_can_play_the_cue_at_once() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", &[GO, GO, 2.0]), scene("b", &[GO])]);
        r.go_to("a", 1, true).unwrap();
        assert_eq!(played(&mut r, t), [(0, 1)]);
        assert_eq!(current(&r), at("a", 1));
        // The show goes on from there.
        assert_eq!(next(&r), at("a", 2));
        assert_eq!(played(&mut r, t + SECOND * 2), [(0, 2)]);

        // There is no cue there: nothing plays without the operator.
        r.go_to("a", 3, true).unwrap();
        assert_eq!(played(&mut r, t + SECOND * 60), []);
        assert_eq!(next(&r), at("b", 0));
    }

    #[test]
    fn go_to_the_end_of_a_scene_leads_to_the_next_one() {
        let t = Instant::now();
        let mut r = runner(
            true,
            vec![scene("a", &[GO]), scene("empty", &[]), scene("b", &[0.0])],
        );
        r.go_to("a", 1, false).unwrap();
        // Even a scene that follows on its own: the operator decides.
        assert_eq!(played(&mut r, t + SECOND), []);
        assert_eq!(next(&r), at("b", 0));
        assert_eq!(current_scene(&r).as_deref(), Some("a"));
        r.go_to("b", 0, false).unwrap();
        assert_eq!(current_scene(&r).as_deref(), Some("a"));

        r.go_to("b", 1, false).unwrap();
        assert!(r.snapshot(t).has_ended);
        assert_eq!(r.position(), Some(Position { scene: 2, cue: 1 }));
    }

    #[test]
    fn go_to_refuses_what_is_not_there() {
        let mut r = runner(true, vec![scene("a", &[GO])]);
        r.play("a").unwrap();
        assert!(r.go_to("a", 2, false).is_err());
        assert!(r.go_to("gone", 0, false).is_err());
        assert!(r.is_playing());
        assert!(runner(false, vec![scene("a", &[GO])])
            .go_to("a", 0, false)
            .is_err());
    }

    #[test]
    fn a_wait_can_be_skipped_once() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", &[GO, 30.0]), scene("b", &[30.0, GO])]);
        r.play("a").unwrap();
        played(&mut r, t);
        r.pause(t);
        assert!(!r.skip_wait("a", 1));
        r.resume(t);
        assert!(r.skip_wait("a", 1));
        assert_eq!(played(&mut r, t), [(0, 1)]);
        // The second click of a double click is for a cue already played.
        assert!(!r.skip_wait("a", 1));
        assert_eq!(played(&mut r, t), []);
        assert!(r.skip_wait("b", 0));
        assert_eq!(played(&mut r, t), [(1, 0)]);
        // A cue on GO is not a wait.
        assert!(!r.skip_wait("b", 1));
    }

    /// (light, projection, sounds) before a cue, as the ids of their actions;
    /// `*` marks what a cue paused.
    fn stage(show: &Show, scene: usize, cue: usize) -> (String, String, Vec<String>) {
        let id = |p: Played| {
            let id = match p.action {
                CueAction::LightPreset { id, .. }
                | CueAction::Audio { id, .. }
                | CueAction::Video { id, .. } => id,
            };
            format!("{id}{}", if p.held { "*" } else { "" })
        };
        let state = show.stage_before(scene, cue);
        (
            state.light.map(id).unwrap_or_default(),
            state.projection.map(id).unwrap_or_default(),
            state.sounds.into_iter().map(id).collect(),
        )
    }

    #[test]
    fn the_stage_before_a_cue_is_what_the_cues_before_it_left() {
        let light = |id: &str, preset: &str| json!({ "type": "light-preset", "id": id, "presetId": preset });
        let sound = |id: &str, asset: Option<&str>, action: &str| json!({ "type": "audio", "id": id, "assetId": asset, "volume": 1, "loop": true, "action": action });
        let video = |id: &str, action: &str| json!({ "type": "video", "id": id, "mode": "color", "volume": 1, "loop": false, "action": action });
        let cue =
            |actions: serde_json::Value| json!({ "trigger": { "type": "go" }, "actions": actions });
        let media = |id: &str| json!({ "id": id, "name": id, "type": "audio", "source": "local", "url": id });
        let show: Show = serde_json::from_value(json!({
            "scenes": [
                { "id": "one", "stopMedia": false, "cues": [
                    cue(json!([light("dawn", "p"), sound("rain", Some("rain"), "play"), video("red", "play")])),
                    cue(json!([light("broken", "deleted"), sound("wind", Some("wind"), "play"),
                               sound("lost", Some("deleted"), "play")])),
                    cue(json!([sound("x", Some("rain"), "pause"), video("y", "pause")])),
                    cue(json!([sound("x", None, "resume"), sound("x", Some("wind"), "stop"), video("y", "stop")])),
                ] },
                { "id": "two", "stopMedia": false, "cues": [cue(json!([light("noon", "p")]))] },
                { "id": "empty", "stopMedia": true, "cues": [] },
                { "id": "four", "stopMedia": true, "cues": [cue(json!([]))] },
            ],
            "presets": [{ "id": "p", "universe": {} }],
            "mediaAssets": [media("rain"), media("wind")],
        }))
        .unwrap();

        let expect = |light: &str, projection: &str, sounds: &[&str]| {
            (
                light.to_string(),
                projection.to_string(),
                sounds.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
            )
        };
        assert_eq!(stage(&show, 0, 0), expect("", "", &[]));
        assert_eq!(stage(&show, 0, 1), expect("dawn", "red", &["rain"]));
        assert_eq!(stage(&show, 0, 2), expect("dawn", "red", &["rain", "wind"]));
        assert_eq!(
            stage(&show, 0, 3),
            expect("dawn", "red*", &["rain*", "wind"])
        );
        assert_eq!(stage(&show, 1, 0), expect("dawn", "", &["rain"]));
        assert_eq!(stage(&show, 1, 1), expect("noon", "", &["rain"]));
        // A scene stops the media with its first cue, so not without cue.
        assert_eq!(stage(&show, 3, 0), expect("noon", "", &["rain"]));
        assert_eq!(stage(&show, 3, 1), expect("noon", "", &[]));
    }

    #[test]
    fn impossible_delays_do_not_panic() {
        for value in [f64::NAN, f64::INFINITY, -3.0] {
            assert_eq!(seconds(value), Duration::ZERO);
        }
    }

    #[test]
    fn reads_the_show_sent_by_the_front() {
        let show: Show = serde_json::from_value(json!({
            "scenes": [{
                "id": "s", "name": "Scene", "stopMedia": false,
                "cues": [{
                    "id": "c",
                    "trigger": { "type": "go", "line": "To be" },
                    "actions": [
                        { "type": "light-preset", "id": "1", "presetId": "p",
                          "transition": { "duration": 2, "easing": "linear" } },
                        { "type": "audio", "id": "2", "assetId": "a", "volume": 1,
                          "loop": false, "action": "stop" },
                        { "type": "video", "id": "3", "mode": "color", "color": "#fff",
                          "volume": 1, "loop": true, "action": "play" }
                    ]
                }, { "id": "d", "trigger": { "type": "follow", "delay": 1 }, "actions": [] }]
            }],
            "presets": [{ "id": "p", "label": "Full", "universe": { "0": 255, "511": 1 } }],
            "mediaAssets": [{ "id": "a", "name": "A", "type": "audio", "source": "local", "url": "a.wav" }]
        }))
        .unwrap();
        assert_eq!(show.scenes[0].cues[0].actions.len(), 3);
        assert_eq!(show.presets[0].universe[&511], 1);
    }
}
