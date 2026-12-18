// Pas de panique dans le chemin audio : un `unwrap` sur un mutex empoisonné
// couperait le son en pleine représentation. Vérifié par clippy en CI.
#![deny(clippy::unwrap_used, clippy::expect_used)]

use crate::cues::{seconds, Fade};
use crate::dmx::{apply_easing, lock_or_recover};
use crate::levels::SoundLevel;
use rodio::{mixer::Mixer, source::Source, Decoder, DeviceSinkBuilder, MixerDeviceSink, Player};
use serde::Serialize;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufReader, Cursor, Read, Seek};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

pub struct AudioPlayer {
    pub player: Player,
    pub base_volume: f32,
    /// Part of the volume left by the fades, from 0 to 1.
    gain: f32,
    fade: Option<RunningFade>,
    /// Paused by a cue or by hand: the end of a pause of the whole show does
    /// not start it again.
    held: bool,
    /// Identifies this playback of the asset in the `audio-ended` event, so a
    /// late event never ends a newer playback of the same sound.
    pub play_id: u64,
    /// Length of the file, when the decoder knows it (one turn for a loop).
    pub duration: Option<Duration>,
}

/// Where a sound is, for the progress bars of the live view.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioProgress {
    asset_id: String,
    play_id: u64,
    position_ms: u64,
    duration_ms: Option<u64>,
    paused: bool,
}

fn progress(asset_id: &str, p: &AudioPlayer) -> AudioProgress {
    let position = p.player.get_pos();
    let duration = p.duration.filter(|d| !d.is_zero());
    // A loop counts again from zero at each turn.
    let position = match duration {
        Some(d) => Duration::from_nanos((position.as_nanos() % d.as_nanos()) as u64),
        None => position,
    };
    AudioProgress {
        asset_id: asset_id.to_string(),
        play_id: p.play_id,
        position_ms: position.as_millis() as u64,
        duration_ms: duration.map(|d| d.as_millis() as u64),
        paused: p.player.is_paused(),
    }
}

/// Time between two volume steps of a fade: short enough to be heard as a slide.
const FADE_STEP: Duration = Duration::from_millis(20);

/// What a sound does at the end of its fade.
#[derive(Clone, Copy, Debug, PartialEq)]
enum AfterFade {
    Play,
    Pause,
    Stop,
}

struct RunningFade {
    from: f32,
    to: f32,
    elapsed: Duration,
    duration: Duration,
    easing: String,
    then: AfterFade,
}

impl AudioPlayer {
    /// The only place where the volume is set, so that a fade, the volume of
    /// the sound and the master volume never undo each other.
    fn apply_volume(&self, master: f32) {
        self.player
            .set_volume(self.base_volume * master * self.gain);
    }

    /// Without `fade`, or on a paused sound (nobody hears it): at once. True
    /// when the sound is over.
    fn fade_to(&mut self, then: AfterFade, fade: Option<&Fade>, master: f32) -> bool {
        let to = if then == AfterFade::Play { 1.0 } else { 0.0 };
        let duration = fade.map_or(Duration::ZERO, |f| seconds(f.duration));
        self.fade = Some(RunningFade {
            from: self.gain,
            to,
            elapsed: Duration::ZERO,
            duration,
            easing: fade.map_or_else(|| "linear".into(), |f| f.easing.clone()),
            then,
        });
        if duration.is_zero() || self.player.is_paused() {
            return self.advance_fade(duration, master);
        }
        false
    }

    /// True when the sound is over.
    fn advance_fade(&mut self, by: Duration, master: f32) -> bool {
        let Some(fade) = &mut self.fade else {
            return false;
        };
        fade.elapsed = fade.elapsed.saturating_add(by);
        let is_over = fade.elapsed >= fade.duration;
        let progress = if is_over {
            1.0
        } else {
            fade.elapsed.as_secs_f32() / fade.duration.as_secs_f32()
        };
        self.gain = fade.from + (fade.to - fade.from) * apply_easing(progress, &fade.easing);
        let then = fade.then;
        self.apply_volume(master);
        if is_over {
            self.fade = None;
            match then {
                AfterFade::Play => {}
                AfterFade::Pause => self.player.pause(),
                AfterFade::Stop => return true,
            }
        }
        false
    }

    fn is_fading_out(&self) -> bool {
        self.fade
            .as_ref()
            .is_some_and(|f| f.then == AfterFade::Stop)
    }
}

/// Moves every fade on. A fade waits while its sound is paused.
fn advance_fades(
    players: &mut HashMap<String, AudioPlayer>,
    by: Duration,
    master: f32,
) -> Vec<AudioEnded> {
    take_where(players, |p| {
        !p.player.is_paused() && p.advance_fade(by, master)
    })
}

/// Stops and removes the sounds for which `is_over` returns true.
fn take_where(
    players: &mut HashMap<String, AudioPlayer>,
    mut is_over: impl FnMut(&mut AudioPlayer) -> bool,
) -> Vec<AudioEnded> {
    let mut stopped = Vec::new();
    players.retain(|id, p| {
        let over = is_over(p);
        if over {
            p.player.stop();
            stopped.push(ended(id.clone(), p, AudioEndReason::Stopped));
        }
        !over
    });
    stopped
}

