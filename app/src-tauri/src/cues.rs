//! The show as a list of cues, and the rules that play it.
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
    pub auto_follow: bool,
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
            if played.stop_media {
                stage.sounds.clear();
                stage.projection = None;
            }
            let cues = if s == scene { cue } else { played.cues.len() };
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

/// Between the end of a scene and the one that follows it on its own, so that
/// the end shows.
const AUTO_FOLLOW_DELAY: Duration = Duration::from_millis(50);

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

#[derive(Clone, Copy, Debug)]
enum Wait {
    /// The scene has not started yet.
    Start,
    /// The next cue plays at the end of the countdown.
    Timer(Countdown),
    /// The next cue waits for GO.
    Go,
    /// Every cue played. With a countdown, the next scene follows.
    Ended(Option<Countdown>),
}

#[derive(Clone, Copy, Debug)]
struct Run {
    scene: usize,
    /// The cue that plays next.
    next: usize,
    wait: Wait,
}

/// What to do now on stage.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Step {
    SceneStart { scene: usize },
    Cue { scene: usize, cue: usize },
}

/// What GO does now.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum GoAction {
    /// Plays the cue waiting.
    Cue,
    Scene {
        scene_id: String,
    },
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

/// Where the show is (`PlaybackSnapshot` in `playback-store.ts`).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub is_live: bool,
    pub is_playing: bool,
    pub is_paused: bool,
    /// The scene went to its end and waits for the operator.
    pub scene_ended: bool,
    pub current_scene_id: Option<String>,
    /// The scene GO starts once the current one is over.
    pub next_scene_id: Option<String>,
    /// The cue that plays next in the current scene.
    pub cue_index: Option<usize>,
    pub waiting: Option<Waiting>,
    pub go: GoAction,
}

