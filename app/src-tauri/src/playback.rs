//! The playback engine: plays the cues of `cues.rs` on the lights, the sounds
//! and the projection.
//!
//! Four rules keep it safe during a show:
//! - The `runner` lock is only held for instant work. Files are opened by the
//!   sound thread and events leave through the event thread, so GO, pause and
//!   stop never wait for a slow disk or for the UI.
//! - The sounds have their own thread: a file slow to open never holds back
//!   the lights or the next cue. The sounds still play in order.
//! - A stop moves the `epoch` on: a sound asked before it never starts after.
//! - A cue that fails is reported, and the show goes on.
//!
//! The position of the live is written to the disk at every cue
//! (`live_resume.rs`), by a thread of its own.
#![deny(clippy::unwrap_used, clippy::expect_used)]

use crate::audio::AudioHandler;
use crate::cues::{
    seconds, CueAction, Fade, MediaAction, Played, Position, ProjectionMode, Runner, Show, Snapshot,
};
use crate::dmx::{lock_or_recover, DmxManager};
use crate::levels::{self, Masters};
use crate::live_resume::{self, LivePosition, LiveSession};
use serde::Serialize;
use serde_json::{json, Value};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

// Same names as `Events` in `constants.ts`.
const STATE_EVENT: &str = "playback-state";
const ACTION_EVENT: &str = "playback-action";
const SHOW_MEDIA: &str = "show-media";
const PAUSE_MEDIA: &str = "pause-media";
const PLAY_MEDIA: &str = "play-media";
const STOP_MEDIA: &str = "stop-media";

const UNIVERSE_SIZE: usize = 512;

/// Seconds. How the stage goes to the state of the cue the operator jumps to.
const JUMP_FADE: f64 = 1.0;

/// A master on the move is written to the disk once it rests, or this often.
const MASTERS_SAVE_DELAY: Duration = Duration::from_millis(300);

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "kebab-case")]
enum Source {
    LightPreset,
    Audio,
    Video,
}

/// What the engine did, for the list of what is on stage
/// (`PlaybackActionEvent` in `playback-store.ts`).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
enum ActionEvent {
    Started {
        action_id: String,
        #[serde(rename = "type")]
        source: Source,
        label: String,
        media_id: Option<String>,
        preset_id: Option<String>,
        play_id: Option<u64>,
        volume: f32,
        paused: bool,
    },
    /// Without a media, everything of this type.
    Paused {
        #[serde(rename = "type")]
        source: Source,
        media_id: Option<String>,
        /// By a cue, and not with the whole show: only a cue, or the
        /// operator on this media, plays it again.
        by_cue: bool,
    },
    Resumed {
        #[serde(rename = "type")]
        source: Source,
        media_id: Option<String>,
        by_cue: bool,
    },
    /// Goes down to silence; `audio-ended` follows.
    FadingOut {
        #[serde(rename = "type")]
        source: Source,
        media_id: Option<String>,
    },
    Stopped {
        #[serde(rename = "type")]
        source: Source,
        media_id: Option<String>,
    },
    /// Everything stopped, lights out.
    Cleared,
    Failed {
        action_id: String,
        #[serde(rename = "type")]
        source: Source,
        scene_id: String,
        cue_index: usize,
        message: String,
    },
}

/// What the engine acts on. Replaced by a fake in the tests.
trait Stage: Send + Sync + 'static {
    fn lights(&self, universe: Vec<u8>, fade: Option<&Fade>);
    fn emit(&self, event: &str, payload: Value);
    fn masters(&self) -> Masters;
    /// Moves on at every `silence`; see `play_sound`.
    fn sound_generation(&self) -> u64;
    /// Opens and plays a file. Silent if every sound was stopped since
    /// `generation`. Returns the id of this playback.
    fn play_sound(
        &self,
        asset_id: &str,
        path: &str,
        volume: f32,
        looped: bool,
        fade: Option<&Fade>,
        generation: u64,
    ) -> Result<u64, String>;
    /// With the whole show. `None`: every sound.
    fn pause_sounds(&self, asset_id: Option<&str>);
    fn resume_sounds(&self);
    /// By a cue, until `release_sounds`. `None`: every sound.
    fn hold_sounds(&self, asset_id: Option<&str>, fade: Option<&Fade>);
    fn release_sounds(&self, asset_id: Option<&str>, fade: Option<&Fade>);
    /// By a cue. `None`: every sound.
    fn stop_sounds(&self, asset_id: Option<&str>, fade: Option<&Fade>);
    /// By a new scene: the fade-outs running go on.
    fn stop_remaining_sounds(&self);
    /// Cuts everything, also what is still being opened.
    fn silence(&self);
    /// The sounds of the stage, paused ones included, but not those fading out.
    fn sounds_on_stage(&self) -> Vec<String>;
    /// `None`: the live is over.
    fn save_position(&self, position: Option<&LivePosition>);
}

struct TauriStage(AppHandle);

impl Stage for TauriStage {
    fn lights(&self, universe: Vec<u8>, fade: Option<&Fade>) {
        let dmx = self.0.state::<DmxManager>();
        match fade {
            Some(fade) => dmx.begin_transition(
                universe,
                seconds(fade.duration).as_millis() as u64,
                fade.easing.clone(),
            ),
            None => dmx.set_universe(universe),
        }
    }

    fn emit(&self, event: &str, payload: Value) {
        if let Err(e) = self.0.emit(event, payload) {
            log::error!("[Playback] {} not sent: {}", event, e);
        }
    }

    fn masters(&self) -> Masters {
        levels::masters(&self.0)
    }

    fn sound_generation(&self) -> u64 {
        self.0.state::<AudioHandler>().stop_generation()
    }

    fn play_sound(
        &self,
        asset_id: &str,
        path: &str,
        volume: f32,
        looped: bool,
        fade: Option<&Fade>,
        generation: u64,
    ) -> Result<u64, String> {
        let asset_id = asset_id.to_string();
        self.0
            .state::<AudioHandler>()
            .play(asset_id, path, volume, looped, fade, generation)
    }

    fn pause_sounds(&self, asset_id: Option<&str>) {
        self.0.state::<AudioHandler>().pause_with_show(asset_id);
    }

    fn resume_sounds(&self) {
        self.0.state::<AudioHandler>().resume_with_show();
    }

    fn hold_sounds(&self, asset_id: Option<&str>, fade: Option<&Fade>) {
        self.0.state::<AudioHandler>().hold(asset_id, fade);
    }

    fn release_sounds(&self, asset_id: Option<&str>, fade: Option<&Fade>) {
        self.0.state::<AudioHandler>().release(asset_id, fade);
    }

    fn stop_sounds(&self, asset_id: Option<&str>, fade: Option<&Fade>) {
        self.0.state::<AudioHandler>().stop(asset_id, fade);
    }

    fn stop_remaining_sounds(&self) {
        self.0.state::<AudioHandler>().stop_remaining();
    }