/// Payload of the `audio-ended` event: a sound left the sounds playing.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioEnded {
    asset_id: String,
    play_id: u64,
    reason: AudioEndReason,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum AudioEndReason {
    /// Played to the end.
    Finished,
    /// Stopped, or replaced by a new playback of the same asset.
    Stopped,
}

const AUDIO_ENDED_EVENT: &str = "audio-ended";
/// How often the end of the sounds is checked: the UI updates within this time.
const END_CHECK_INTERVAL: Duration = Duration::from_millis(200);

fn ended(asset_id: String, player: &AudioPlayer, reason: AudioEndReason) -> AudioEnded {
    AudioEnded {
        asset_id,
        play_id: player.play_id,
        reason,
    }
}

/// Removes the sounds played to the end. A paused or looping sound is never
/// empty, so it stays.
fn take_finished(players: &mut HashMap<String, AudioPlayer>) -> Vec<AudioEnded> {
    let finished: Vec<String> = players
        .iter()
        .filter(|(_, p)| p.player.empty())
        .map(|(id, _)| id.clone())
        .collect();
    finished
        .into_iter()
        .filter_map(|id| {
            let player = players.remove(&id)?;
            Some(ended(id, &player, AudioEndReason::Finished))
        })
        .collect()
}

/// The sound card opened at startup.
struct AudioOutput {
    _sink: MixerDeviceSink,
    mixer: Mixer,
    /// Name of the device, when it was opened as the default device.
    name: Option<String>,
    /// Set by the stream when the device disappears (unplugged USB or HDMI
    /// sound card): sounds no longer reach the speakers.
    lost: Arc<AtomicBool>,
}

const NO_OUTPUT: &str =
    "No audio output is available: connect a sound card and restart StageCraft.";

/// What the pre-show check needs to know about the sound output.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioOutputStatus {
    /// False when no sound card could be opened at startup.
    available: bool,
    /// The device sounds go to, if known.
    device: Option<String>,
    /// The device stopped working after it was opened.
    lost: bool,
    /// The current default output of the system, if it is not `device`.
    default_device: Option<String>,
}

fn default_output_name() -> Option<String> {
    use rodio::cpal::traits::{DeviceTrait, HostTrait};
    let device = rodio::cpal::default_host().default_output_device()?;
    device.description().ok().map(|d| d.name().to_string())
}

/// Opens the default output and watches it. Falls back on any other working
/// device (rodio's own fallback), whose name is then unknown.
fn open_output() -> Option<AudioOutput> {
    let lost = Arc::new(AtomicBool::new(false));
    let flag = Arc::clone(&lost);
    let on_error = move |error: rodio::CpalError| {
        use rodio::CpalErrorKind as Kind;
        match error.kind() {
            Kind::DeviceNotAvailable | Kind::StreamInvalidated | Kind::HostUnavailable => {
                log::error!("[Audio] Output lost: {}", error);
                flag.store(true, Ordering::SeqCst);
            }
            _ => log::warn!("[Audio] Output error: {}", error),
        }
    };

    let name = default_output_name();
    let opened = DeviceSinkBuilder::from_default_device()
        .and_then(|builder| builder.with_error_callback(on_error).open_stream());
    let (sink, name) = match opened {
        Ok(sink) => (sink, name),
        Err(e) => {
            log::warn!(
                "[Audio] Default output not opened ({}), trying the others.",
                e
            );
            match DeviceSinkBuilder::open_default_sink() {
                Ok(sink) => (sink, None),
                Err(e) => {
                    log::error!("[Audio] {} ({})", NO_OUTPUT, e);
                    return None;
                }
            }
        }
    };
    if let Some(name) = &name {
        log::info!("[Audio] Output: {}", name);
    }
    let mixer = sink.mixer().clone();
    Some(AudioOutput {
        _sink: sink,
        mixer,
        name,
        lost,
    })
}

type OnEnded = Box<dyn Fn(&AudioEnded) + Send + Sync>;

