// Pas de panique dans le chemin audio : un `unwrap` sur un mutex empoisonné
// couperait le son en pleine représentation. Vérifié par clippy en CI.
#![deny(clippy::unwrap_used, clippy::expect_used)]

use crate::dmx::lock_or_recover;
use rodio::{mixer::Mixer, source::Source, Decoder, DeviceSinkBuilder, MixerDeviceSink, Player};
use serde::Serialize;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufReader, Cursor, Read, Seek};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

pub struct AudioPlayer {
    pub player: Player,
    pub base_volume: f32,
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

/// Time between two volume steps of a fade-out.
const FADE_STEP: Duration = Duration::from_millis(50);

/// Sets the volume of one step of a fade-out (`remaining` goes from 1 to 0).
/// False when this playback is gone: stopped, ended or replaced.
fn fade_step(
    players: &HashMap<String, AudioPlayer>,
    asset_id: &str,
    play_id: u64,
    master: f32,
    remaining: f32,
) -> bool {
    match players.get(asset_id) {
        Some(p) if p.play_id == play_id => {
            p.player
                .set_volume(p.base_volume * master * remaining.clamp(0.0, 1.0));
            true
        }
        _ => false,
    }
}

/// Removes this playback, if it is still the one playing the asset.
fn take_playback(
    players: &mut HashMap<String, AudioPlayer>,
    asset_id: &str,
    play_id: u64,
) -> Option<AudioEnded> {
    if players.get(asset_id)?.play_id != play_id {
        return None;
    }
    let p = players.remove(asset_id)?;
    p.player.stop();
    Some(ended(asset_id.to_string(), &p, AudioEndReason::Stopped))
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

pub struct AudioHandler {
    /// `None` when no sound card could be opened: the app still starts (the
    /// lights and the projection work), sounds fail with a clear message and
    /// the pre-show check says it.
    output: Option<AudioOutput>,
    players: Arc<Mutex<HashMap<String, AudioPlayer>>>,
    pub master_volume: Arc<Mutex<f32>>,
    /// Files loaded before the show (still compressed), by path.
    preloaded: Arc<Mutex<HashMap<String, Arc<[u8]>>>>,
    /// Incremented by `stop_all_audio`: a sound still being opened when the
    /// operator stops everything must not start afterwards.
    stop_generation: AtomicU64,
    next_play_id: AtomicU64,
    /// Set once the app runs; `audio-ended` events need it.
    app: OnceLock<AppHandle>,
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
            app: OnceLock::new(),
        }
    }

    /// Tells the UI which sounds are no longer playing. Called without the
    /// `players` lock: emitting must never hold back a play or a stop.
    fn report_ended(&self, ended: Vec<AudioEnded>) {
        let Some(app) = self.app.get() else { return };
        for event in ended {
            if let Err(e) = app.emit(AUDIO_ENDED_EVENT, &event) {
                log::warn!("[Audio] End of {} not reported: {}", event.asset_id, e);
            }
        }
    }
}

