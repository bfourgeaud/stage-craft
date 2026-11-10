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
        Some(bytes) => {
            let decoder = Decoder::try_from(Cursor::new(bytes)).map_err(|e| e.to_string())?;
            start_player(&state.mixer, decoder, volume * master, loop_asset)
        }
        None => {
            let file = File::open(&path).map_err(|e| e.to_string())?;
            let decoder = Decoder::try_from(BufReader::new(file)).map_err(|e| e.to_string())?;
            start_player(&state.mixer, decoder, volume * master, loop_asset)
        }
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

#[tauri::command]
pub fn stop_all_audio(state: State<'_, AudioHandler>) {
    let mut players = lock_or_recover(&state.players);
    // Under the `players` lock: `play_audio` checks it under the same lock.
    state.stop_generation.fetch_add(1, Ordering::SeqCst);
    // On vide le hashmap, ce qui drop les players et arrête les sons
    players.clear();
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

/// Loads the files in memory, within `budget_bytes`, replacing the previous set.
/// The first GO then starts without touching the disk.
#[tauri::command]
pub async fn preload_audio(
    paths: Vec<String>,
    budget_bytes: u64,
    state: State<'_, AudioHandler>,
) -> Result<AudioPreload, String> {
    let preloaded = Arc::clone(&state.preloaded);
    tauri::async_runtime::spawn_blocking(move || {
        let mut loaded = HashMap::new();
        let mut bytes = 0;
        for path in paths {
            let Ok(size) = fs::metadata(&path).map(|m| m.len()) else {
                continue;
            };
            if loaded.contains_key(&path) || bytes + size > budget_bytes {
                continue;
            }
            if let Ok(data) = fs::read(&path) {
                bytes += data.len() as u64;
                loaded.insert(path, Arc::<[u8]>::from(data));
            }
        }
        let result = AudioPreload {
            loaded: loaded.keys().cloned().collect(),
            bytes,
        };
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