pub struct AudioHandler {
    /// `None` when no sound card could be opened: the app still starts (the
    /// lights and the projection work), sounds fail with a clear message and
    /// the pre-show check says it.
    output: Option<AudioOutput>,
    players: Arc<Mutex<HashMap<String, AudioPlayer>>>,
    master_volume: Arc<Mutex<f32>>,
    /// Files loaded before the show (still compressed), by path.
    preloaded: Arc<Mutex<HashMap<String, Arc<[u8]>>>>,
    /// Incremented by `stop_all_audio`: a sound still being opened when the
    /// operator stops everything must not start afterwards.
    stop_generation: AtomicU64,
    next_play_id: AtomicU64,
    /// The thread that moves the fades on, asleep when there is none.
    fader: OnceLock<std::thread::Thread>,
    /// Sends the `audio-ended` events. Set once the app runs. Not the
    /// `AppHandle` itself: the tests would need the whole window system.
    on_ended: OnceLock<OnEnded>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioPreload {
    /// Paths loaded in memory; the others will be read from disk.
    loaded: Vec<String>,
    bytes: u64,
    /// Files that would play nothing, with the reason.
    unplayable: Vec<UnplayableAudio>,
}

#[derive(Serialize)]
pub struct UnplayableAudio {
    path: String,
    reason: String,
}

const NOTHING_DECODED: &str = "No sound could be decoded from this file: its codec is not supported (HE-AAC, for example). Convert it to MP3, WAV or AAC-LC.";

/// The length and the ability to seek are required for MP4 / M4A files whose
/// index (`moov`) comes after the audio data: without them the format is not
/// even recognised. The extension helps to pick the right demuxer.
fn build_decoder<R>(data: R, byte_len: u64, path: &str) -> Result<Decoder<R>, String>
where
    R: Read + Seek + Send + Sync + 'static,
{
    let mut builder = Decoder::builder()
        .with_data(data)
        .with_byte_len(byte_len)
        .with_seekable(true);
    if let Some(extension) = std::path::Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
    {
        builder = builder.with_hint(&extension.to_lowercase());
    }
    builder.build().map_err(|e| e.to_string())
}

fn file_decoder(path: &str) -> Result<Decoder<BufReader<File>>, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    let byte_len = file.metadata().map_err(|e| e.to_string())?.len();
    build_decoder(BufReader::new(file), byte_len, path)
}

fn memory_decoder(bytes: Arc<[u8]>, path: &str) -> Result<Decoder<Cursor<Arc<[u8]>>>, String> {
    let byte_len = bytes.len() as u64;
    build_decoder(Cursor::new(bytes), byte_len, path)
}

/// Some files are recognised but decode to nothing (HE-AAC): they would play
/// silence without any error. Pulling the first sample tells them apart.
fn check_playable<R>(decoder: Result<Decoder<R>, String>) -> Result<(), String>
where
    R: Read + Seek + Send + Sync + 'static,
{
    match decoder?.next() {
        Some(_) => Ok(()),
        None => Err(NOTHING_DECODED.to_string()),
    }
}

/// Returns the player and the length of the file, if known.
fn start_player<R>(
    mixer: &Mixer,
    decoder: Decoder<R>,
    volume: f32,
    loop_asset: bool,
) -> (Player, Option<Duration>)
where
    R: Read + Seek + Send + Sync + 'static,
{
    let duration = decoder.total_duration();
    let player = Player::connect_new(mixer);
    // Set before appending: playback starts with the first source.
    player.set_volume(volume);
    if loop_asset {
        player.append(decoder.repeat_infinite());
    } else {
        player.append(decoder);
    }
    (player, duration)
}

impl AudioHandler {
    pub fn new() -> Self {
        Self {
            output: open_output(),
            players: Arc::new(Mutex::new(HashMap::new())),
            master_volume: Arc::new(Mutex::new(1.0)),
            preloaded: Arc::new(Mutex::new(HashMap::new())),
            stop_generation: AtomicU64::new(0),
            next_play_id: AtomicU64::new(1),
            fader: OnceLock::new(),
            on_ended: OnceLock::new(),
        }
    }

    /// Tells the UI which sounds are no longer playing. Called without the
    /// `players` lock: emitting must never hold back a play or a stop.
    fn report_ended(&self, ended: Vec<AudioEnded>) {
        if let Some(on_ended) = self.on_ended.get() {
            ended.iter().for_each(on_ended);
        }
    }
}

/// Starts the thread that removes the sounds played to the end and reports
/// them (`audio-ended`), so the UI no longer shows them as playing.
pub fn spawn_end_watcher(app: AppHandle) {
    let handle = app.clone();
    let on_ended = move |event: &AudioEnded| {
        if let Err(e) = handle.emit(AUDIO_ENDED_EVENT, event) {
            log::warn!("[Audio] End of {} not reported: {}", event.asset_id, e);
        }
    };
    let state = app.state::<AudioHandler>();
    if state.on_ended.set(Box::new(on_ended)).is_err() {
        return; // Already started.
    }
    spawn_fader(app.clone());
    let spawned = std::thread::Builder::new()
        .name("audio-end-watcher".into())
        .spawn(move || loop {
            std::thread::sleep(END_CHECK_INTERVAL);
            let state = app.state::<AudioHandler>();
            let finished = take_finished(&mut lock_or_recover(&state.players));
            state.report_ended(finished);
        });
    if let Err(e) = spawned {
        log::error!("[Audio] End of sounds not tracked: {}", e);
    }
}