    fn silence(&self) {
        self.0.state::<AudioHandler>().stop_all();
    }

    fn sounds_on_stage(&self) -> Vec<String> {
        self.0.state::<AudioHandler>().on_stage()
    }

    fn save_position(&self, position: Option<&LivePosition>) {
        live_resume::save(&self.0, position);
    }
}

struct PlaySound {
    action_id: String,
    label: String,
    asset_id: String,
    path: String,
    volume: f32,
    looped: bool,
    fade: Option<Fade>,
    scene_id: String,
    cue_index: usize,
}

enum SoundJob {
    Play(PlaySound),
    /// Jump to a cue: these sounds, held or not, and no other. Those already
    /// there go on; of the others, only the loops start.
    Restore(Vec<(PlaySound, bool)>),
    Pause(Option<String>, Option<Fade>),
    Resume(Option<String>, Option<Fade>),
    Stop(Option<String>, Option<Fade>),
    StopRemaining,
}

struct Shared {
    runner: Mutex<Runner>,
    /// Something changed: the engine thread looks at what is due.
    wake: Condvar,
    stage: Box<dyn Stage>,
    /// Incremented by every stop.
    epoch: AtomicU64,
    sounds: Mutex<Sender<(u64, SoundJob)>>,
    events: Mutex<Sender<(&'static str, Value)>>,
    last_show_id: AtomicU64,
    /// The action whose projection was shown last, unless a cue cleared it.
    projected: Mutex<Option<String>>,
    /// Of the live, for `live_resume.rs`.
    session: Mutex<Option<LiveSession>>,
    positions: Mutex<Sender<Kept>>,
    /// The last (scene, cue) sent to `positions`.
    last_position: Mutex<Option<(usize, usize)>>,
}

/// What `live_resume.rs` keeps on the disk.
enum Kept {
    /// `None`: the live is over.
    Position(Option<Box<LivePosition>>),
    /// They moved. Read when they are written.
    Masters,
}

impl Shared {
    fn send(&self, event: &'static str, payload: Value) {
        // Fails only if the event thread is gone, which ends with the app.
        let _ = lock_or_recover(&self.events).send((event, payload));
    }

    fn report(&self, event: &ActionEvent) {
        match serde_json::to_value(event) {
            Ok(payload) => self.send(ACTION_EVENT, payload),
            Err(e) => log::error!("[Playback] Event not sent: {}", e),
        }
    }

    fn report_state(&self, runner: &Runner) {
        match serde_json::to_value(runner.snapshot(Instant::now())) {
            Ok(payload) => self.send(STATE_EVENT, payload),
            Err(e) => log::error!("[Playback] State not sent: {}", e),
        }
        self.keep_position(runner);
    }

    /// After a Stop, the last position stays: where the show was interrupted.
    fn keep_position(&self, runner: &Runner) {
        let Some(Position { scene, cue }) = runner.position() else {
            return;
        };
        let mut last = lock_or_recover(&self.last_position);
        if *last == Some((scene, cue)) {
            return;
        }
        let Some(session) = lock_or_recover(&self.session).clone() else {
            return;
        };
        let Some(current) = runner.show().scenes.get(scene) else {
            return;
        };
        *last = Some((scene, cue));
        let position = LivePosition {
            session,
            scene_id: current.id.clone(),
            scene_name: current.name.clone(),
            cue_index: cue,
            cue_id: current.cues.get(cue).map(|c| c.id.clone()),
            masters: None,
            saved_at: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |d| d.as_millis() as u64),
        };
        let _ = lock_or_recover(&self.positions).send(Kept::Position(Some(Box::new(position))));
    }

    /// A live starts or ends: nothing to resume from the one before.
    fn set_session(&self, session: Option<LiveSession>) {
        *lock_or_recover(&self.session) = session;
        *lock_or_recover(&self.last_position) = None;
        let _ = lock_or_recover(&self.positions).send(Kept::Position(None));
    }

    fn set_projected(&self, action_id: Option<&str>) {
        *lock_or_recover(&self.projected) = action_id.map(Into::into);
    }

    fn sound(&self, job: SoundJob) {
        let epoch = self.epoch.load(Ordering::SeqCst);
        let _ = lock_or_recover(&self.sounds).send((epoch, job));
    }

