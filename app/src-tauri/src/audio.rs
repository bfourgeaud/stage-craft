// Pas de panique dans le chemin audio : un `unwrap` sur un mutex empoisonné
// couperait le son en pleine représentation. Vérifié par clippy en CI.
#![deny(clippy::unwrap_used, clippy::expect_used)]

use crate::dmx::lock_or_recover;
use rodio::{mixer::Mixer, source::Source, Decoder, DeviceSinkBuilder, MixerDeviceSink, Player};
use std::collections::HashMap;
use std::fs::File;
use std::io::BufReader;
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
        }
    }
}

#[tauri::command]
pub fn play_audio(
    asset_id: String,
    path: String,
    volume: f32,
    loop_asset: bool,
    state: State<'_, AudioHandler>,
) -> Result<(), String> {
    // Ordre des verrous : `master_volume` est lu (et relâché) AVANT de prendre
    // `players`, comme dans `set_volume_audio`. `set_master_volume` les prend dans
    // l'ordre master_volume -> players : les prendre à l'envers ici pourrait bloquer.
    let master = *lock_or_recover(&state.master_volume);
    let mut players = lock_or_recover(&state.players);

    // Arrêter le son précédent avec le même ID s'il existe
    if let Some(old_player) = players.remove(&asset_id) {
        old_player.player.stop();
    }

    // 1. Créer un Player connecté au mixer global
    let player = Player::connect_new(&state.mixer);
    player.set_volume(volume * master);

    // 2. Charger et décoder le fichier
    let file = File::open(&path).map_err(|e| e.to_string())?;
    let reader = BufReader::new(file);
    let source = Decoder::try_from(reader).map_err(|e| e.to_string())?;

    // 3. Gérer le bouclage et ajouter au player
    if loop_asset {
        player.append(source.repeat_infinite());
    } else {
        player.append(source);
    }

    // 4. Stocker le player pour garder la lecture active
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
