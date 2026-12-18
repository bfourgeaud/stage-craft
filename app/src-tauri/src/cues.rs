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
    pub auto_follow: bool,
    pub stop_media: bool,
    pub cues: Vec<Cue>,
}

#[derive(Deserialize, Clone, Debug)]
pub struct Cue {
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

// --- Playing it ---------------------------------------------------------------

/// Between the end of a scene and the one that follows it on its own, so that
/// the end shows.
const AUTO_FOLLOW_DELAY: Duration = Duration::from_millis(50);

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
        let scene = self
            .show
            .scenes
            .iter()
            .position(|s| s.id == scene_id)
            .ok_or("This scene is not in the show.")?;
        self.start(scene);
        Ok(())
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

    /// Returns false when GO has nothing to do.
    pub fn go(&mut self, now: Instant) -> bool {
        match self.go_action() {
            GoAction::Cue => {
                if let Some(run) = &mut self.run {
                    run.wait = Wait::Timer(Countdown::new(Duration::ZERO, now));
                }
                true
            }
            GoAction::Scene { scene_id } => self.play(&scene_id).is_ok(),
            GoAction::None { .. } => false,
        }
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
            auto_follow,
            stop_media: false,
            cues: triggers
                .iter()
                .map(|&t| Cue {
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
        assert!(r.go(t));
        assert_eq!(played(&mut r, t), [(0, 3)]);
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
        r.go(t);
        assert_eq!(played(&mut r, t), [(0, 0)]);
        assert_eq!(r.go_action(), start("b"));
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
