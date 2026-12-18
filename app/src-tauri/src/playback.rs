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
#![deny(clippy::unwrap_used, clippy::expect_used)]

use crate::audio::AudioHandler;
use crate::cues::{
    seconds, CueAction, Fade, MediaAction, ProjectionMode, Runner, Show, Snapshot, Step,
};
use crate::dmx::{lock_or_recover, DmxManager};
use serde::Serialize;
use serde_json::{json, Value};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

// Same names as `Events` in `constants.ts`.
const STATE_EVENT: &str = "playback-state";
const ACTION_EVENT: &str = "playback-action";
const SHOW_MEDIA: &str = "show-media";
const PAUSE_MEDIA: &str = "pause-media";
const PLAY_MEDIA: &str = "play-media";
const STOP_MEDIA: &str = "stop-media";

const UNIVERSE_SIZE: usize = 512;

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
    fn master_volume(&self) -> f32;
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

    fn master_volume(&self) -> f32 {
        *lock_or_recover(&self.0.state::<AudioHandler>().master_volume)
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
}

enum SoundJob {
    Play {
        action_id: String,
        label: String,
        asset_id: String,
        path: String,
        volume: f32,
        looped: bool,
        fade: Option<Fade>,
        scene_id: String,
        cue_index: usize,
    },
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

