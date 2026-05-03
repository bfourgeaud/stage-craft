use std::collections::HashMap;
use std::fs::File;
use std::io::BufReader;
use std::sync::{Arc, Mutex};
use rodio::{Decoder, DeviceSinkBuilder, Player, MixerDeviceSink, source::Source, mixer::Mixer};
use tauri::State;

pub struct AudioHandler {
    // DOIT rester en vie pour que l'OS continue de diffuser du son
    _sink_handle: MixerDeviceSink,
    // On garde une référence au mixer pour pouvoir ajouter des sons
    mixer: Mixer,
    // On stocke les players par ID pour pouvoir faire .stop() ou changer le volume
    players: Arc<Mutex<HashMap<String, Player>>>,
}

impl AudioHandler {
    pub fn new() -> Self {
        // Initialisation du périphérique de sortie par défaut
        let sink_handle = DeviceSinkBuilder::open_default_sink()
            .expect("Impossible d'ouvrir le flux audio par défaut");
        
        let mixer = (*sink_handle.mixer()).clone();

        Self {
            _sink_handle: sink_handle,
            mixer,
            players: Arc::new(Mutex::new(HashMap::new())),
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
    let mut players = state.players.lock().unwrap();

    // Arrêter le son précédent avec le même ID s'il existe
    if let Some(old_player) = players.remove(&asset_id) {
        old_player.stop();
    }

    // 1. Créer un Player connecté au mixer global
    let player = Player::connect_new(&state.mixer);
    player.set_volume(volume);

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
    players.insert(asset_id, player);

    Ok(())
}

#[tauri::command]
pub fn stop_audio(asset_id: String, state: State<'_, AudioHandler>) {
    let mut players = state.players.lock().unwrap();
    if let Some(player) = players.remove(&asset_id) {
        player.stop();
    }
}

#[tauri::command]
pub fn pause_audio(asset_id: String, state: State<'_, AudioHandler>) {
    let players = state.players.lock().unwrap();
    if let Some(player) = players.get(&asset_id) {
        player.pause();
    }
}

#[tauri::command]
pub fn pause_all_audio(state: State<'_, AudioHandler>) {
    let players = state.players.lock().unwrap();
    for player in players.values() {
        player.pause();
    }
}


#[tauri::command]
pub fn resume_audio(asset_id: String, state: State<'_, AudioHandler>) {
    let players = state.players.lock().unwrap();
    if let Some(player) = players.get(&asset_id) {
        player.play();
    }
}

#[tauri::command]
pub fn resume_all_audio(state: State<'_, AudioHandler>) {
    let players = state.players.lock().unwrap();
    for player in players.values() {
        player.play();
    }
}

#[tauri::command]
pub fn stop_all_audio(state: State<'_, AudioHandler>) {
    let mut players = state.players.lock().unwrap();
    // On vide le hashmap, ce qui drop les players et arrête les sons
    players.clear();
}

#[tauri::command]
pub fn set_volume_audio(asset_id: String, volume: f32, state: State<'_, AudioHandler>) {
    let players = state.players.lock().unwrap();
    if let Some(player) = players.get(&asset_id) {
        player.set_volume(volume);
    }
}

#[tauri::command]
pub fn set_volume_all_audio(volume: f32, state: State<'_, AudioHandler>) {
    let players = state.players.lock().unwrap();
    for player in players.values() {
        player.set_volume(volume);
    }
}