/// Without this thread, `start_fades` applies the end of the fades at once.
fn spawn_fader(app: AppHandle) {
    let handle = app.clone();
    let spawned = std::thread::Builder::new()
        .name("audio-fader".into())
        .spawn(move || {
            let state = app.state::<AudioHandler>();
            let mut last = Instant::now();
            loop {
                let is_fading = lock_or_recover(&state.players)
                    .values()
                    .any(|p| p.fade.is_some());
                if is_fading {
                    std::thread::sleep(FADE_STEP);
                } else {
                    std::thread::park();
                    last = Instant::now();
                }
                let now = Instant::now();
                state.move_fades(now - last);
                last = now;
            }
        });
    match spawned {
        Ok(thread) => {
            let _ = handle
                .state::<AudioHandler>()
                .fader
                .set(thread.thread().clone());
        }
        Err(e) => log::error!("[Audio] No fades, sounds will cut: {}", e),
    }
}

impl AudioHandler {
    fn move_fades(&self, by: Duration) {
        let master = *lock_or_recover(&self.master_volume);
        let stopped = advance_fades(&mut lock_or_recover(&self.players), by, master);
        self.report_ended(stopped);
    }

    fn start_fades(&self) {
        match self.fader.get() {
            Some(fader) => fader.unpark(),
            None => self.move_fades(Duration::MAX),
        }
    }

    /// Moves on at every `stop_all`; see `play`.
    pub fn stop_generation(&self) -> u64 {
        self.stop_generation.load(Ordering::SeqCst)
    }

    /// Plays a sound and returns the id of this playback, sent back in its
    /// `audio-ended` event. Silent if `stop_all` was called since `generation`.
    /// Opens the file: can take time on a slow share.
    pub fn play(
        &self,
        asset_id: String,
        path: &str,
        volume: f32,
        loop_asset: bool,
        fade_in: Option<&Fade>,
        generation: u64,
    ) -> Result<u64, String> {
        let Some(output) = &self.output else {
            return Err(NO_OUTPUT.to_string());
        };
        let play_id = self.next_play_id.fetch_add(1, Ordering::Relaxed);
        // Ordre des verrous : `master_volume` est lu (et relâché) AVANT de prendre
        // `players`, comme dans `set_volume`. `set_master` les prend dans
        // l'ordre master_volume -> players : les prendre à l'envers ici pourrait bloquer.
        let master = *lock_or_recover(&self.master_volume);
        let preloaded = lock_or_recover(&self.preloaded).get(path).cloned();
        // Silent from its first sample when it fades in.
        let gain = if fade_in.is_some() { 0.0 } else { 1.0 };

        // Opened and decoded without holding `players`, so stop and pause stay instant.
        let (player, duration) = match preloaded {
            Some(bytes) => start_player(
                &output.mixer,
                memory_decoder(bytes, path)?,
                volume * master * gain,
                loop_asset,
            ),
            None => start_player(
                &output.mixer,
                file_decoder(path)?,
                volume * master * gain,
                loop_asset,
            ),
        };

        let mut new_player = AudioPlayer {
            player,
            base_volume: volume,
            gain,
            fade: None,
            held: false,
            play_id,
            duration,
        };
        if fade_in.is_some() {
            new_player.fade_to(AfterFade::Play, fade_in, master);
        }
        let replaced = {
            let mut players = lock_or_recover(&self.players);
            if self.stop_generation() != generation {
                new_player.player.stop();
                drop(players);
                // Never shown as playing: the UI may have listed it already.
                self.report_ended(vec![ended(asset_id, &new_player, AudioEndReason::Stopped)]);
                return Ok(play_id);
            }
            // Arrêter le son précédent avec le même ID s'il existe
            let replaced = players.remove(&asset_id).map(|old| {
                old.player.stop();
                ended(asset_id.clone(), &old, AudioEndReason::Stopped)
            });
            players.insert(asset_id, new_player);
            replaced
        };
        self.report_ended(replaced.into_iter().collect());
        self.start_fades();

        Ok(play_id)
    }

    /// Pause of the whole show. `None`: every sound.
    pub fn pause_with_show(&self, asset_id: Option<&str>) {
        self.change(asset_id, |p, _| {
            p.player.pause();
            false
        });
    }

    /// End of the pause of the whole show: the sounds held stay paused.
    pub fn resume_with_show(&self) {
        self.change(None, |p, _| {
            // A fade to a pause that was still running goes on.
            if !p.held || p.fade.is_some() {
                p.player.play();
            }
            false
        });
    }

    /// Pauses until `release`. `None`: every sound.
    pub fn hold(&self, asset_id: Option<&str>, fade: Option<&Fade>) {
        self.change(asset_id, |p, master| {
            // A sound on its way out goes on: it ends by itself.
            if !p.is_fading_out() {
                p.held = true;
                p.fade_to(AfterFade::Pause, fade, master);
            }
            false
        });
    }

    /// Plays again what `hold` paused. `None`: every sound.
    pub fn release(&self, asset_id: Option<&str>, fade: Option<&Fade>) {
        self.change(asset_id, |p, master| {
            // First: a fade is over at once on a paused sound.
            p.player.play();
            if p.held {
                p.held = false;
                p.fade_to(AfterFade::Play, fade, master);
            }
            false
        });
    }