    /// Identifies a projection, sent back in `media-ended`. In microseconds:
    /// never the id of a media played by hand, which the UI counts in ms.
    fn new_show_id(&self) -> u64 {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_micros() as u64);
        let last = self
            .last_show_id
            .fetch_max(now, Ordering::Relaxed)
            .max(now.saturating_sub(1));
        // Two cues in the same microsecond, or a clock set back.
        let id = now.max(last + 1);
        self.last_show_id.fetch_max(id, Ordering::Relaxed);
        id
    }

    // --- Steps of the engine thread ---

    fn perform(&self, runner: &Runner, at: Position) {
        let Some(scene) = runner.show().scenes.get(at.scene) else {
            return;
        };
        let Some(actions) = scene.cues.get(at.cue).map(|c| &c.actions) else {
            return;
        };
        log::info!("[Playback] Scene {}, cue {}", scene.id, at.cue + 1);
        if at.cue == 0 && scene.stop_media {
            self.sound(SoundJob::StopRemaining);
            self.send(STOP_MEDIA, json!({ "keepFades": true }));
            self.set_projected(None);
            self.report(&ActionEvent::Stopped {
                source: Source::Video,
                media_id: None,
            });
        }
        for action in actions {
            if let Err(failure) = self.act(runner.show(), action, &scene.id, at.cue) {
                self.fail(action_id(action), failure, &scene.id, at.cue);
            }
        }
    }

    fn fail(
        &self,
        action_id: &str,
        (source, message): (Source, String),
        scene_id: &str,
        cue_index: usize,
    ) {
        log::error!(
            "[Playback] Scene {}, cue {}: {}",
            scene_id,
            cue_index + 1,
            message
        );
        self.report(&ActionEvent::Failed {
            action_id: action_id.to_string(),
            source,
            scene_id: scene_id.to_string(),
            cue_index,
            message,
        });
    }

    /// One action of a cue. Never waits: the sounds are only queued.
    fn act(
        &self,
        show: &Show,
        action: &CueAction,
        scene_id: &str,
        cue_index: usize,
    ) -> Result<(), (Source, String)> {
        let media = |id: &str| show.media_assets.iter().find(|a| a.id == id);

        match action {
            CueAction::LightPreset {
                id,
                label,
                preset_id,
                transition,
            } => {
                let fail = |message: &str| (Source::LightPreset, message.to_string());
                let preset_id = preset_id
                    .as_ref()
                    .filter(|id| !id.is_empty())
                    .ok_or_else(|| fail("No light preset selected."))?;
                let preset = show
                    .presets
                    .iter()
                    .find(|p| &p.id == preset_id)
                    .ok_or_else(|| fail("Its light preset no longer exists."))?;
                let mut universe = vec![0; UNIVERSE_SIZE];
                for (&channel, &value) in &preset.universe {
                    if let Some(slot) = universe.get_mut(usize::from(channel)) {
                        *slot = value;
                    }
                }
                self.stage.lights(universe, transition.as_ref());
                self.report(&ActionEvent::Started {
                    action_id: id.clone(),
                    source: Source::LightPreset,
                    label: label.clone().unwrap_or_else(|| "Light".into()),
                    media_id: None,
                    preset_id: Some(preset_id.clone()),
                    play_id: None,
                    volume: 1.0,
                    paused: false,
                });
            }

            CueAction::Audio {
                id,
                label,
                asset_id,
                volume,
                looped,
                action,
                transition,
            } => {
                let fail = |message: &str| (Source::Audio, message.to_string());
                let asset_id = asset_id.as_ref().filter(|id| !id.is_empty());
                let asset = match asset_id {
                    Some(id) => Some(
                        media(id).ok_or_else(|| fail("Its sound is no longer in the project."))?,
                    ),
                    None => None,
                };
                let fade = transition.clone();
                self.sound(match action {
                    MediaAction::Play => {
                        let asset = asset.ok_or_else(|| fail("No sound selected."))?;
                        SoundJob::Play(PlaySound {
                            action_id: id.clone(),
                            label: label.clone().unwrap_or_else(|| asset.name.clone()),
                            asset_id: asset.id.clone(),
                            path: asset.url.clone(),
                            volume: *volume,
                            looped: *looped,
                            fade,
                            scene_id: scene_id.to_string(),
                            cue_index,
                        })
                    }
                    MediaAction::Pause => SoundJob::Pause(asset_id.cloned(), fade),
                    MediaAction::Resume => SoundJob::Resume(asset_id.cloned(), fade),
                    MediaAction::Stop => SoundJob::Stop(asset_id.cloned(), fade),
                });
            }

            CueAction::Video {
                id,
                label,
                mode,
                asset_id,
                color,
                volume,
                looped,
                action,
                transition,
            } => match action {
                MediaAction::Play => {
                    let fail = |message: &str| (Source::Video, message.to_string());
                    let is_video = *mode == ProjectionMode::Video;
                    let (asset, media_id, name) = if *mode == ProjectionMode::Color {
                        let color = color.as_deref().unwrap_or("#000000");
                        let asset = json!({ "type": "color", "value": color });
                        (asset, None, format!("Colour {color}"))
                    } else {
                        let asset_id = asset_id
                            .as_ref()
                            .filter(|id| !id.is_empty())
                            .ok_or_else(|| fail("No media selected."))?;
                        let asset = media(asset_id)
                            .ok_or_else(|| fail("Its media is no longer in the project."))?;
                        (json!(asset), Some(asset.id.clone()), asset.name.clone())
                    };
                    let play_id = self.new_show_id();
                    self.set_projected(Some(id));
                    self.send(
                        SHOW_MEDIA,
                        json!({
                            "asset": asset,
                            "fadeIn": transition,
                            "loop": is_video && *looped,
                            "volume": if is_video { volume * f32::from(self.stage.masters().sound) / 100.0 } else { 0.0 },
                            "timestamp": play_id,
                        }),
                    );
                    self.report(&ActionEvent::Started {
                        action_id: id.clone(),
                        source: Source::Video,
                        label: label.clone().unwrap_or(name),
                        media_id,
                        preset_id: None,
                        play_id: Some(play_id),
                        volume: if is_video { *volume } else { 1.0 },
                        paused: false,
                    });
                }
                MediaAction::Pause => {
                    self.send(PAUSE_MEDIA, json!({ "byCue": true }));
                    self.report(&ActionEvent::Paused {
                        source: Source::Video,
                        media_id: None,
                        by_cue: true,
                    });
                }
                MediaAction::Resume => {
                    self.send(PLAY_MEDIA, json!({ "byCue": true }));
                    self.report(&ActionEvent::Resumed {
                        source: Source::Video,
                        media_id: None,
                        by_cue: true,
                    });
                }
                MediaAction::Stop => {
                    self.send(STOP_MEDIA, json!({ "fadeOut": transition }));
                    self.set_projected(None);
                    self.report(&ActionEvent::Stopped {
                        source: Source::Video,
                        media_id: None,
                    });
                }
            },
        }
        Ok(())
    }

    /// Puts the stage as the cues before this one leave it. Never waits. With
    /// `plays`, the cue plays right after: the lights and the projection it sets
    /// itself are left to it, so that it fades in from what is on stage now.
    fn restore_stage(&self, show: &Show, at: Position, plays: bool) {
        let fade = Fade {
            duration: JUMP_FADE,
            easing: "linear".into(),
        };
        let state = show.stage_before(at.scene, at.cue);
        let after = plays.then(|| show.stage_before(at.scene, at.cue + 1));
        let same = |a: &Option<Played>, b: &Option<Played>| {
            a.as_ref().map(|p| action_id(p.action)) == b.as_ref().map(|p| action_id(p.action))
        };
        let sets_light = after
            .as_ref()
            .is_some_and(|after| !same(&state.light, &after.light));
        let sets_projection = after
            .as_ref()
            .is_some_and(|after| !same(&state.projection, &after.projection));
        let scene_id = |p: &Played| {
            show.scenes
                .get(p.scene)
                .map_or_else(String::new, |s| s.id.clone())
        };
        let replay = |played: Played| {
            let mut action = played.action.clone();
            match &mut action {
                CueAction::LightPreset { transition, .. }
                | CueAction::Audio { transition, .. }
                | CueAction::Video { transition, .. } => *transition = Some(fade.clone()),
            }
            let scene_id = scene_id(&played);
            if let Err(failure) = self.act(show, &action, &scene_id, played.cue) {
                self.fail(action_id(&action), failure, &scene_id, played.cue);
            }
        };

        match state.light {
            _ if sets_light => {}
            Some(light) => replay(light),
            None => {
                self.stage.lights(vec![0; UNIVERSE_SIZE], Some(&fade));
                self.report(&ActionEvent::Stopped {
                    source: Source::LightPreset,
                    media_id: None,
                });
            }
        }

        // A video that plays once does not start again, but one still on
        // screen goes on; so does a loop, rather than from its beginning.
        let is_video = |p: &Played| {
            matches!(
                p.action,
                CueAction::Video {
                    mode: ProjectionMode::Video,
                    ..
                }
            )
        };
        let on_screen = lock_or_recover(&self.projected).clone();
        match state.projection {
            _ if sets_projection => {}
            Some(p) if is_video(&p) && on_screen.as_deref() == Some(action_id(p.action)) => {
                let payload = json!({ "byCue": true });
                let (event, report) = if p.held {
                    let report = ActionEvent::Paused {
                        source: Source::Video,
                        media_id: None,
                        by_cue: true,
                    };
                    (PAUSE_MEDIA, report)
                } else {
                    let report = ActionEvent::Resumed {
                        source: Source::Video,
                        media_id: None,
                        by_cue: true,
                    };
                    (PLAY_MEDIA, report)
                };
                self.send(event, payload);
                self.report(&report);
            }
            Some(p) if !is_video(&p) || is_looped(p.action) => replay(p),
            _ => {
                self.send(STOP_MEDIA, json!({ "fadeOut": fade }));
                self.set_projected(None);
                self.report(&ActionEvent::Stopped {
                    source: Source::Video,
                    media_id: None,
                });
            }
        }

        let sounds = state.sounds.iter().filter_map(|p| {
            let asset = show
                .media_assets
                .iter()
                .find(|a| Some(&a.id) == p.asset_id())?;
            let CueAction::Audio {
                id, label, volume, ..
            } = p.action
            else {
                return None;
            };
            let sound = PlaySound {
                action_id: id.clone(),
                label: label.clone().unwrap_or_else(|| asset.name.clone()),
                asset_id: asset.id.clone(),
                path: asset.url.clone(),
                volume: *volume,
                looped: is_looped(p.action),
                fade: Some(fade.clone()),
                scene_id: scene_id(p),
                cue_index: p.cue,
            };
            Some((sound, p.held))
        });
        self.sound(SoundJob::Restore(sounds.collect()));
    }

    // --- Sound thread ---

    fn run_sound(&self, epoch: u64, job: SoundJob) {
        // Read before the epoch: a stop after this line changes it, and
        // `play_sound` then stays silent.
        let generation = self.stage.sound_generation();
        if epoch != self.epoch.load(Ordering::SeqCst) {
            return; // Stopped since.
        }
        match job {
            SoundJob::Restore(sounds) => {
                let fade = Fade {
                    duration: JUMP_FADE,
                    easing: "linear".into(),
                };
                let on_stage = self.stage.sounds_on_stage();
                for asset_id in &on_stage {
                    if !sounds.iter().any(|(s, _)| &s.asset_id == asset_id) {
                        let stop = SoundJob::Stop(Some(asset_id.clone()), Some(fade.clone()));
                        self.run_sound(epoch, stop);
                    }
                }
                for (sound, held) in sounds {
                    let asset_id = Some(sound.asset_id.clone());
                    if on_stage.contains(&sound.asset_id) {
                        let change = if held {
                            SoundJob::Pause(asset_id, Some(fade.clone()))
                        } else {
                            SoundJob::Resume(asset_id, Some(fade.clone()))
                        };
                        self.run_sound(epoch, change);
                    } else if sound.looped {
                        self.run_sound(epoch, SoundJob::Play(sound));
                        if held {
                            // At once: its fade-in has not been heard yet.
                            self.run_sound(epoch, SoundJob::Pause(asset_id, None));
                        }
                    }
                }
            }
            SoundJob::Play(PlaySound {
                action_id,
                label,
                asset_id,
                path,
                volume,
                looped,
                fade,
                scene_id,
                cue_index,
            }) => {
                let fade = fade.as_ref();
                let played = self
                    .stage
                    .play_sound(&asset_id, &path, volume, looped, fade, generation);
                let play_id = match played {
                    Ok(play_id) => play_id,
                    Err(message) => {
                        self.fail(&action_id, (Source::Audio, message), &scene_id, cue_index);
                        return;
                    }
                };
                // Paused while the file was being opened. Under the lock, so a
                // pause or a resume comes either before or after, never between.
                let runner = lock_or_recover(&self.runner);
                let paused = runner.is_paused();
                if paused {
                    self.stage.pause_sounds(Some(&asset_id));
                }
                self.report(&ActionEvent::Started {
                    action_id,
                    source: Source::Audio,
                    label,
                    media_id: Some(asset_id),
                    preset_id: None,
                    play_id: Some(play_id),
                    volume,
                    paused,
                });
            }
            SoundJob::Pause(asset_id, fade) => {
                self.stage.hold_sounds(asset_id.as_deref(), fade.as_ref());
                self.report(&ActionEvent::Paused {
                    source: Source::Audio,
                    media_id: asset_id,
                    by_cue: true,
                });
            }
            SoundJob::Resume(asset_id, fade) => {
                self.stage
                    .release_sounds(asset_id.as_deref(), fade.as_ref());
                self.report(&ActionEvent::Resumed {
                    source: Source::Audio,
                    media_id: asset_id,
                    by_cue: true,
                });
            }
            // `audio-ended` takes each sound off the list when it is over.
            SoundJob::Stop(asset_id, fade) => {
                self.stage.stop_sounds(asset_id.as_deref(), fade.as_ref());
                self.report(&ActionEvent::FadingOut {
                    source: Source::Audio,
                    media_id: asset_id,
                });
            }
            SoundJob::StopRemaining => self.stage.stop_remaining_sounds(),
        }
    }
}