    fn perform(&self, runner: &Runner, step: Step) {
        match step {
            Step::SceneStart { scene } => {
                let Some(scene) = runner.show().scenes.get(scene) else {
                    return;
                };
                log::info!("[Playback] Scene {} starts", scene.id);
                if scene.stop_media {
                    self.sound(SoundJob::StopRemaining);
                    self.send(STOP_MEDIA, json!({ "keepFades": true }));
                    self.report(&ActionEvent::Stopped {
                        source: Source::Video,
                        media_id: None,
                    });
                }
            }
            Step::Cue { scene, cue } => {
                let Some(scene) = runner.show().scenes.get(scene) else {
                    return;
                };
                let Some(actions) = scene.cues.get(cue).map(|c| &c.actions) else {
                    return;
                };
                log::info!("[Playback] Scene {}, cue {}", scene.id, cue + 1);
                for action in actions {
                    if let Err(failure) = self.act(runner.show(), action, &scene.id, cue) {
                        self.fail(action_id(action), failure, &scene.id, cue);
                    }
                }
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
                        SoundJob::Play {
                            action_id: id.clone(),
                            label: label.clone().unwrap_or_else(|| asset.name.clone()),
                            asset_id: asset.id.clone(),
                            path: asset.url.clone(),
                            volume: *volume,
                            looped: *looped,
                            fade,
                            scene_id: scene_id.to_string(),
                            cue_index,
                        }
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
                    self.send(
                        SHOW_MEDIA,
                        json!({
                            "asset": asset,
                            "fadeIn": transition,
                            "loop": is_video && *looped,
                            "volume": if is_video { volume * self.stage.master_volume() } else { 0.0 },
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
                    self.report(&ActionEvent::Stopped {
                        source: Source::Video,
                        media_id: None,
                    });
                }
            },
        }
        Ok(())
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
            SoundJob::Play {
                action_id,
                label,
                asset_id,
                path,
                volume,
                looped,
                fade,
                scene_id,
                cue_index,
            } => {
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
        let shared = Arc::new(Shared {
            runner: Mutex::new(Runner::default()),
            wake: Condvar::new(),
            stage,
            epoch: AtomicU64::new(0),
            sounds: Mutex::new(sounds),
            events: Mutex::new(events),
            last_show_id: AtomicU64::new(0),
        });

        let thread = |name: &str| std::thread::Builder::new().name(name.into());
        let s = Arc::clone(&shared);
        thread("playback-engine").spawn(move || run_engine(&s))?;
        let s = Arc::clone(&shared);
        thread("playback-sounds").spawn(move || run_sounds(&s, sound_jobs))?;
        let s = Arc::clone(&shared);
        thread("playback-events").spawn(move || run_events(&s, outgoing))?;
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

    fn go_live(&self, show: Show) {
        self.change(|runner| runner.load(show, true));
    }

    /// `show`: the project to play from, outside a live.
    fn play(&self, scene_id: &str, show: Option<Show>) -> Result<(), String> {
        self.change(|runner| {
            if let Some(show) = show {
                runner.load(show, false);
            }
            runner.play(scene_id)
        })
    }

    fn go(&self) {
        self.change(|runner| runner.go(Instant::now()));
    }

    fn pause(&self) {
        self.change(|runner| {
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
        });
    }

    fn resume(&self) {
        self.change(|runner| {
            if runner.resume(Instant::now()) {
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
        });
    }

    fn clear_stage(&self, runner: &mut Runner) {
        runner.stop();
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

/// The live starts: GO plays the first scene.
#[tauri::command(async)]
pub fn playback_go_live(show: Show, engine: State<'_, PlaybackEngine>) {
    engine.go_live(show);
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
    use std::time::Duration;

    /// Writes down what it is asked, in order.
    #[derive(Default)]
    struct Log {
        calls: Mutex<Vec<String>>,
        generation: AtomicU64,
        plays: AtomicU64,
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
        fn master_volume(&self) -> f32 {
            0.5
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
    }

    fn within(fade: Option<&Fade>) -> String {
        fade.map_or(String::new(), |f| format!(" in {}s", f.duration))
    }

    fn engine() -> (PlaybackEngine, Arc<Log>) {
        let log = Arc::new(Log::default());
        let engine = PlaybackEngine::with_stage(Box::new(FakeStage(Arc::clone(&log)))).unwrap();
        (engine, log)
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
            "scenes": [{ "id": "s", "autoFollow": false, "stopMedia": stop_media, "cues": cues }],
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
        engine.go_live(show(
            true,
            &[go(&[light(), sound("rain", "play"), image()])],
        ));
        engine.go();
        wait_for(&log, "stop remaining");
        settle();
        assert!(!has(&log, "lights 255 in 2s"));

        engine.go();
        wait_for(&log, "lights 255 in 2s");
        wait_for(&log, "play rain");
        wait_for(&log, "show-media");
        assert!(engine.snapshot().scene_ended);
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
        engine.go_live(show(
            false,
            &[
                follow(&[with_fade(sound("rain", "play"))]),
                follow(&[with_fade(sound("rain", "pause"))]),
                follow(&[with_fade(sound("rain", "resume"))]),
                follow(&[with_fade(sound("rain", "stop")), with_fade(clear)]),
            ],
        ));
        engine.go();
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
        engine.go_live(show(
            false,
            &[follow(&[no_preset, sound("gone", "play"), image()])],
        ));
        engine.go();
        wait_for(&log, "show-media");
        settle();
        let failures = log.calls.lock().unwrap();
        assert_eq!(failures.iter().filter(|c| *c == "ui failed").count(), 2);
    }

    #[test]
    fn a_slow_sound_file_holds_back_neither_the_lights_nor_go() {
        let (engine, log) = engine();
        let slow = log.slow_file.lock().unwrap();
        engine.go_live(show(
            false,
            &[follow(&[sound("rain", "play")]), go(&[light()])],
        ));
        engine.go();
        wait_for(&log, "open rain");
        engine.go();
        wait_for(&log, "lights 255 in 2s");
        assert!(!has(&log, "play rain"));
        drop(slow);
        wait_for(&log, "play rain");
    }

    #[test]
    fn a_sound_being_opened_does_not_start_after_a_stop() {
        let (engine, log) = engine();
        let slow = log.slow_file.lock().unwrap();
        engine.go_live(show(
            false,
            &[follow(&[sound("rain", "play"), sound("rain", "play")])],
        ));
        engine.go();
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
        engine.go_live(show(false, &[follow(&[sound("rain", "play")])]));
        engine.go();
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
        engine.go_live(show(true, &[follow(&[sound("rain", "play")])]));
        engine.go();
        wait_for(&log, "play rain");
        let calls = log.calls.lock().unwrap();
        let at = |call: &str| calls.iter().position(|c| c == call).unwrap();
        assert!(at("stop remaining") < at("play rain"));
    }

    #[test]
    fn nothing_plays_after_an_emergency_stop() {
        let (engine, log) = engine();
        let later = json!({ "id": "l", "trigger": { "type": "follow", "delay": 0.05 }, "actions": [light()] });
        engine.go_live(show(false, &[follow(&[]), later]));
        engine.go();
        settle_until_waiting(&engine);
        engine.abort();
        std::thread::sleep(Duration::from_millis(120));
        assert!(!has(&log, "lights 255 in 2s"));
        assert!(!engine.snapshot().is_playing);
    }

    fn settle_until_waiting(engine: &PlaybackEngine) {
        for _ in 0..500 {
            if engine.snapshot().cue_index == Some(1) {
                return;
            }
            std::thread::sleep(Duration::from_millis(1));
        }
        panic!("the first cue did not play");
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