    /// `None`: every sound.
    pub fn stop(&self, asset_id: Option<&str>, fade: Option<&Fade>) {
        self.change(asset_id, |p, master| {
            p.fade_to(AfterFade::Stop, fade, master)
        });
    }

    /// A new scene stops what still plays. The sounds already fading out
    /// finish their fade: cutting them would ignore the cue that asked for it.
    pub fn stop_remaining(&self) {
        self.change(None, |p, _| !p.is_fading_out());
    }

    /// The sounds playing or paused, except those on their way out.
    pub fn on_stage(&self) -> Vec<String> {
        lock_or_recover(&self.players)
            .iter()
            .filter(|(_, p)| !p.is_fading_out() && !p.player.empty())
            .map(|(id, _)| id.clone())
            .collect()
    }

    /// `act` gets the master volume, and returns true to stop the sound.
    fn change(&self, asset_id: Option<&str>, act: impl Fn(&mut AudioPlayer, f32) -> bool) {
        // Same lock order as everywhere: master volume, then players.
        let master = *lock_or_recover(&self.master_volume);
        let (stopped, is_fading) = {
            let mut players = lock_or_recover(&self.players);
            let mut stopped = Vec::new();
            match asset_id {
                None => stopped = take_where(&mut players, |p| act(p, master)),
                Some(id) => {
                    if players.get_mut(id).is_some_and(|p| act(p, master)) {
                        if let Some(p) = players.remove(id) {
                            p.player.stop();
                            stopped.push(ended(id.to_string(), &p, AudioEndReason::Stopped));
                        }
                    }
                }
            }
            (stopped, players.values().any(|p| p.fade.is_some()))
        };
        self.report_ended(stopped);
        if is_fading {
            self.start_fades();
        }
    }
}

/// Plays a sound by hand, outside the cues.
// `async`: a synchronous command runs on the main thread, and opening a file on
// a slow share would hold back every other command, including the stops.
#[tauri::command(async)]
pub fn play_audio(
    asset_id: String,
    path: String,
    volume: f32,
    loop_asset: bool,
    state: State<'_, AudioHandler>,
) -> Result<u64, String> {
    let generation = state.stop_generation();
    state.play(asset_id, &path, volume, loop_asset, None, generation)
}

/// Position of every sound playing, for the progress bars of the live view.
#[tauri::command]
pub fn get_audio_progress(state: State<'_, AudioHandler>) -> Vec<AudioProgress> {
    lock_or_recover(&state.players)
        .iter()
        .map(|(id, p)| progress(id, p))
        .collect()
}

/// Lowers the sound to silence over `duration_ms`, then stops it.
#[tauri::command]
pub fn fade_out_audio(asset_id: String, duration_ms: u64, state: State<'_, AudioHandler>) {
    let fade = Fade {
        duration: duration_ms as f64 / 1000.0,
        easing: "linear".into(),
    };
    state.stop(Some(&asset_id), Some(&fade));
}

#[tauri::command]
pub fn stop_audio(asset_id: String, state: State<'_, AudioHandler>) {
    state.stop(Some(&asset_id), None);
}

#[tauri::command]
pub fn pause_audio(asset_id: String, state: State<'_, AudioHandler>) {
    state.hold(Some(&asset_id), None);
}

#[tauri::command]
pub fn resume_audio(asset_id: String, state: State<'_, AudioHandler>) {
    state.release(Some(&asset_id), None);
}

impl AudioHandler {
    /// Stops every sound, including one still being opened.
    /// Reported to the UI, so an emergency stop from Rust clears the list too.
    pub fn stop_all(&self) {
        let stopped: Vec<AudioEnded> = {
            let mut players = lock_or_recover(&self.players);
            // Under the `players` lock: `play_audio` checks it under the same lock.
            self.stop_generation.fetch_add(1, Ordering::SeqCst);
            // Dropping the players stops the sounds.
            players
                .drain()
                .map(|(id, p)| ended(id, &p, AudioEndReason::Stopped))
                .collect()
        };
        self.report_ended(stopped);
    }
}

impl AudioHandler {
    /// From 0 to 1.
    pub fn master(&self) -> f32 {
        *lock_or_recover(&self.master_volume)
    }

    pub fn set_master(&self, volume: f32) {
        let mut master = lock_or_recover(&self.master_volume);
        *master = volume;
        for p in lock_or_recover(&self.players).values() {
            p.apply_volume(volume);
        }
    }

    pub fn set_volume(&self, asset_id: &str, volume: f32) {
        let master = self.master();
        if let Some(p) = lock_or_recover(&self.players).get_mut(asset_id) {
            p.base_volume = volume;
            p.apply_volume(master);
        }
    }

    /// The last sound started, unless it is over or on its way out.
    pub fn last_sound(&self) -> Option<SoundLevel> {
        lock_or_recover(&self.players)
            .iter()
            .filter(|(_, p)| !p.is_fading_out() && !p.player.empty())
            .max_by_key(|(_, p)| p.play_id)
            .map(|(id, p)| SoundLevel {
                asset_id: id.clone(),
                volume: p.base_volume,
            })
    }
}