fn action_id(action: &CueAction) -> &str {
    match action {
        CueAction::LightPreset { id, .. }
        | CueAction::Audio { id, .. }
        | CueAction::Video { id, .. } => id,
    }
}

fn is_looped(action: &CueAction) -> bool {
    match action {
        CueAction::Audio { looped, .. } | CueAction::Video { looped, .. } => *looped,
        CueAction::LightPreset { .. } => false,
    }
}

/// A panic in one step must not end the thread: the next GO still works.
fn guarded(what: &str, work: impl FnOnce()) {
    if catch_unwind(AssertUnwindSafe(work)).is_err() {
        log::error!("[Playback] {} failed unexpectedly, the show goes on", what);
    }
}

fn run_engine(shared: &Shared) {
    let mut runner = lock_or_recover(&shared.runner);
    loop {
        // The runner has already moved on when a step is returned: a step that
        // panics is skipped, not played again for ever.
        if let Some(step) = runner.next_step(Instant::now()) {
            guarded("A cue", || shared.perform(&runner, step));
            shared.report_state(&runner);
            continue;
        }
        runner = match runner.due_in(Instant::now()) {
            Some(wait) => {
                shared
                    .wake
                    .wait_timeout(runner, wait)
                    .unwrap_or_else(PoisonError::into_inner)
                    .0
            }
            None => shared
                .wake
                .wait(runner)
                .unwrap_or_else(PoisonError::into_inner),
        };
    }
}

fn run_sounds(shared: &Shared, jobs: Receiver<(u64, SoundJob)>) {
    for (epoch, job) in jobs {
        guarded("A sound", || shared.run_sound(epoch, job));
    }
}