/// Starts the thread that removes the sounds played to the end and reports
/// them (`audio-ended`), so the UI no longer shows them as playing.
pub fn spawn_end_watcher(app: AppHandle) {
    let handle = app.clone();
    if app.state::<AudioHandler>().app.set(handle).is_err() {
        return; // Already started.
    }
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

impl AudioHandler {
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
        generation: u64,
    ) -> Result<u64, String> {
        let Some(output) = &self.output else {
            return Err(NO_OUTPUT.to_string());
        };
        let play_id = self.next_play_id.fetch_add(1, Ordering::Relaxed);
        // Ordre des verrous : `master_volume` est lu (et relâché) AVANT de prendre
        // `players`, comme dans `set_volume_audio`. `set_master_volume` les prend dans
        // l'ordre master_volume -> players : les prendre à l'envers ici pourrait bloquer.
        let master = *lock_or_recover(&self.master_volume);
        let preloaded = lock_or_recover(&self.preloaded).get(path).cloned();

        // Opened and decoded without holding `players`, so stop and pause stay instant.
        let (player, duration) = match preloaded {
            Some(bytes) => start_player(
                &output.mixer,
                memory_decoder(bytes, path)?,
                volume * master,
                loop_asset,
            ),
            None => start_player(
                &output.mixer,
                file_decoder(path)?,
                volume * master,
                loop_asset,
            ),
        };

        let new_player = AudioPlayer {
            player,
            base_volume: volume,
            play_id,
            duration,
        };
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

        Ok(play_id)
    }

    /// `None`: every sound.
    pub fn pause(&self, asset_id: Option<&str>) {
        self.each(asset_id, |p| p.player.pause());
    }

    /// `None`: every sound.
    pub fn resume(&self, asset_id: Option<&str>) {
        self.each(asset_id, |p| p.player.play());
    }

    fn each(&self, asset_id: Option<&str>, act: impl Fn(&AudioPlayer)) {
        let players = lock_or_recover(&self.players);
        players
            .iter()
            .filter(|(id, _)| asset_id.is_none_or(|wanted| wanted == id.as_str()))
            .for_each(|(_, player)| act(player));
    }

    pub fn stop(&self, asset_id: &str) {
        let stopped = lock_or_recover(&self.players).remove(asset_id).map(|p| {
            p.player.stop();
            ended(asset_id.to_string(), &p, AudioEndReason::Stopped)
        });
        self.report_ended(stopped.into_iter().collect());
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
    state.play(asset_id, &path, volume, loop_asset, generation)
}

/// Position of every sound playing, for the progress bars of the live view.
#[tauri::command]
pub fn get_audio_progress(state: State<'_, AudioHandler>) -> Vec<AudioProgress> {
    lock_or_recover(&state.players)
        .iter()
        .map(|(id, p)| progress(id, p))
        .collect()
}

/// Lowers the sound to silence over `duration_ms`, then stops it. A new
/// playback of the same asset in the meantime is left alone.
#[tauri::command]
pub fn fade_out_audio(asset_id: String, duration_ms: u64, app: AppHandle) {
    let play_id = {
        let state = app.state::<AudioHandler>();
        let players = lock_or_recover(&state.players);
        match players.get(&asset_id) {
            Some(p) => p.play_id,
            None => return,
        }
    };
    let steps = (duration_ms / FADE_STEP.as_millis() as u64).max(1);
    let stop_now = {
        let (app, asset_id) = (app.clone(), asset_id.clone());
        move || {
            let state = app.state::<AudioHandler>();
            let stopped = take_playback(&mut lock_or_recover(&state.players), &asset_id, play_id);
            state.report_ended(stopped.into_iter().collect());
        }
    };
    // Its own thread: the sleeps must not hold a Tauri worker.
    let spawned = std::thread::Builder::new()
        .name("audio-fade-out".into())
        .spawn({
            let stop_now = stop_now.clone();
            move || {
                for step in 1..=steps {
                    std::thread::sleep(FADE_STEP);
                    let state = app.state::<AudioHandler>();
                    // Same lock order as everywhere: master volume, then players.
                    let master = *lock_or_recover(&state.master_volume);
                    let remaining = 1.0 - step as f32 / steps as f32;
                    let players = lock_or_recover(&state.players);
                    if !fade_step(&players, &asset_id, play_id, master, remaining) {
                        return;
                    }
                }
                stop_now();
            }
        });
    if let Err(e) = spawned {
        log::error!("[Audio] Fade-out failed, stopping at once: {}", e);
        stop_now();
    }
}

#[tauri::command]
pub fn stop_audio(asset_id: String, state: State<'_, AudioHandler>) {
    state.stop(&asset_id);
}

#[tauri::command]
pub fn pause_audio(asset_id: String, state: State<'_, AudioHandler>) {
    state.pause(Some(&asset_id));
}

#[tauri::command]
pub fn resume_audio(asset_id: String, state: State<'_, AudioHandler>) {
    state.resume(Some(&asset_id));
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

#[tauri::command]
pub fn set_volume_audio(asset_id: String, volume: f32, state: State<'_, AudioHandler>) {
    let master = *lock_or_recover(&state.master_volume);
    let mut players = lock_or_recover(&state.players);
    if let Some(p) = players.get_mut(&asset_id) {
        p.base_volume = volume;
        p.player.set_volume(volume * master);
    }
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

#[tauri::command]
pub fn set_master_volume(volume: f32, state: State<'_, AudioHandler>) {
    let mut master_lock = lock_or_recover(&state.master_volume);
    *master_lock = volume;

    let players = lock_or_recover(&state.players);
    for p in players.values() {
        // Applique le nouveau calcul sur chaque player rodio
        p.player.set_volume(p.base_volume * volume);
    }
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

    #[test]
    fn a_fade_out_only_touches_its_own_playback() {
        let (sound, _out) = player(1, false);
        let mut players = HashMap::from([("a".to_string(), sound)]);

        assert!(fade_step(&players, "a", 1, 0.5, 0.5));
        assert!((players["a"].player.volume() - 0.25).abs() < 1e-6);
        // Replaced by a new playback of the same sound: the fade stops.
        assert!(!fade_step(&players, "a", 2, 1.0, 0.0));
        assert!(take_playback(&mut players, "a", 2).is_none());
        assert_eq!(
            take_playback(&mut players, "a", 1),
            Some(AudioEnded {
                asset_id: "a".into(),
                play_id: 1,
                reason: AudioEndReason::Stopped,
            })
        );
        assert!(players.is_empty());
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