#[tauri::command]
pub fn set_volume_audio(asset_id: String, volume: f32, state: State<'_, AudioHandler>) {
    state.set_volume(&asset_id, volume);
}

/// Loads the files in memory, within `budget_bytes`, replacing the previous set,
/// and checks that each one really decodes. The first GO then starts without
/// touching the disk, and a file that would play silence is known in advance.
fn load_audio(paths: Vec<String>, budget_bytes: u64) -> (HashMap<String, Arc<[u8]>>, AudioPreload) {
    let mut loaded = HashMap::new();
    let mut unplayable = Vec::new();
    let mut bytes = 0;

    for path in paths {
        if loaded.contains_key(&path) || unplayable.iter().any(|u: &UnplayableAudio| u.path == path)
        {
            continue;
        }
        let in_memory = fs::metadata(&path)
            .ok()
            .filter(|m| bytes + m.len() <= budget_bytes)
            .and_then(|_| fs::read(&path).ok())
            .map(Arc::<[u8]>::from);

        let playable = match &in_memory {
            Some(data) => check_playable(memory_decoder(Arc::clone(data), &path)),
            None => check_playable(file_decoder(&path)),
        };
        match (playable, in_memory) {
            (Err(reason), _) => unplayable.push(UnplayableAudio { path, reason }),
            (Ok(()), Some(data)) => {
                bytes += data.len() as u64;
                loaded.insert(path, data);
            }
            (Ok(()), None) => {}
        }
    }

    let result = AudioPreload {
        loaded: loaded.keys().cloned().collect(),
        bytes,
        unplayable,
    };
    (loaded, result)
}