fn run_events(shared: &Shared, events: Receiver<(&'static str, Value)>) {
    for (event, payload) in events {
        guarded("An event", || shared.stage.emit(event, payload));
    }
}

/// Only the last position matters: a slow disk skips those in between.
fn run_positions(shared: &Shared, kept: Receiver<Kept>) {
    let mut position: Option<Box<LivePosition>> = None;
    while let Ok(mut news) = kept.recv() {
        let until = Instant::now() + MASTERS_SAVE_DELAY;
        let mut moved_on = false;
        loop {
            if let Kept::Position(at) = news {
                position = at;
                moved_on = true;
            }
            // A cue is written at once, a fader once it rests.
            let next = if moved_on {
                kept.try_recv().ok()
            } else {
                let left = until.saturating_duration_since(Instant::now());
                kept.recv_timeout(left).ok()
            };
            match next {
                Some(next) => news = next,
                None => break,
            }
        }
        let masters = Some(shared.stage.masters());
        let before = position.as_mut().map(|p| {
            let before = p.masters;
            p.masters = masters;
            before
        });
        if !moved_on && before.is_none_or(|before| before == masters) {
            continue; // Not live, or back where they were.
        }
        guarded("The live position", || {
            shared.stage.save_position(position.as_deref());
        });
    }
}

pub struct PlaybackEngine {
    shared: Arc<Shared>,
}

impl PlaybackEngine {
    pub fn start(app: AppHandle) -> Result<Self, std::io::Error> {
        Self::with_stage(Box::new(TauriStage(app)))
    }

    fn with_stage(stage: Box<dyn Stage>) -> Result<Self, std::io::Error> {
        let (sounds, sound_jobs) = channel();
        let (events, outgoing) = channel();
        let (positions, saved_positions) = channel();
        let shared = Arc::new(Shared {
            runner: Mutex::new(Runner::default()),
            wake: Condvar::new(),
            stage,
            epoch: AtomicU64::new(0),
            sounds: Mutex::new(sounds),
            events: Mutex::new(events),
            last_show_id: AtomicU64::new(0),
            projected: Mutex::new(None),
            session: Mutex::new(None),
            positions: Mutex::new(positions),
            last_position: Mutex::new(None),
        });

        let thread = |name: &str| std::thread::Builder::new().name(name.into());
        let s = Arc::clone(&shared);
        thread("playback-engine").spawn(move || run_engine(&s))?;
        let s = Arc::clone(&shared);
        thread("playback-sounds").spawn(move || run_sounds(&s, sound_jobs))?;
        let s = Arc::clone(&shared);
        thread("playback-events").spawn(move || run_events(&s, outgoing))?;
        let s = Arc::clone(&shared);
        thread("playback-position").spawn(move || run_positions(&s, saved_positions))?;
        Ok(Self { shared })
    }

    /// Changes the state of the show, tells the UI, and wakes the engine.
    fn change<T>(&self, change: impl FnOnce(&mut Runner) -> T) -> T {
        let mut runner = lock_or_recover(&self.shared.runner);
        let result = change(&mut runner);
        self.shared.report_state(&runner);
        self.shared.wake.notify_all();
        result
    }

    fn go_live(&self, show: Show, session: Option<LiveSession>) {
        self.change(|runner| {
            self.shared.set_session(session);
            runner.load(show, true);
            runner.guard_go(Instant::now());
        });
    }

    pub fn is_live(&self) -> bool {
        self.snapshot().is_live
    }

    /// `show`: the project to play from, outside a live.
    fn play(&self, scene_id: &str, show: Option<Show>) -> Result<(), String> {
        self.change(|runner| {
            // What was paused with the show must not stay so behind the scene.
            self.unpause(runner);
            if let Some(show) = show {
                runner.load(show, false);
            }
            runner.guard_go(Instant::now());
            runner.play(scene_id)
        })
    }

    pub fn go(&self) {
        if !self.change(|runner| runner.go(Instant::now())) {
            log::info!("[Playback] GO ignored: nothing to do, or pressed twice");
        }
    }

    /// The stage goes to what it is just before this cue, which then plays at
    /// once (`play`) or waits for GO.
    fn go_to(&self, scene_id: &str, cue: usize, play: bool) -> Result<(), String> {
        self.change(|runner| {
            let was_paused = runner.is_paused();
            let at = runner.go_to(scene_id, cue, play)?;
            runner.guard_go(Instant::now());
            if was_paused {
                self.resume_stage();
            }
            let plays = runner.due_in(Instant::now()).is_some();
            self.shared.restore_stage(runner.show(), at, plays);
            log::info!("[Playback] Gone to scene {}, cue {}", scene_id, cue + 1);
            Ok(())
        })
    }

    fn skip_wait(&self, scene_id: &str, cue: usize) {
        self.change(|runner| runner.skip_wait(scene_id, cue));
    }

    /// Plays now the cue that counts down, if there is one.
    pub fn skip_current_wait(&self) {
        self.change(|runner| {
            if let Some(next) = runner.snapshot(Instant::now()).next {
                runner.skip_wait(&next.scene_id, next.cue_index);
            }
        });
    }

    fn pause(&self) {
        self.change(|runner| self.pause_stage(runner));
    }

    fn pause_stage(&self, runner: &mut Runner) {
        if runner.pause(Instant::now()) {
            self.shared.stage.pause_sounds(None);
            self.shared.send(PAUSE_MEDIA, Value::Null);
            for source in [Source::Audio, Source::Video] {
                self.shared.report(&ActionEvent::Paused {
                    source,
                    media_id: None,
                    by_cue: false,
                });
            }
        }
    }

    pub fn toggle_pause(&self) {
        self.change(|runner| {
            if runner.is_paused() {
                self.unpause(runner);
            } else {
                self.pause_stage(runner);
            }
        });
    }

    /// Kept with the position, to find them again after a crash. Never waits
    /// for the engine: called from the main thread.
    pub fn masters_changed(&self) {
        let _ = lock_or_recover(&self.shared.positions).send(Kept::Masters);
    }

    fn resume(&self) {
        self.change(|runner| self.unpause(runner));
    }

    fn unpause(&self, runner: &mut Runner) {
        if runner.resume(Instant::now()) {
            self.resume_stage();
        }
    }

    fn resume_stage(&self) {
        self.shared.stage.resume_sounds();
        self.shared.send(PLAY_MEDIA, Value::Null);
        for source in [Source::Audio, Source::Video] {
            self.shared.report(&ActionEvent::Resumed {
                source,
                media_id: None,
                by_cue: false,
            });
        }
    }

    fn clear_stage(&self, runner: &mut Runner) {
        runner.stop();
        runner.guard_go(Instant::now());
        self.shared.set_projected(None);
        // Before the sounds: one being opened sees it, or sees the stop.
        self.shared.epoch.fetch_add(1, Ordering::SeqCst);
        self.shared.stage.silence();
        self.shared.send(STOP_MEDIA, Value::Null);
        // Lights out as a state, not as the blackout override: the next scene
        // played lights the stage normally.
        self.shared.stage.lights(vec![0; UNIVERSE_SIZE], None);
        self.shared.report(&ActionEvent::Cleared);
    }

    fn stop(&self) {
        self.change(|runner| self.clear_stage(runner));
        log::info!("[Playback] Stopped");
    }

    fn end_live(&self) {
        self.change(|runner| {
            self.clear_stage(runner);
            runner.end_live();
            self.shared.set_session(None);
        });
    }

    /// Part of the emergency stop: no cue plays after it. The caller has
    /// already cut the lights and the sounds, without waiting for this lock.
    pub fn abort(&self) {
        self.change(|runner| {
            if runner.is_playing() {
                self.clear_stage(runner);
            }
        });
    }

    fn snapshot(&self) -> Snapshot {
        lock_or_recover(&self.shared.runner).snapshot(Instant::now())
    }
}

// --- Commands -------------------------------------------------------------------
// `async`: a synchronous command runs on the main thread, which must never wait
// for the engine.

/// The live starts: GO plays the first cue.
#[tauri::command(async)]
pub fn playback_go_live(
    show: Show,
    session: Option<LiveSession>,
    engine: State<'_, PlaybackEngine>,
    app: AppHandle,
) {
    // Full light whatever the last live: `live-resume.ts` then sets its own.
    levels::set_light(&app, 100);
    levels::emit(&app);
    engine.go_live(show, session);
}

/// Goes to a cue, forward or back: the stage as the cues before it leave it,
/// then the cue plays (`play`) or waits for GO.
#[tauri::command(async)]
pub fn playback_go_to(
    scene_id: String,
    cue_index: usize,
    play: bool,
    engine: State<'_, PlaybackEngine>,
) -> Result<(), String> {
    engine.go_to(&scene_id, cue_index, play)
}

/// Plays now the cue that counts down, if it still does.
#[tauri::command(async)]
pub fn playback_skip_wait(scene_id: String, cue_index: usize, engine: State<'_, PlaybackEngine>) {
    engine.skip_wait(&scene_id, cue_index);
}

#[tauri::command(async)]
pub fn playback_play(
    scene_id: String,
    show: Option<Show>,
    engine: State<'_, PlaybackEngine>,
) -> Result<(), String> {
    engine.play(&scene_id, show)
}

#[tauri::command(async)]
pub fn playback_go(engine: State<'_, PlaybackEngine>) {
    engine.go();
}

#[tauri::command(async)]
pub fn playback_pause(engine: State<'_, PlaybackEngine>) {
    engine.pause();
}

#[tauri::command(async)]
pub fn playback_resume(engine: State<'_, PlaybackEngine>) {
    engine.resume();
}

#[tauri::command(async)]
pub fn playback_stop(engine: State<'_, PlaybackEngine>) {
    engine.stop();
}

#[tauri::command(async)]
pub fn playback_end_live(engine: State<'_, PlaybackEngine>) {
    engine.end_live();
}

/// For a UI that just (re)loaded: the show may be running.
#[tauri::command(async)]
pub fn get_playback_state(engine: State<'_, PlaybackEngine>) -> Snapshot {
    engine.snapshot()
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::cues::GO_GUARD;
    use std::time::Duration;

    /// Writes down what it is asked, in order.
    #[derive(Default)]
    struct Log {
        calls: Mutex<Vec<String>>,
        generation: AtomicU64,
        sound_master: AtomicU64,
        plays: AtomicU64,
        on_stage: Mutex<Vec<String>>,
        positions: Mutex<Vec<Option<(String, usize)>>>,
        /// `play_sound` waits while this lock is held: a slow file.
        slow_file: Mutex<()>,
    }

    struct FakeStage(Arc<Log>);

    impl FakeStage {
        fn note(&self, call: String) {
            self.0.calls.lock().unwrap().push(call);
        }
    }

    impl Stage for FakeStage {
        fn lights(&self, universe: Vec<u8>, fade: Option<&Fade>) {
            self.note(format!("lights {}{}", universe[0], within(fade)));
        }
        fn emit(&self, event: &str, payload: Value) {
            match event {
                STATE_EVENT => {}
                ACTION_EVENT => self.note(format!("ui {}", payload["kind"].as_str().unwrap())),
                STOP_MEDIA if payload["fadeOut"].is_object() => {
                    self.note(format!("{event} in {}s", payload["fadeOut"]["duration"]));
                }
                _ => self.note(event.to_string()),
            }
        }
        fn masters(&self) -> Masters {
            Masters {
                light: 100,
                sound: self.0.sound_master.load(Ordering::SeqCst) as u8,
            }
        }
        fn sound_generation(&self) -> u64 {
            self.0.generation.load(Ordering::SeqCst)
        }
        fn play_sound(
            &self,
            asset_id: &str,
            path: &str,
            _volume: f32,
            _looped: bool,
            fade: Option<&Fade>,
            generation: u64,
        ) -> Result<u64, String> {
            self.note(format!("open {asset_id}"));
            drop(self.0.slow_file.lock().unwrap());
            if path == "missing" {
                return Err("File not found".into());
            }
            let id = self.0.plays.fetch_add(1, Ordering::SeqCst) + 1;
            if generation == self.sound_generation() {
                self.note(format!("play {asset_id}{}", within(fade)));
            }
            Ok(id)
        }
        fn pause_sounds(&self, asset_id: Option<&str>) {
            self.note(format!("pause {}", asset_id.unwrap_or("all")));
        }
        fn resume_sounds(&self) {
            self.note("resume all".into());
        }
        fn hold_sounds(&self, asset_id: Option<&str>, fade: Option<&Fade>) {
            self.note(format!(
                "hold {}{}",
                asset_id.unwrap_or("all"),
                within(fade)
            ));
        }
        fn release_sounds(&self, asset_id: Option<&str>, fade: Option<&Fade>) {
            self.note(format!(
                "release {}{}",
                asset_id.unwrap_or("all"),
                within(fade)
            ));
        }
        fn stop_sounds(&self, asset_id: Option<&str>, fade: Option<&Fade>) {
            self.note(format!(
                "stop {}{}",
                asset_id.unwrap_or("all"),
                within(fade)
            ));
        }
        fn stop_remaining_sounds(&self) {
            self.note("stop remaining".into());
        }
        fn silence(&self) {
            self.0.generation.fetch_add(1, Ordering::SeqCst);
            self.note("silence".into());
        }
        fn sounds_on_stage(&self) -> Vec<String> {
            self.0.on_stage.lock().unwrap().clone()
        }
        fn save_position(&self, position: Option<&LivePosition>) {
            let position = position.map(|p| (p.scene_name.clone(), p.cue_index));
            self.0.positions.lock().unwrap().push(position);
        }
    }

    fn within(fade: Option<&Fade>) -> String {
        fade.map_or(String::new(), |f| format!(" in {}s", f.duration))
    }

    fn engine() -> (PlaybackEngine, Arc<Log>) {
        let log = Arc::new(Log::default());
        let engine = PlaybackEngine::with_stage(Box::new(FakeStage(Arc::clone(&log)))).unwrap();
        (engine, log)
    }

    /// Like a person: not right after the last one.
    fn press_go(engine: &PlaybackEngine) {
        std::thread::sleep(GO_GUARD);
        engine.go();
    }

    fn go_live(engine: &PlaybackEngine, show: Show) {
        let session = LiveSession {
            project_path: None,
            project_id: "p".into(),
            project_name: "Show".into(),
            dmx_port: None,
            dmx_mode: None,
        };
        engine.go_live(show, Some(session));
    }

    /// Waits for the engine threads to do it.
    fn wait_for(log: &Log, call: &str) {
        for _ in 0..500 {
            if log.calls.lock().unwrap().iter().any(|c| c == call) {
                return;
            }
            std::thread::sleep(Duration::from_millis(4));
        }
        panic!("no {call:?} in {:?}", log.calls.lock().unwrap());
    }

    /// Long enough for the threads to do something they should not.
    fn settle() {
        std::thread::sleep(Duration::from_millis(80));
    }

    fn has(log: &Log, call: &str) -> bool {
        log.calls.lock().unwrap().iter().any(|c| c == call)
    }

    fn light() -> Value {
        json!({ "type": "light-preset", "id": "light", "presetId": "full",
                "transition": { "duration": 2, "easing": "linear" } })
    }

    fn sound(asset: &str, action: &str) -> Value {
        json!({ "type": "audio", "id": asset, "assetId": asset, "volume": 1,
                "loop": false, "action": action })
    }

    fn image() -> Value {
        json!({ "type": "video", "id": "image", "mode": "image", "assetId": "image",
                "volume": 1, "loop": false, "action": "play" })
    }

    fn follow(actions: &[Value]) -> Value {
        json!({ "id": "f", "trigger": { "type": "follow", "delay": 0 }, "actions": actions })
    }

    fn go(actions: &[Value]) -> Value {
        json!({ "id": "g", "trigger": { "type": "go" }, "actions": actions })
    }

    fn show(stop_media: bool, cues: &[Value]) -> Show {
        let media = |id: &str, kind: &str, url: &str| json!({ "id": id, "name": id, "type": kind, "source": "local", "url": url });
        serde_json::from_value(json!({
            "scenes": [{ "id": "s", "name": "Scene", "stopMedia": stop_media, "cues": cues }],
            "presets": [{ "id": "full", "universe": { "0": 255 } }],
            "mediaAssets": [
                media("rain", "audio", "rain.wav"),
                media("gone", "audio", "missing"),
                media("image", "image", "image.png"),
            ],
        }))
        .unwrap()
    }

    #[test]
    fn plays_the_lights_the_sounds_and_the_projection_of_a_cue() {
        let (engine, log) = engine();
        go_live(
            &engine,
            show(true, &[go(&[light(), sound("rain", "play"), image()])]),
        );
        settle();
        assert!(!has(&log, "stop remaining"));

        press_go(&engine);
        wait_for(&log, "stop remaining");
        wait_for(&log, "lights 255 in 2s");
        wait_for(&log, "play rain");
        wait_for(&log, "show-media");
        assert!(engine.snapshot().has_ended);
    }

    #[test]
    fn every_fade_of_the_sounds_and_the_projection_is_applied() {
        let (engine, log) = engine();
        let with_fade = |mut action: Value| {
            action["transition"] = json!({ "duration": 3.0, "easing": "linear" });
            action
        };
        let mut clear = image();
        clear["action"] = "stop".into();
        go_live(
            &engine,
            show(
                false,
                &[
                    follow(&[with_fade(sound("rain", "play"))]),
                    follow(&[with_fade(sound("rain", "pause"))]),
                    follow(&[with_fade(sound("rain", "resume"))]),
                    follow(&[with_fade(sound("rain", "stop")), with_fade(clear)]),
                ],
            ),
        );
        press_go(&engine);
        for call in [
            "play rain in 3s",
            "hold rain in 3s",
            "release rain in 3s",
            "stop rain in 3s",
            "stop-media in 3.0s",
        ] {
            wait_for(&log, call);
        }
    }

    #[test]
    fn a_failed_cue_is_reported_and_the_show_goes_on() {
        let (engine, log) = engine();
        let no_preset = json!({ "type": "light-preset", "id": "x", "presetId": "deleted" });
        go_live(
            &engine,
            show(
                false,
                &[follow(&[no_preset, sound("gone", "play"), image()])],
            ),
        );
        press_go(&engine);
        wait_for(&log, "show-media");
        settle();
        let failures = log.calls.lock().unwrap();
        assert_eq!(failures.iter().filter(|c| *c == "ui failed").count(), 2);
    }

    #[test]
    fn a_slow_sound_file_holds_back_neither_the_lights_nor_go() {
        let (engine, log) = engine();
        let slow = log.slow_file.lock().unwrap();
        go_live(
            &engine,
            show(false, &[follow(&[sound("rain", "play")]), go(&[light()])]),
        );
        press_go(&engine);
        wait_for(&log, "open rain");
        press_go(&engine);
        wait_for(&log, "lights 255 in 2s");
        assert!(!has(&log, "play rain"));
        drop(slow);
        wait_for(&log, "play rain");
    }

    #[test]
    fn a_sound_being_opened_does_not_start_after_a_stop() {
        let (engine, log) = engine();
        let slow = log.slow_file.lock().unwrap();
        go_live(
            &engine,
            show(
                false,
                &[follow(&[sound("rain", "play"), sound("rain", "play")])],
            ),
        );
        press_go(&engine);
        wait_for(&log, "open rain");
        engine.stop();
        drop(slow);
        settle();
        assert!(!has(&log, "play rain"));
        assert!(has(&log, "lights 0"));
        // The second one was still in the queue: never even opened.
        let calls = log.calls.lock().unwrap();
        assert_eq!(calls.iter().filter(|c| *c == "open rain").count(), 1);
    }

    #[test]
    fn a_sound_opened_during_a_pause_waits_for_resume() {
        let (engine, log) = engine();
        let slow = log.slow_file.lock().unwrap();
        go_live(&engine, show(false, &[follow(&[sound("rain", "play")])]));
        press_go(&engine);
        wait_for(&log, "open rain");
        engine.pause();
        drop(slow);
        wait_for(&log, "pause rain");
        engine.resume();
        assert!(has(&log, "resume all"));
    }

    /// The scene stops every sound, then plays one: the stop must not silence it.
    #[test]
    fn stop_media_does_not_silence_the_first_cue() {
        let (engine, log) = engine();
        go_live(&engine, show(true, &[follow(&[sound("rain", "play")])]));
        press_go(&engine);
        wait_for(&log, "play rain");
        let calls = log.calls.lock().unwrap();
        let at = |call: &str| calls.iter().position(|c| c == call).unwrap();
        assert!(at("stop remaining") < at("play rain"));
    }

    #[test]
    fn nothing_plays_after_an_emergency_stop() {
        let (engine, log) = engine();
        let later = json!({ "id": "l", "trigger": { "type": "follow", "delay": 0.05 }, "actions": [light()] });
        go_live(&engine, show(false, &[follow(&[]), later]));
        press_go(&engine);
        settle_until_waiting(&engine);
        engine.abort();
        std::thread::sleep(Duration::from_millis(120));
        assert!(!has(&log, "lights 255 in 2s"));
        assert!(!engine.snapshot().is_playing);
    }

    fn next_cue(engine: &PlaybackEngine) -> Option<usize> {
        engine.snapshot().next.map(|next| next.cue_index)
    }

    fn settle_until_waiting(engine: &PlaybackEngine) {
        for _ in 0..500 {
            if next_cue(engine) == Some(1) {
                return;
            }
            std::thread::sleep(Duration::from_millis(1));
        }
        panic!("the first cue did not play");
    }

    fn looped(mut action: Value) -> Value {
        action["loop"] = true.into();
        action
    }

    #[test]
    fn going_to_a_cue_puts_the_stage_as_it_was() {
        let (engine, log) = engine();
        let cues = [
            go(&[light(), looped(sound("rain", "play")), image()]),
            go(&[]),
            go(&[light()]),
        ];
        go_live(&engine, show(false, &cues));
        engine.go_to("s", 1, false).unwrap();
        wait_for(&log, "lights 255 in 1s");
        wait_for(&log, "play rain in 1s");
        wait_for(&log, "show-media");
        assert_eq!(next_cue(&engine), Some(1));
        // The cue itself waits for GO, and not the GO that confirmed the jump.
        engine.go();
        assert_eq!(next_cue(&engine), Some(1));
        assert!(engine.go_to("s", 9, false).is_err());

        // Back before everything: dark and silent.
        log.calls.lock().unwrap().clear();
        log.on_stage.lock().unwrap().push("rain".into());
        engine.go_to("s", 0, false).unwrap();
        wait_for(&log, "lights 0 in 1s");
        wait_for(&log, "stop rain in 1s");
        wait_for(&log, "stop-media in 1.0s");
    }

    #[test]
    fn going_to_a_cue_can_play_it() {
        let (engine, log) = engine();
        let mut dim = light();
        dim["id"] = "dim".into();
        dim["transition"]["duration"] = 3.into();
        let cues = [
            go(&[light(), looped(sound("rain", "play")), image()]),
            go(&[dim]),
            go(&[]),
        ];
        go_live(&engine, show(false, &cues));
        engine.go_to("s", 1, true).unwrap();
        // What the cue before left, then the lights of this one, only once.
        wait_for(&log, "play rain in 1s");
        wait_for(&log, "show-media");
        wait_for(&log, "lights 255 in 3s");
        settle();
        assert!(!has(&log, "lights 255 in 1s"));
        assert_eq!(next_cue(&engine), Some(2));
        let current = engine.snapshot().current.unwrap();
        assert_eq!(current.cue_index, 1);
    }

    #[test]
    fn going_to_a_cue_leaves_alone_what_must_go_on() {
        let (engine, log) = engine();
        let mut video = image();
        video["mode"] = "video".into();
        let cues = [go(&[sound("rain", "play"), video]), go(&[]), go(&[])];
        go_live(&engine, show(false, &cues));
        press_go(&engine);
        wait_for(&log, "play rain");
        wait_for(&log, "show-media");
        log.on_stage.lock().unwrap().push("rain".into());
        log.calls.lock().unwrap().clear();
        engine.go_to("s", 2, false).unwrap();
        wait_for(&log, "release rain in 1s");
        settle();
        assert!(!has(&log, "show-media") && !has(&log, "stop-media in 1.0s"));

        // Over since: what plays once does not start again.
        engine.stop();
        log.on_stage.lock().unwrap().clear();
        log.calls.lock().unwrap().clear();
        engine.go_to("s", 2, false).unwrap();
        wait_for(&log, "stop-media in 1.0s");
        settle();
        assert!(!has(&log, "open rain") && !has(&log, "show-media"));
    }

    #[test]
    fn a_delay_can_be_skipped() {
        let (engine, log) = engine();
        let late = json!({ "id": "l", "trigger": { "type": "follow", "delay": 60 }, "actions": [light()] });
        go_live(&engine, show(false, &[follow(&[]), late]));
        press_go(&engine);
        settle_until_waiting(&engine);
        engine.skip_current_wait();
        wait_for(&log, "lights 255 in 2s");
    }

    #[test]
    fn playing_a_scene_ends_the_pause_of_what_is_on_stage() {
        let (engine, log) = engine();
        go_live(&engine, show(false, &[go(&[])]));
        engine.play("s", None).unwrap();
        engine.pause();
        engine.play("s", None).unwrap();
        assert!(has(&log, "resume all"));
    }

    #[test]
    fn the_position_is_kept_until_the_live_ends() {
        let (engine, log) = engine();
        go_live(&engine, show(false, &[go(&[]), go(&[])]));
        press_go(&engine);
        settle();
        let last = || log.positions.lock().unwrap().last().cloned();
        assert_eq!(last(), Some(Some(("Scene".into(), 1))));
        // Interrupted, not over.
        engine.abort();
        settle();
        assert_eq!(last(), Some(Some(("Scene".into(), 1))));
        engine.end_live();
        settle();
        assert_eq!(last(), Some(None));
    }

    #[test]
    fn the_masters_are_kept_with_the_position() {
        let (engine, log) = engine();
        go_live(&engine, show(false, &[go(&[])]));
        press_go(&engine);
        settle();
        let count = || log.positions.lock().unwrap().len();
        let before = count();
        // A fader on the move: one write, not one per step.
        for level in 1..20 {
            log.sound_master.store(level, Ordering::SeqCst);
            engine.masters_changed();
        }
        std::thread::sleep(MASTERS_SAVE_DELAY + Duration::from_millis(100));
        assert_eq!(count(), before + 1);
        engine.masters_changed();
        std::thread::sleep(MASTERS_SAVE_DELAY + Duration::from_millis(100));
        assert_eq!(count(), before + 1, "nothing changed");
        // The end of the live does not wait, and wins.
        log.sound_master.store(50, Ordering::SeqCst);
        engine.masters_changed();
        engine.end_live();
        settle();
        assert_eq!(log.positions.lock().unwrap().last(), Some(&None));
    }

    #[test]
    fn one_button_pauses_and_resumes() {
        let (engine, log) = engine();
        go_live(&engine, show(false, &[go(&[]), go(&[])]));
        press_go(&engine);
        settle_until_waiting(&engine);
        engine.toggle_pause();
        assert!(engine.snapshot().is_paused && has(&log, "pause all"));
        engine.toggle_pause();
        assert!(!engine.snapshot().is_paused && has(&log, "resume all"));
    }

    #[test]
    fn projection_ids_never_repeat() {
        let (engine, _) = engine();
        let ids: Vec<u64> = (0..1000).map(|_| engine.shared.new_show_id()).collect();
        assert!(ids.windows(2).all(|w| w[0] < w[1]));
        // A JavaScript number holds it exactly.
        assert!(ids[999] < 1 << 53);
    }
}