/// Plays a show: one scene at a time, its cues in order.
#[derive(Default)]
pub struct Runner {
    show: Show,
    live: bool,
    paused: bool,
    run: Option<Run>,
    /// The scene to play next, by position. Kept after a stop.
    next_scene: Option<usize>,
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
        self.run.is_some()
    }

    /// Replaces the show. Nothing plays any more.
    pub fn load(&mut self, show: Show, live: bool) {
        *self = Self {
            show,
            live,
            next_scene: None,
            ..Self::default()
        };
    }

    pub fn end_live(&mut self) {
        self.stop();
        self.live = false;
        self.next_scene = None;
    }

    /// Plays a scene from its first cue. The one playing is dropped.
    pub fn play(&mut self, scene_id: &str) -> Result<(), String> {
        let scene = self.position_of(scene_id)?;
        self.start(scene);
        Ok(())
    }

    fn position_of(&self, scene_id: &str) -> Result<usize, String> {
        self.show
            .scenes
            .iter()
            .position(|s| s.id == scene_id)
            .ok_or_else(|| "This scene is not in the show.".into())
    }

    fn start(&mut self, scene: usize) {
        self.paused = false;
        self.run = Some(Run {
            scene,
            next: 0,
            wait: Wait::Start,
        });
        self.next_scene = Some(scene + 1).filter(|&next| next < self.show.scenes.len());
    }

    /// Returns false when GO has nothing to do, or comes too soon after
    /// another one (`GO_GUARD`).
    pub fn go(&mut self, now: Instant) -> bool {
        let bounced = self
            .last_go
            .is_some_and(|last| now.saturating_duration_since(last) < GO_GUARD);
        if bounced {
            return false;
        }
        let done = match self.go_action() {
            GoAction::Cue => {
                if let Some(run) = &mut self.run {
                    run.wait = Wait::Timer(Countdown::new(Duration::ZERO, now));
                }
                true
            }
            GoAction::Scene { scene_id } => self.play(&scene_id).is_ok(),
            GoAction::None { .. } => false,
        };
        if done {
            self.guard_go(now);
        }
        done
    }

    /// No GO for a moment: the key that confirmed a jump, pressed twice, must
    /// not also play a cue.
    pub fn guard_go(&mut self, now: Instant) {
        self.last_go = Some(now);
    }

    /// Gets ready for a cue, whatever its trigger: it waits for GO. After the
    /// last one (`cue` is their number), the scene is over. Returns the
    /// position of the scene.
    pub fn go_to(&mut self, scene_id: &str, cue: usize) -> Result<usize, String> {
        if !self.live {
            return Err("The show is not live.".into());
        }
        let scene = self.position_of(scene_id)?;
        let cues = self.show.scenes.get(scene).map_or(0, |s| s.cues.len());
        if cue > cues {
            return Err("This cue is not in the scene.".into());
        }
        self.start(scene);
        self.run = Some(Run {
            scene,
            next: cue,
            wait: if cue == cues {
                Wait::Ended(None)
            } else {
                Wait::Go
            },
        });
        Ok(scene)
    }

    /// Plays now the cue that was counting down. It is named: a click that
    /// comes late never skips the delay of the cue after it.
    pub fn skip_wait(&mut self, scene_id: &str, cue: usize, now: Instant) -> bool {
        let Ok(scene) = self.position_of(scene_id) else {
            return false;
        };
        match &mut self.run {
            Some(run)
                if !self.paused
                    && run.scene == scene
                    && run.next == cue
                    && matches!(run.wait, Wait::Timer(_)) =>
            {
                run.wait = Wait::Timer(Countdown::new(Duration::ZERO, now));
                true
            }
            _ => false,
        }
    }

    /// Where the live is: the scene, and the cue that plays next (the number of
    /// cues once the scene is over).
    pub fn position(&self) -> Option<(usize, usize)> {
        self.run.filter(|_| self.live).map(|r| (r.scene, r.next))
    }

    /// Also without a scene playing: the media played by hand pause too.
    pub fn pause(&mut self, now: Instant) -> bool {
        if self.paused {
            return false;
        }
        self.paused = true;
        if let Some(countdown) = self.countdown() {
            countdown.freeze(now);
        }
        true
    }

    pub fn resume(&mut self, now: Instant) -> bool {
        if !self.paused {
            return false;
        }
        self.paused = false;
        if let Some(countdown) = self.countdown() {
            countdown.since = Some(now);
        }
        true
    }

    /// GO then plays again a scene that was interrupted.
    pub fn stop(&mut self) {
        self.paused = false;
        if let Some(run) = self.run.take() {
            if !matches!(run.wait, Wait::Ended(_)) {
                self.next_scene = Some(run.scene);
            }
        }
    }

    fn countdown(&mut self) -> Option<&mut Countdown> {
        match &mut self.run.as_mut()?.wait {
            Wait::Timer(countdown) | Wait::Ended(Some(countdown)) => Some(countdown),
            _ => None,
        }
    }

    /// What is due now, one step at a time: call it until it returns `None`.
    pub fn next_step(&mut self, now: Instant) -> Option<Step> {
        if self.paused {
            return None;
        }
        loop {
            let run = self.run?;
            match run.wait {
                Wait::Start => {
                    self.wait_for(run.scene, 0, now);
                    return Some(Step::SceneStart { scene: run.scene });
                }
                Wait::Timer(countdown) if countdown.left(now).is_zero() => {
                    self.wait_for(run.scene, run.next + 1, now);
                    return Some(Step::Cue {
                        scene: run.scene,
                        cue: run.next,
                    });
                }
                Wait::Ended(Some(countdown)) if countdown.left(now).is_zero() => {
                    self.start(run.scene + 1);
                }
                _ => return None,
            }
        }
    }

    /// How long until `next_step` has something, if nothing else happens.
    pub fn due_in(&self, now: Instant) -> Option<Duration> {
        if self.paused {
            return None;
        }
        match self.run?.wait {
            Wait::Start => Some(Duration::ZERO),
            Wait::Timer(countdown) | Wait::Ended(Some(countdown)) => Some(countdown.left(now)),
            Wait::Go | Wait::Ended(None) => None,
        }
    }

    fn wait_for(&mut self, scene: usize, cue: usize, now: Instant) {
        let Some(current) = self.show.scenes.get(scene) else {
            self.run = None;
            return;
        };
        let wait = match current.cues.get(cue).map(|c| c.trigger) {
            Some(CueTrigger::Go) => Wait::Go,
            Some(CueTrigger::Follow { delay }) => Wait::Timer(Countdown::new(seconds(delay), now)),
            None => {
                let follows = self.live
                    && self
                        .show
                        .scenes
                        .get(scene + 1)
                        .is_some_and(|next| next.auto_follow);
                Wait::Ended(follows.then(|| Countdown::new(AUTO_FOLLOW_DELAY, now)))
            }
        };
        self.run = Some(Run {
            scene,
            next: cue,
            wait,
        });
    }

    pub fn go_action(&self) -> GoAction {
        if self.paused {
            return GoAction::None {
                reason: NoGo::Paused,
            };
        }
        match self.run.map(|run| run.wait) {
            Some(Wait::Go) => return GoAction::Cue,
            Some(Wait::Start | Wait::Timer(_)) => {
                return GoAction::None {
                    reason: NoGo::Running,
                }
            }
            Some(Wait::Ended(_)) | None => {}
        }
        if !self.live {
            return GoAction::None {
                reason: NoGo::NotLive,
            };
        }
        let next = match self.run {
            Some(_) => self.next_scene,
            None => Some(self.next_scene.unwrap_or(0)),
        };
        match next.and_then(|i| self.show.scenes.get(i)) {
            Some(scene) => GoAction::Scene {
                scene_id: scene.id.clone(),
            },
            None => GoAction::None {
                reason: NoGo::EndOfShow,
            },
        }
    }

    pub fn snapshot(&self, now: Instant) -> Snapshot {
        let scene_id = |i: usize| self.show.scenes.get(i).map(|s| s.id.clone());
        let ended = matches!(self.run.map(|r| r.wait), Some(Wait::Ended(_)));
        let waiting = match self.run.map(|r| r.wait) {
            Some(Wait::Go) => Some(Waiting::Go),
            Some(Wait::Timer(countdown)) if !countdown.total.is_zero() => Some(Waiting::Time {
                remaining_ms: countdown.left(now).as_millis() as u64,
                total_ms: countdown.total.as_millis() as u64,
            }),
            _ => None,
        };
        Snapshot {
            is_live: self.live,
            is_playing: self.run.is_some(),
            is_paused: self.paused,
            scene_ended: ended,
            current_scene_id: self.run.and_then(|r| scene_id(r.scene)),
            next_scene_id: self.next_scene.and_then(scene_id),
            cue_index: self.run.filter(|_| !ended).map(|r| r.next),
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
    fn scene(id: &str, auto_follow: bool, triggers: &[f64]) -> Scene {
        Scene {
            id: id.into(),
            name: id.to_uppercase(),
            auto_follow,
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
            .filter_map(|step| match step {
                Step::Cue { scene, cue } => Some((scene, cue)),
                Step::SceneStart { .. } => None,
            })
            .collect()
    }

    fn none(reason: NoGo) -> GoAction {
        GoAction::None { reason }
    }

    fn start(id: &str) -> GoAction {
        GoAction::Scene {
            scene_id: id.into(),
        }
    }

    #[test]
    fn go_plays_the_waiting_cue_and_those_that_follow_at_once() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", false, &[0.0, GO, 0.0, GO])]);
        r.play("a").unwrap();
        assert_eq!(r.next_step(t), Some(Step::SceneStart { scene: 0 }));
        assert_eq!(played(&mut r, t), [(0, 0)]);
        assert_eq!(r.snapshot(t).waiting, Some(Waiting::Go));
        assert_eq!(r.snapshot(t).cue_index, Some(1));
        assert_eq!(r.due_in(t), None);

        assert!(r.go(t));
        assert_eq!(played(&mut r, t), [(0, 1), (0, 2)]);
        assert!(r.go(t + GO_GUARD));
        assert_eq!(played(&mut r, t + GO_GUARD), [(0, 3)]);
        assert!(r.snapshot(t).scene_ended);
    }

    #[test]
    fn a_delay_counts_from_the_cue_before_it() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", false, &[0.0, 5.0])]);
        r.play("a").unwrap();
        assert_eq!(played(&mut r, t), [(0, 0)]);
        assert_eq!(r.due_in(t), Some(Duration::from_secs(5)));
        assert_eq!(r.go_action(), none(NoGo::Running));
        assert!(!r.go(t));

        let later = t + Duration::from_secs(4);
        assert_eq!(played(&mut r, later), []);
        assert_eq!(
            r.snapshot(later).waiting,
            Some(Waiting::Time {
                remaining_ms: 1000,
                total_ms: 5000
            })
        );
        assert_eq!(played(&mut r, t + Duration::from_secs(5)), [(0, 1)]);
    }

    #[test]
    fn a_pause_freezes_the_delay() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", false, &[2.0])]);
        r.play("a").unwrap();
        played(&mut r, t);
        assert!(r.pause(t + Duration::from_secs(1)));
        assert_eq!(played(&mut r, t + Duration::from_secs(60)), []);
        assert_eq!(r.due_in(t), None);
        assert_eq!(r.go_action(), none(NoGo::Paused));

        let resumed = t + Duration::from_secs(60);
        assert!(r.resume(resumed));
        assert_eq!(r.due_in(resumed), Some(Duration::from_secs(1)));
        assert_eq!(played(&mut r, resumed + Duration::from_secs(1)), [(0, 0)]);
    }

    #[test]
    fn go_does_nothing_while_paused() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", false, &[GO])]);
        r.play("a").unwrap();
        played(&mut r, t);
        r.pause(t);
        assert!(!r.go(t));
        r.resume(t);
        assert!(r.go(t));
        assert_eq!(played(&mut r, t), [(0, 0)]);
    }

    #[test]
    fn the_next_scene_follows_only_when_it_asks_for_it_and_live() {
        let t = Instant::now();
        let later = t + AUTO_FOLLOW_DELAY;
        let scenes = |follow| vec![scene("a", true, &[0.0]), scene("b", follow, &[0.0])];

        let mut r = runner(true, scenes(true));
        r.play("a").unwrap();
        assert_eq!(played(&mut r, t), [(0, 0)]);
        assert!(r.snapshot(t).scene_ended);
        assert_eq!(played(&mut r, later), [(1, 0)]);
        assert_eq!(r.snapshot(later).current_scene_id.as_deref(), Some("b"));

        for (live, follow) in [(true, false), (false, true)] {
            let mut r = runner(live, scenes(follow));
            r.play("a").unwrap();
            played(&mut r, t);
            assert_eq!(played(&mut r, later), []);
            assert_eq!(r.snapshot(later).current_scene_id.as_deref(), Some("a"));
        }
    }

    #[test]
    fn a_stop_cancels_the_scene_about_to_follow() {
        let t = Instant::now();
        let mut r = runner(
            true,
            vec![scene("a", true, &[0.0]), scene("b", true, &[0.0])],
        );
        r.play("a").unwrap();
        played(&mut r, t);
        r.stop();
        assert_eq!(played(&mut r, t + Duration::from_secs(1)), []);
        // Scene a was over: GO goes on with b.
        assert_eq!(r.go_action(), start("b"));
    }

    #[test]
    fn a_pause_holds_the_scene_about_to_follow() {
        let t = Instant::now();
        let later = t + Duration::from_secs(1);
        let mut r = runner(
            true,
            vec![scene("a", true, &[0.0]), scene("b", true, &[0.0])],
        );
        r.play("a").unwrap();
        played(&mut r, t);
        r.pause(t);
        assert_eq!(played(&mut r, later), []);
        r.resume(later);
        assert_eq!(played(&mut r, later + AUTO_FOLLOW_DELAY), [(1, 0)]);
    }

    #[test]
    fn go_runs_the_whole_show() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", false, &[GO]), scene("b", false, &[])]);
        assert_eq!(r.go_action(), start("a"));
        r.go(t);
        played(&mut r, t);
        assert_eq!(r.go_action(), GoAction::Cue);
        let t = t + GO_GUARD;
        r.go(t);
        assert_eq!(played(&mut r, t), [(0, 0)]);
        assert_eq!(r.go_action(), start("b"));
        let t = t + GO_GUARD;
        r.go(t);
        // A scene without cues is over at once.
        assert_eq!(played(&mut r, t), []);
        assert_eq!(r.go_action(), none(NoGo::EndOfShow));
        r.end_live();
        assert_eq!(r.go_action(), none(NoGo::NotLive));
    }

    #[test]
    fn after_a_stop_go_plays_the_interrupted_scene_again() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", false, &[GO]), scene("b", false, &[])]);
        r.play("a").unwrap();
        played(&mut r, t);
        r.stop();
        // A second stop (emergency stop, then the UI) changes nothing.
        r.stop();
        assert_eq!(r.go_action(), start("a"));
        assert!(!r.is_playing());
    }

    #[test]
    fn playing_another_scene_drops_the_first() {
        let t = Instant::now();
        let mut r = runner(
            true,
            vec![scene("a", false, &[1.0]), scene("b", false, &[2.0])],
        );
        r.play("a").unwrap();
        played(&mut r, t);
        r.play("b").unwrap();
        played(&mut r, t);
        assert_eq!(played(&mut r, t + Duration::from_secs(5)), [(1, 0)]);
        assert!(r.play("gone").is_err());
    }

    #[test]
    fn a_go_that_bounces_plays_one_cue() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", false, &[GO, GO, GO])]);
        assert!(r.go(t)); // Starts the scene.
        played(&mut r, t);
        let bounce = t + GO_GUARD - Duration::from_millis(1);
        assert!(!r.go(bounce));
        assert_eq!(played(&mut r, bounce), []);
        assert_eq!(r.go_action(), GoAction::Cue);
        assert!(r.go(t + GO_GUARD));
        assert_eq!(played(&mut r, t + GO_GUARD), [(0, 0)]);
    }

    #[test]
    fn a_go_that_did_nothing_does_not_hold_back_the_next() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", false, &[0.1, GO])]);
        r.play("a").unwrap();
        played(&mut r, t);
        assert!(!r.go(t + Duration::from_millis(90)));
        let due = t + Duration::from_millis(100);
        assert_eq!(played(&mut r, due), [(0, 0)]);
        assert!(r.go(due));
    }

    #[test]
    fn go_to_a_cue_waits_for_go_whatever_its_trigger() {
        let t = Instant::now();
        let mut r = runner(
            true,
            vec![scene("a", false, &[0.0, 3.0, 0.0]), scene("b", false, &[])],
        );
        r.go_to("a", 1).unwrap();
        assert_eq!(played(&mut r, t + Duration::from_secs(60)), []);
        assert_eq!(r.snapshot(t).waiting, Some(Waiting::Go));
        assert_eq!(r.position(), Some((0, 1)));
        assert!(r.go(t));
        assert_eq!(played(&mut r, t), [(0, 1), (0, 2)]);
        assert_eq!(r.go_action(), start("b"));

        // Back, also once the scene is over or while paused.
        r.pause(t);
        r.go_to("a", 0).unwrap();
        assert!(!r.is_paused());
        assert_eq!(r.go_action(), GoAction::Cue);
    }

    #[test]
    fn go_to_the_end_of_a_scene_leads_to_the_next_one() {
        let t = Instant::now();
        let mut r = runner(
            true,
            vec![scene("a", false, &[GO]), scene("b", true, &[0.0])],
        );
        r.go_to("a", 1).unwrap();
        // Even a scene that follows on its own: the operator decides.
        assert_eq!(played(&mut r, t + Duration::from_secs(1)), []);
        assert_eq!(r.go_action(), start("b"));
        assert!(r.snapshot(t).scene_ended);
    }

    #[test]
    fn go_to_refuses_what_is_not_there() {
        let mut r = runner(true, vec![scene("a", false, &[GO])]);
        r.play("a").unwrap();
        assert!(r.go_to("a", 2).is_err());
        assert!(r.go_to("gone", 0).is_err());
        assert!(r.is_playing());
        assert!(runner(false, vec![scene("a", false, &[GO])])
            .go_to("a", 0)
            .is_err());
    }

    #[test]
    fn a_wait_can_be_skipped_once() {
        let t = Instant::now();
        let mut r = runner(true, vec![scene("a", false, &[30.0, 30.0, GO])]);
        r.play("a").unwrap();
        played(&mut r, t);
        r.pause(t);
        assert!(!r.skip_wait("a", 0, t));
        r.resume(t);
        assert!(r.skip_wait("a", 0, t));
        assert_eq!(played(&mut r, t), [(0, 0)]);
        // The second click of a double click is for a cue already played.
        assert!(!r.skip_wait("a", 0, t));
        assert_eq!(played(&mut r, t), []);
        assert!(r.skip_wait("a", 1, t));
        assert_eq!(played(&mut r, t), [(0, 1)]);
        // A cue on GO is not a wait.
        assert!(!r.skip_wait("a", 2, t));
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
                { "id": "one", "autoFollow": false, "stopMedia": false, "cues": [
                    cue(json!([light("dawn", "p"), sound("rain", Some("rain"), "play"), video("red", "play")])),
                    cue(json!([light("broken", "deleted"), sound("wind", Some("wind"), "play"),
                               sound("lost", Some("deleted"), "play")])),
                    cue(json!([sound("x", Some("rain"), "pause"), video("y", "pause")])),
                    cue(json!([sound("x", None, "resume"), sound("x", Some("wind"), "stop"), video("y", "stop")])),
                ] },
                { "id": "two", "autoFollow": false, "stopMedia": false, "cues": [cue(json!([light("noon", "p")]))] },
                { "id": "three", "autoFollow": false, "stopMedia": true, "cues": [] },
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
        // The scene itself stops the media when it starts.
        assert_eq!(stage(&show, 2, 0), expect("noon", "", &[]));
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
                "id": "s", "name": "Scene", "autoFollow": true, "stopMedia": false,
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