#[tauri::command]
pub async fn preload_audio(
    paths: Vec<String>,
    budget_bytes: u64,
    state: State<'_, AudioHandler>,
) -> Result<AudioPreload, String> {
    let preloaded = Arc::clone(&state.preloaded);
    tauri::async_runtime::spawn_blocking(move || {
        let (loaded, result) = load_audio(paths, budget_bytes);
        *lock_or_recover(&preloaded) = loaded;
        result
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn clear_audio_preload(state: State<'_, AudioHandler>) {
    lock_or_recover(&state.preloaded).clear();
}

/// `opened`: the output opened at startup, with its name (if known) and
/// whether it was lost since. `current_default`: the default output now.
fn output_status(
    opened: Option<(Option<String>, bool)>,
    current_default: Option<String>,
) -> AudioOutputStatus {
    let Some((device, lost)) = opened else {
        return AudioOutputStatus {
            available: false,
            device: None,
            lost: false,
            default_device: current_default,
        };
    };
    // Only worth saying when both names are known and differ.
    let default_device = match (&device, current_default) {
        (Some(device), Some(current)) if *device != current => Some(current),
        _ => None,
    };
    AudioOutputStatus {
        available: true,
        device,
        lost,
        default_device,
    }
}

/// For the pre-show check: is there a sound card, and is it still the one
/// sounds go to. `async`: listing the devices can take a moment.
#[tauri::command(async)]
pub fn check_audio_output(state: State<'_, AudioHandler>) -> AudioOutputStatus {
    let opened = state
        .output
        .as_ref()
        .map(|o| (o.name.clone(), o.lost.load(Ordering::SeqCst)));
    output_status(opened, default_output_name())
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::atomic::AtomicUsize;

    static NEXT_FILE: AtomicUsize = AtomicUsize::new(0);

    #[test]
    fn output_status_without_sound_card() {
        let status = output_status(None, None);
        assert!(!status.available);
        assert_eq!(status.device, None);
    }

    #[test]
    fn output_status_reports_the_device_and_its_loss() {
        let speakers = Some("Speakers".to_string());
        let status = output_status(Some((speakers.clone(), false)), speakers.clone());
        assert!(status.available);
        assert_eq!(status.device, speakers);
        assert!(!status.lost);
        assert_eq!(status.default_device, None);

        let status = output_status(Some((speakers.clone(), true)), None);
        assert!(status.lost);
        assert_eq!(status.default_device, None);
    }

    #[test]
    fn output_status_reports_a_new_default_output() {
        let status = output_status(Some((Some("Speakers".into()), false)), Some("HDMI".into()));
        assert_eq!(status.default_device.as_deref(), Some("HDMI"));

        // Device opened through the fallback: its name is unknown, nothing to compare.
        let status = output_status(Some((None, false)), Some("HDMI".into()));
        assert_eq!(status.default_device, None);
    }

    /// A mono 16-bit PCM WAV file with `samples` samples.
    fn wav(samples: usize) -> Vec<u8> {
        let data_len = (samples * 2) as u32;
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes()); // PCM
        bytes.extend_from_slice(&1u16.to_le_bytes()); // mono
        bytes.extend_from_slice(&8000u32.to_le_bytes());
        bytes.extend_from_slice(&16000u32.to_le_bytes());
        bytes.extend_from_slice(&2u16.to_le_bytes());
        bytes.extend_from_slice(&16u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&data_len.to_le_bytes());
        for i in 0..samples {
            bytes.extend_from_slice(&((i as i16).wrapping_mul(97)).to_le_bytes());
        }
        bytes
    }

    struct TempFile(PathBuf);

    impl TempFile {
        fn new(name: &str, content: &[u8]) -> Self {
            let id = NEXT_FILE.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "stagecraft-audio-{}-{id}-{name}",
                std::process::id()
            ));
            fs::write(&path, content).unwrap();
            Self(path)
        }

        fn path(&self) -> String {
            self.0.to_string_lossy().into_owned()
        }
    }

    impl Drop for TempFile {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
        }
    }

    /// A player outside any sound card: the test plays it by pulling samples
    /// from the returned queue.
    fn player(play_id: u64, loop_asset: bool) -> (AudioPlayer, rodio::queue::SourcesQueueOutput) {
        let (player, output) = Player::new();
        let decoder = memory_decoder(Arc::<[u8]>::from(wav(800)), "sound.wav").unwrap();
        if loop_asset {
            player.append(decoder.repeat_infinite());
        } else {
            player.append(decoder);
        }
        let audio = AudioPlayer {
            player,
            base_volume: 1.0,
            gain: 1.0,
            fade: None,
            held: false,
            play_id,
            duration: Some(Duration::from_millis(100)),
        };
        (audio, output)
    }

    #[test]
    fn progress_reports_the_position_within_one_turn_of_a_loop() {
        let (looping, mut output) = player(4, true);
        // 2.5 turns of the 100 ms test sound (800 samples at 8 kHz).
        for _ in 0..2000 {
            output.next();
        }
        let p = progress("loop", &looping);
        assert_eq!(p.duration_ms, Some(100));
        assert!(p.position_ms < 100, "position {} ms", p.position_ms);
        assert!(!p.paused);
    }

    fn fade(duration: f64, easing: &str) -> Fade {
        Fade {
            duration,
            easing: easing.into(),
        }
    }

    const SECOND: Duration = Duration::from_secs(1);

    fn volume(players: &HashMap<String, AudioPlayer>) -> f32 {
        (players["a"].player.volume() * 1000.0).round() / 1000.0
    }

    #[test]
    fn a_fade_out_follows_its_curve_and_the_volumes_then_stops_the_sound() {
        let (mut sound, _out) = player(1, false);
        sound.base_volume = 0.8;
        assert!(!sound.fade_to(AfterFade::Stop, Some(&fade(2.0, "ease-in")), 0.5));
        let mut players = HashMap::from([("a".to_string(), sound)]);

        assert!(advance_fades(&mut players, SECOND, 0.5).is_empty());
        // Half way, ease-in has gone down by a quarter: 0.8 * 0.5 * 0.75.
        assert_eq!(volume(&players), 0.3);
        // The master moves during the fade: the fade goes on from there.
        players["a"].apply_volume(1.0);
        assert_eq!(volume(&players), 0.6);

        let stopped = advance_fades(&mut players, SECOND, 1.0);
        assert_eq!(stopped.len(), 1);
        assert_eq!(stopped[0].reason, AudioEndReason::Stopped);
        assert!(players.is_empty());
    }

    #[test]
    fn a_fade_waits_while_its_sound_is_paused() {
        let (mut sound, _out) = player(1, false);
        sound.gain = 0.0;
        sound.fade_to(AfterFade::Play, Some(&fade(2.0, "linear")), 1.0);
        let mut players = HashMap::from([("a".to_string(), sound)]);
        advance_fades(&mut players, SECOND, 1.0);
        assert_eq!(volume(&players), 0.5);

        players["a"].player.pause();
        advance_fades(&mut players, 5 * SECOND, 1.0);
        assert_eq!(volume(&players), 0.5);

        players["a"].player.play();
        advance_fades(&mut players, SECOND, 1.0);
        assert_eq!(volume(&players), 1.0);
        assert!(players["a"].fade.is_none());
    }

    #[test]
    fn a_fade_out_starts_from_where_a_fade_in_was() {
        let (mut sound, _out) = player(1, false);
        sound.gain = 0.0;
        sound.fade_to(AfterFade::Play, Some(&fade(4.0, "linear")), 1.0);
        sound.advance_fade(SECOND, 1.0);
        sound.fade_to(AfterFade::Stop, Some(&fade(1.0, "linear")), 1.0);
        sound.advance_fade(SECOND / 2, 1.0);
        assert!((sound.gain - 0.125).abs() < 1e-4, "{}", sound.gain);
    }

    #[test]
    fn stopping_a_paused_sound_does_not_wait_for_its_fade() {
        let (mut sound, _out) = player(1, false);
        sound.player.pause();
        assert!(sound.fade_to(AfterFade::Stop, Some(&fade(5.0, "linear")), 1.0));
    }

    /// A handler without sound card nor app, with these sounds playing. Its
    /// fades only move with `move_fades`.
    fn handler(sounds: [(&str, AudioPlayer); 2]) -> AudioHandler {
        let players = sounds.map(|(id, p)| (id.to_string(), p));
        AudioHandler {
            output: None,
            players: Arc::new(Mutex::new(HashMap::from(players))),
            master_volume: Arc::new(Mutex::new(1.0)),
            preloaded: Arc::default(),
            stop_generation: AtomicU64::new(0),
            next_play_id: AtomicU64::new(1),
            fader: OnceLock::from(std::thread::current()),
            on_ended: OnceLock::new(),
        }
    }

    #[test]
    fn the_end_of_a_pause_leaves_alone_the_sounds_paused_by_a_cue() {
        let (a, _out_a) = player(1, false);
        let (b, _out_b) = player(2, false);
        let audio = handler([("a", a), ("b", b)]);
        let paused = |id: &str| lock_or_recover(&audio.players)[id].player.is_paused();

        audio.hold(Some("a"), Some(&fade(1.0, "linear")));
        audio.move_fades(SECOND / 2);
        // The show pauses in the middle of the fade, which then goes on.
        audio.pause_with_show(None);
        assert!(paused("a") && paused("b"));
        audio.resume_with_show();
        assert!(!paused("a") && !paused("b"));
        audio.move_fades(SECOND);
        assert!(paused("a"));

        audio.pause_with_show(None);
        audio.resume_with_show();
        assert!(paused("a") && !paused("b"));

        audio.release(Some("a"), None);
        assert!(!paused("a"));
        assert_eq!(lock_or_recover(&audio.players)["a"].player.volume(), 1.0);
    }

    #[test]
    fn a_new_scene_lets_the_fade_outs_finish() {
        let (a, _out_a) = player(1, false);
        let (b, _out_b) = player(2, false);
        let audio = handler([("a", a), ("b", b)]);
        audio.stop(Some("a"), Some(&fade(2.0, "linear")));
        audio.stop_remaining();
        let left: Vec<String> = lock_or_recover(&audio.players).keys().cloned().collect();
        assert_eq!(left, ["a"]);
        audio.move_fades(2 * SECOND);
        assert!(lock_or_recover(&audio.players).is_empty());
    }

    /// Plays well past the 800 samples of the test sound.
    fn play_through(output: &mut rodio::queue::SourcesQueueOutput) {
        for _ in 0..20_000 {
            output.next();
        }
    }

    #[test]
    fn a_sound_played_to_the_end_is_removed_and_reported() {
        let (jingle, mut jingle_out) = player(7, false);
        let (paused, mut paused_out) = player(8, false);
        let (looping, mut looping_out) = player(9, true);
        paused.player.pause();
        let mut players = HashMap::from([
            ("jingle".to_string(), jingle),
            ("paused".to_string(), paused),
            ("looping".to_string(), looping),
        ]);

        assert!(take_finished(&mut players).is_empty(), "nothing ended yet");

        play_through(&mut jingle_out);
        play_through(&mut paused_out);
        play_through(&mut looping_out);

        assert_eq!(
            take_finished(&mut players),
            vec![AudioEnded {
                asset_id: "jingle".into(),
                play_id: 7,
                reason: AudioEndReason::Finished,
            }]
        );
        let mut left: Vec<_> = players.keys().cloned().collect();
        left.sort();
        assert_eq!(left, ["looping", "paused"]);
    }

    #[test]
    fn the_end_event_is_camel_case_with_a_kebab_case_reason() {
        let event = AudioEnded {
            asset_id: "a".into(),
            play_id: 3,
            reason: AudioEndReason::Finished,
        };
        assert_eq!(
            serde_json::to_string(&event).unwrap(),
            r#"{"assetId":"a","playId":3,"reason":"finished"}"#
        );
    }

    #[test]
    fn a_valid_file_is_playable_from_disk_and_from_memory() {
        let file = TempFile::new("ok.wav", &wav(800));
        assert!(check_playable(file_decoder(&file.path())).is_ok());
        let bytes = Arc::<[u8]>::from(wav(800));
        assert!(check_playable(memory_decoder(bytes, "ok.wav")).is_ok());
    }

    #[test]
    fn a_recognised_file_without_sound_is_reported() {
        let file = TempFile::new("empty.wav", &wav(0));
        assert_eq!(
            check_playable(file_decoder(&file.path())).unwrap_err(),
            NOTHING_DECODED
        );
    }

    #[test]
    fn preloading_reports_unplayable_files_and_keeps_to_the_budget() {
        let first = TempFile::new("a.wav", &wav(800));
        let second = TempFile::new("b.wav", &wav(800));
        let broken = TempFile::new("c.mp3", b"not audio at all");
        let budget = wav(800).len() as u64;

        let (loaded, result) = load_audio(
            vec![first.path(), second.path(), broken.path(), first.path()],
            budget,
        );

        assert_eq!(loaded.len(), 1);
        assert!(loaded.contains_key(&first.path()));
        assert_eq!(result.bytes, budget);
        assert_eq!(result.unplayable.len(), 1);
        assert_eq!(result.unplayable[0].path, broken.path());
    }
}
