// Pas de panique dans le chemin audio : un `unwrap` sur un mutex empoisonné
// couperait le son en pleine représentation. Vérifié par clippy en CI.
#![deny(clippy::unwrap_used, clippy::expect_used)]

use crate::dmx::lock_or_recover;
use rodio::{mixer::Mixer, source::Source, Decoder, DeviceSinkBuilder, MixerDeviceSink, Player};
use serde::Serialize;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufReader, Cursor, Read, Seek};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::State;

pub struct AudioPlayer {
    pub player: Player,
    pub base_volume: f32,
}

pub struct AudioHandler {
    _sink_handle: MixerDeviceSink,
    mixer: Mixer,
    players: Arc<Mutex<HashMap<String, AudioPlayer>>>,
    pub master_volume: Arc<Mutex<f32>>,
    /// Files loaded before the show (still compressed), by path.
    preloaded: Arc<Mutex<HashMap<String, Arc<[u8]>>>>,
    /// Incremented by `stop_all_audio`: a sound still being opened when the
    /// operator stops everything must not start afterwards.
    stop_generation: AtomicU64,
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

fn start_player<R>(mixer: &Mixer, decoder: Decoder<R>, volume: f32, loop_asset: bool) -> Player
where
    R: Read + Seek + Send + Sync + 'static,
{
    let player = Player::connect_new(mixer);
    // Set before appending: playback starts with the first source.
    player.set_volume(volume);
    if loop_asset {
        player.append(decoder.repeat_infinite());
    } else {
        player.append(decoder);
    }
    player
}

impl AudioHandler {
    // Exception assumée : appelé une seule fois au démarrage, avant toute
    // représentation. Sans carte son, l'app ne démarre pas (à revoir : TODO §2,
    // pre-show check).
    #[allow(clippy::expect_used)]
    pub fn new() -> Self {
        // Initialisation du périphérique de sortie par défaut
        let sink_handle = DeviceSinkBuilder::open_default_sink()
            .expect("Impossible d'ouvrir le flux audio par défaut");

        let mixer = (*sink_handle.mixer()).clone();

        Self {
            _sink_handle: sink_handle,
            mixer,
            players: Arc::new(Mutex::new(HashMap::new())),
            master_volume: Arc::new(Mutex::new(1.0)),
            preloaded: Arc::new(Mutex::new(HashMap::new())),
            stop_generation: AtomicU64::new(0),
        }
    }
}

// `async`: a synchronous command runs on the main thread, and opening a file on
// a slow share would hold back every other command, including the stops.
#[tauri::command(async)]
pub fn play_audio(
    asset_id: String,
    path: String,
    volume: f32,
    loop_asset: bool,
    state: State<'_, AudioHandler>,
) -> Result<(), String> {
    let generation = state.stop_generation.load(Ordering::SeqCst);
    // Ordre des verrous : `master_volume` est lu (et relâché) AVANT de prendre
    // `players`, comme dans `set_volume_audio`. `set_master_volume` les prend dans
    // l'ordre master_volume -> players : les prendre à l'envers ici pourrait bloquer.
    let master = *lock_or_recover(&state.master_volume);
    let preloaded = lock_or_recover(&state.preloaded).get(&path).cloned();

    // Opened and decoded without holding `players`, so stop and pause stay instant.
    let player = match preloaded {
        Some(bytes) => start_player(
            &state.mixer,
            memory_decoder(bytes, &path)?,
            volume * master,
            loop_asset,
        ),
        None => start_player(
            &state.mixer,
            file_decoder(&path)?,
            volume * master,
            loop_asset,
        ),
    };

    let mut players = lock_or_recover(&state.players);
    if state.stop_generation.load(Ordering::SeqCst) != generation {
        player.stop();
        return Ok(());
    }

    // Arrêter le son précédent avec le même ID s'il existe
    if let Some(old_player) = players.remove(&asset_id) {
        old_player.player.stop();
    }

    // Stocker le player pour garder la lecture active
    players.insert(
        asset_id,
        AudioPlayer {
            player,
            base_volume: volume,
        },
    );

    Ok(())
}

#[tauri::command]
pub fn stop_audio(asset_id: String, state: State<'_, AudioHandler>) {
    let mut players = lock_or_recover(&state.players);
    if let Some(p) = players.remove(&asset_id) {
        p.player.stop();
    }
}

#[tauri::command]
pub fn pause_audio(asset_id: String, state: State<'_, AudioHandler>) {
    let players = lock_or_recover(&state.players);
    if let Some(p) = players.get(&asset_id) {
        p.player.pause();
    }
}

#[tauri::command]
pub fn pause_all_audio(state: State<'_, AudioHandler>) {
    let players = lock_or_recover(&state.players);
    for p in players.values() {
        p.player.pause();
    }
}

#[tauri::command]
pub fn resume_audio(asset_id: String, state: State<'_, AudioHandler>) {
    let players = lock_or_recover(&state.players);
    if let Some(p) = players.get(&asset_id) {
        p.player.play();
    }
}

#[tauri::command]
pub fn resume_all_audio(state: State<'_, AudioHandler>) {
    let players = lock_or_recover(&state.players);
    for p in players.values() {
        p.player.play();
    }
}

impl AudioHandler {
    /// Stops every sound, including one still being opened.
    pub fn stop_all(&self) {
        let mut players = lock_or_recover(&self.players);
        // Under the `players` lock: `play_audio` checks it under the same lock.
        self.stop_generation.fetch_add(1, Ordering::SeqCst);
        // On vide le hashmap, ce qui drop les players et arrête les sons
        players.clear();
    }
}

#[tauri::command]
pub fn stop_all_audio(state: State<'_, AudioHandler>) {
    state.stop_all();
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

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::atomic::AtomicUsize;

    static NEXT_FILE: AtomicUsize = AtomicUsize::new(0);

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
