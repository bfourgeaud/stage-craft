//! The light and sound masters of the live.
//!
//! Their values live in the DMX and audio engines. The screen and the MIDI
//! controller both change them here, so there is only one value of each.
#![deny(clippy::unwrap_used, clippy::expect_used)]

use crate::audio::AudioHandler;
use crate::dmx::DmxManager;
use crate::playback::PlaybackEngine;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

// Same name as in `constants.ts`.
const LEVELS_EVENT: &str = "levels";

/// In percent.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Masters {
    pub light: u8,
    pub sound: u8,
}

/// The last sound started, if it is still there.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SoundLevel {
    pub asset_id: String,
    /// From 0 to 1.
    pub volume: f32,
}

/// `levelsSchema` in `use-app-events.ts`.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Levels {
    #[serde(flatten)]
    masters: Masters,
    current_sound: Option<SoundLevel>,
}

/// A level from 0 to 1, in percent.
pub fn percent(level: f32) -> u8 {
    (level.clamp(0.0, 1.0) * 100.0).round() as u8
}

pub fn masters(app: &AppHandle) -> Masters {
    Masters {
        light: app.state::<DmxManager>().master_percent(),
        sound: percent(app.state::<AudioHandler>().master()),
    }
}

fn levels(app: &AppHandle) -> Levels {
    Levels {
        masters: masters(app),
        current_sound: app.state::<AudioHandler>().last_sound(),
    }
}

pub fn set_light(app: &AppHandle, percent: u8) {
    app.state::<DmxManager>().set_master_percent(percent);
    app.state::<PlaybackEngine>().masters_changed();
}

pub fn set_sound(app: &AppHandle, percent: u8) {
    let level = f32::from(percent.min(100)) / 100.0;
    app.state::<AudioHandler>().set_master(level);
    app.state::<PlaybackEngine>().masters_changed();
}

/// For a change that does not come from the screen.
pub fn emit(app: &AppHandle) {
    if let Err(e) = app.emit(LEVELS_EVENT, levels(app)) {
        log::warn!("[Levels] Not sent: {}", e);
    }
}

// Not `async`: the values of a slider must be applied in order.
#[tauri::command]
pub fn set_light_master(percent: u8, app: AppHandle) {
    set_light(&app, percent);
}

#[tauri::command]
pub fn set_sound_master(percent: u8, app: AppHandle) {
    set_sound(&app, percent);
}

/// For a UI that just (re)loaded.
#[tauri::command(async)]
pub fn get_levels(app: AppHandle) -> Levels {
    levels(&app)
}
