//! Where the live is, kept on disk so that a show can go on after a crash or a
//! power cut.
//!
//! `playback.rs` writes it at every cue, from a thread of its own. It is
//! removed when the live ends or StageCraft closes normally: if it is there at
//! the next launch, the show was interrupted, and the UI offers to resume it.
#![deny(clippy::unwrap_used, clippy::expect_used)]

use crate::levels::Masters;
use crate::project_file::write_atomic;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const FOLDER: &str = "recovery";
const FILE: &str = "live.json";

/// What the UI needs to open the show again (`LiveSession` in
/// `live-resume.ts`).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LiveSession {
    /// `None` for a project never saved.
    pub project_path: Option<String>,
    pub project_id: String,
    pub project_name: String,
    /// The DMX interface used, to connect it again.
    pub dmx_port: Option<String>,
    pub dmx_mode: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LivePosition {
    pub session: LiveSession,
    pub scene_id: String,
    pub scene_name: String,
    /// The cue that was about to play; the number of cues once the scene is
    /// over.
    pub cue_index: usize,
    /// Found again by its id if the project was changed since.
    pub cue_id: Option<String>,
    /// Absent from the files written before the masters were kept.
    #[serde(default)]
    pub masters: Option<Masters>,
    /// Unix time in milliseconds.
    pub saved_at: u64,
}

fn file(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join(FOLDER).join(FILE))
        .map_err(|e| e.to_string())
}

fn write_to(path: &Path, position: &LivePosition) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let content = serde_json::to_vec_pretty(position).map_err(io::Error::other)?;
    write_atomic(path, &content)
}

fn read_from(path: &Path) -> io::Result<Option<LivePosition>> {
    match fs::read(path) {
        Ok(content) => serde_json::from_slice(&content)
            .map(Some)
            .map_err(io::Error::other),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

fn remove(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// `None`: the live ended normally.
pub fn save(app: &AppHandle, position: Option<&LivePosition>) {
    let result = file(app).and_then(|path| {
        match position {
            Some(position) => write_to(&path, position),
            None => remove(&path),
        }
        .map_err(|e| e.to_string())
    });
    if let Err(e) = result {
        log::warn!("[Live position] Not saved: {}", e);
    }
}

/// The live interrupted by a crash, if any.
#[tauri::command(async)]
pub fn read_live_position(app: AppHandle) -> Result<Option<LivePosition>, String> {
    // The window was only reloaded: the show still runs.
    if app.state::<crate::playback::PlaybackEngine>().is_live() {
        return Ok(None);
    }
    read_from(&file(&app)?).map_err(|e| {
        log::warn!("[Live position] Cannot be read: {}", e);
        e.to_string()
    })
}

/// The operator does not want to resume the show.
#[tauri::command(async)]
pub fn clear_live_position(app: AppHandle) {
    save(&app, None);
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn a_position_is_read_back_until_it_is_removed() {
        let dir = std::env::temp_dir().join(format!("stagecraft-live-{}", std::process::id()));
        let path = dir.join(FILE);
        let _ = fs::remove_dir_all(&dir);
        assert_eq!(read_from(&path).unwrap(), None);

        let mut position = LivePosition {
            session: LiveSession {
                project_path: Some("C:/Show.theatre".into()),
                project_id: "p".into(),
                project_name: "Show".into(),
                dmx_port: Some("COM3".into()),
                dmx_mode: Some("auto".into()),
            },
            scene_id: "s".into(),
            scene_name: "Opening".into(),
            cue_index: 2,
            cue_id: Some("c".into()),
            masters: Some(Masters {
                light: 70,
                sound: 100,
            }),
            saved_at: 1,
        };
        write_to(&path, &position).unwrap();
        position.cue_index = 3;
        write_to(&path, &position).unwrap();
        assert_eq!(read_from(&path).unwrap(), Some(position));

        remove(&path).unwrap();
        remove(&path).unwrap();
        assert_eq!(read_from(&path).unwrap(), None);

        fs::write(&path, "{").unwrap();
        assert!(read_from(&path).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}
