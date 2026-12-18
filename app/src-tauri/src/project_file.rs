//! Project files on disk.
//!
//! - Atomic saves: the content is written to a temporary file, flushed to the
//!   disk, then renamed over the `.theatre` file. A crash or a power cut during
//!   a save leaves the previous file or the new one, never a truncated file.
//! - Backups: each save also goes to `Backups/` next to the project, where the
//!   last `BACKUPS_KEPT` versions are kept.
//! - Recovery copy: the unsaved project, written by the autosave in the app
//!   data folder, and offered back at the next launch after a crash.
#![deny(clippy::unwrap_used, clippy::expect_used)]

use crate::diagnostics::local_timestamp;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

/// Folder of the backups, next to the project file. Same value as
/// `BACKUP_FOLDER` in `project-file.ts`, which writes the media paths of a
/// backup relative to this folder.
const BACKUP_FOLDER: &str = "Backups";
const BACKUPS_KEPT: usize = 5;
const PROJECT_EXTENSION: &str = ".theatre";
/// `2026-11-10 14-03-22`
const STAMP_LENGTH: usize = 19;

/// On Windows, an antivirus or a sync client may hold the file for a moment.
const RENAME_ATTEMPTS: u32 = 10;
const RENAME_RETRY_DELAY: Duration = Duration::from_millis(100);

const RECOVERY_FOLDER: &str = "recovery";
const RECOVERY_PROJECT: &str = "project.theatre";
const RECOVERY_INFO: &str = "info.json";

// --- Atomic writes ----------------------------------------------------------

fn parent_dir(path: &Path) -> &Path {
    path.parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or(Path::new("."))
}

fn rename_with_retry(from: &Path, to: &Path) -> io::Result<()> {
    let mut attempt = 1;
    loop {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) if attempt < RENAME_ATTEMPTS && e.kind() == io::ErrorKind::PermissionDenied => {
                attempt += 1;
                thread::sleep(RENAME_RETRY_DELAY);
            }
            Err(e) => return Err(e),
        }
    }
}

/// Replaces the content of `path` in one step: there is always a complete
/// file at `path`, the old one or the new one.
pub fn write_atomic(path: &Path, content: &[u8]) -> io::Result<()> {
    let name = path
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "The path has no file name"))?;
    let dir = parent_dir(path);
    // In the same folder: a rename is only atomic within one volume.
    let temp = dir.join(format!(
        ".{}.{}.tmp",
        name.to_string_lossy(),
        std::process::id()
    ));

    let result = (|| {
        let mut file = File::create(&temp)?;
        file.write_all(content)?;
        file.sync_all()?;
        drop(file);
        rename_with_retry(&temp, path)
    })();

    match result {
        Ok(()) => {
            // Makes the rename itself durable. Not possible on Windows.
            #[cfg(unix)]
            if let Ok(dir) = File::open(dir) {
                let _ = dir.sync_all();
            }
            Ok(())
        }
        Err(e) => {
            let _ = fs::remove_file(&temp);
            Err(e)
        }
    }
}

// --- Backups ------------------------------------------------------------------

fn is_backup_of(file_name: &str, stem: &str) -> bool {
    file_name
        .strip_prefix(stem)
        .and_then(|rest| rest.strip_prefix(' '))
        .and_then(|rest| rest.strip_suffix(PROJECT_EXTENSION))
        .is_some_and(|stamp| {
            stamp.len() == STAMP_LENGTH
                && stamp.bytes().enumerate().all(|(i, b)| match i {
                    4 | 7 | 13 | 16 => b == b'-',
                    10 => b == b' ',
                    _ => b.is_ascii_digit(),
                })
        })
}

/// Removes the oldest backups of `stem` in `dir`, keeping `keep` of them.
fn prune_backups(dir: &Path, stem: &str, keep: usize) -> io::Result<()> {
    let mut backups: Vec<String> = fs::read_dir(dir)?
        .filter_map(Result::ok)
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| is_backup_of(name, stem))
        .collect();
    // Same prefix, then the date: the newest sort last.
    backups.sort();
    let excess = backups.len().saturating_sub(keep);
    for old in backups.iter().take(excess) {
        fs::remove_file(dir.join(old))?;
    }
    Ok(())
}

fn write_backup(project: &Path, content: &str, stamp: &str) -> io::Result<PathBuf> {
    let stem = project
        .file_stem()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "The path has no file name"))?
        .to_string_lossy()
        .into_owned();
    let dir = parent_dir(project).join(BACKUP_FOLDER);
    fs::create_dir_all(&dir)?;
    let backup = dir.join(format!("{stem} {stamp}{PROJECT_EXTENSION}"));
    write_atomic(&backup, content.as_bytes())?;
    prune_backups(&dir, &stem, BACKUPS_KEPT)?;
    Ok(backup)
}

// --- Files of an older format -------------------------------------------------

/// The format version of a project (files without one are version 1), or
/// `None` if this is not a project.
fn schema_version(content: &[u8]) -> Option<u64> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Versioned {
        #[serde(default = "first_version")]
        schema_version: u64,
    }
    fn first_version() -> u64 {
        1
    }
    let content = content.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(content);
    serde_json::from_slice::<Versioned>(content)
        .ok()
        .map(|v| v.schema_version)
}

/// Before a project is saved over a file of an older format, keeps that file as
/// `<name> (format 2).theatre`: older versions of StageCraft can still open it,
/// and it is never rotated out like the backups. Returns the copy, if one was
/// needed.
fn keep_older_format(path: &Path, content: &str) -> io::Result<Option<PathBuf>> {
    let current = match fs::read(path) {
        Ok(current) => current,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    };
    let (Some(old), Some(new)) = (schema_version(&current), schema_version(content.as_bytes()))
    else {
        return Ok(None);
    };
    if old >= new {
        return Ok(None);
    }
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let mut n = 1;
    loop {
        let suffix = if n == 1 {
            String::new()
        } else {
            format!(" {n}")
        };
        let copy =
            parent_dir(path).join(format!("{stem} (format {old}{suffix}){PROJECT_EXTENSION}"));
        match fs::read(&copy) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                write_atomic(&copy, &current)?;
                return Ok(Some(copy));
            }
            Err(e) => return Err(e),
            // Kept by an earlier save.
            Ok(kept) if kept == current => return Ok(Some(copy)),
            Ok(_) => n += 1,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveOutcome {
    /// Copy of the file as it was before its conversion to a newer format.
    original_kept: Option<String>,
    /// The project was saved, but its backup could not be written.
    backup_error: Option<String>,
}

/// Saves a project atomically, then a backup of it. `backup_content` is the
/// same project with media paths relative to the backup folder.
/// `async`: a slow network share must not block the main thread.
#[tauri::command(async)]
pub fn save_project_file(
    path: String,
    content: String,
    backup_content: Option<String>,
) -> Result<SaveOutcome, String> {
    let path = PathBuf::from(path);
    // Never over the only copy of the original: without it, nothing is saved.
    let original_kept = keep_older_format(&path, &content).map_err(|e| {
        log::error!("[Project] Original of {} not kept: {}", path.display(), e);
        format!("The original file could not be copied before its conversion: {e}")
    })?;
    write_atomic(&path, content.as_bytes()).map_err(|e| {
        log::error!("[Project] Save failed for {}: {}", path.display(), e);
        e.to_string()
    })?;
    log::info!("[Project] Saved {}", path.display());

    let backup_error = backup_content.and_then(|backup| {
        write_backup(&path, &backup, &local_timestamp(' '))
            .map_err(|e| {
                log::warn!("[Project] Backup failed for {}: {}", path.display(), e);
                e.to_string()
            })
            .err()
    });
    Ok(SaveOutcome {
        original_kept: original_kept.map(|copy| copy.to_string_lossy().into_owned()),
        backup_error,
    })
}

// --- Recovery copy --------------------------------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryInfo {
    /// File the project came from, `None` for a project never saved.
    project_path: Option<String>,
    project_name: String,
    /// Unix time in milliseconds.
    saved_at: u64,
}

#[derive(Serialize)]
pub struct Recovery {
    info: RecoveryInfo,
    content: String,
}

fn recovery_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join(RECOVERY_FOLDER))
        .map_err(|e| e.to_string())
}

fn write_recovery_in(
    dir: &Path,
    content: &str,
    project_path: Option<String>,
    project_name: String,
) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    let info = RecoveryInfo {
        project_path,
        project_name,
        saved_at: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_millis() as u64),
    };
    let info = serde_json::to_vec_pretty(&info).map_err(io::Error::other)?;
    // The project first: a recovery is only read when its info exists.
    write_atomic(&dir.join(RECOVERY_PROJECT), content.as_bytes())?;
    write_atomic(&dir.join(RECOVERY_INFO), &info)
}

fn read_recovery_in(dir: &Path) -> io::Result<Option<Recovery>> {
    let info = match fs::read(dir.join(RECOVERY_INFO)) {
        Ok(info) => info,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    };
    let info: RecoveryInfo = serde_json::from_slice(&info).map_err(io::Error::other)?;
    let content = fs::read_to_string(dir.join(RECOVERY_PROJECT))?;
    Ok(Some(Recovery { info, content }))
}

fn clear_recovery_in(dir: &Path) -> io::Result<()> {
    for name in [RECOVERY_INFO, RECOVERY_PROJECT] {
        match fs::remove_file(dir.join(name)) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
    }
    Ok(())
}

/// Keeps a copy of the unsaved project, offered back after a crash.
#[tauri::command(async)]
pub fn write_recovery(
    app: AppHandle,
    content: String,
    project_path: Option<String>,
    project_name: String,
) -> Result<(), String> {
    let dir = recovery_dir(&app)?;
    write_recovery_in(&dir, &content, project_path, project_name).map_err(|e| {
        log::warn!("[Recovery] Cannot write the recovery copy: {}", e);
        e.to_string()
    })
}

/// The recovery copy left by a session that did not end normally, if any.
#[tauri::command(async)]
pub fn read_recovery(app: AppHandle) -> Result<Option<Recovery>, String> {
    let dir = recovery_dir(&app)?;
    read_recovery_in(&dir).map_err(|e| {
        log::warn!("[Recovery] Cannot read the recovery copy: {}", e);
        e.to_string()
    })
}

#[tauri::command(async)]
pub fn clear_recovery(app: AppHandle) -> Result<(), String> {
    let dir = recovery_dir(&app)?;
    clear_recovery_in(&dir).map_err(|e| e.to_string())
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static NEXT_DIR: AtomicUsize = AtomicUsize::new(0);

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            let id = NEXT_DIR.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir()
                .join(format!("stagecraft-project-{}-{id}", std::process::id()));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn names(&self, sub: &str) -> Vec<String> {
            let mut names: Vec<String> = fs::read_dir(self.0.join(sub))
                .unwrap()
                .map(|e| e.unwrap().file_name().into_string().unwrap())
                .collect();
            names.sort();
            names
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn the_original_is_kept_before_a_conversion() {
        let dir = TempDir::new();
        let path = dir.0.join("Show.theatre");
        let old = "\u{feff}{\"schemaVersion\": 2, \"name\": \"Show\"}";
        let new = r#"{"schemaVersion": 3, "name": "Show"}"#;
        // A new project has nothing to keep.
        assert!(keep_older_format(&path, new).unwrap().is_none());

        fs::write(&path, old).unwrap();
        for _ in 0..2 {
            let copy = keep_older_format(&path, new).unwrap().unwrap();
            assert_eq!(fs::read_to_string(copy).unwrap(), old);
        }
        assert_eq!(dir.names(""), ["Show (format 2).theatre", "Show.theatre"]);

        // Another old file with the same name never replaces the first copy.
        fs::write(&path, r#"{"name": "Other"}"#).unwrap();
        keep_older_format(&path, new).unwrap();
        fs::write(&path, r#"{"schemaVersion": 2, "name": "Other"}"#).unwrap();
        keep_older_format(&path, new).unwrap();
        assert_eq!(
            dir.names(""),
            [
                "Show (format 1).theatre",
                "Show (format 2 2).theatre",
                "Show (format 2).theatre",
                "Show.theatre"
            ]
        );

        // Already converted: nothing more to keep.
        fs::write(&path, new).unwrap();
        assert!(keep_older_format(&path, new).unwrap().is_none());
    }

    #[test]
    fn an_atomic_write_replaces_the_file_and_leaves_no_temporary_file() {
        let dir = TempDir::new();
        let path = dir.0.join("Show.theatre");
        fs::write(&path, "old").unwrap();

        write_atomic(&path, b"new").unwrap();

        assert_eq!(fs::read_to_string(&path).unwrap(), "new");
        assert_eq!(dir.names(""), vec!["Show.theatre"]);
    }

    #[test]
    fn a_failed_write_keeps_the_previous_file() {
        let dir = TempDir::new();
        // A folder in the way: the rename fails.
        let path = dir.0.join("Show.theatre");
        fs::create_dir(&path).unwrap();
        fs::write(path.join("inside"), "kept").unwrap();

        assert!(write_atomic(&path, b"new").is_err());

        assert_eq!(fs::read_to_string(path.join("inside")).unwrap(), "kept");
        assert_eq!(dir.names(""), vec!["Show.theatre"]);
    }

    #[test]
    fn backups_are_recognised_by_their_exact_name() {
        assert!(is_backup_of("Show 2026-11-10 14-03-22.theatre", "Show"));
        assert!(!is_backup_of("Show 2 2026-11-10 14-03-22.theatre", "Show"));
        assert!(!is_backup_of(
            "Show 2026-11-10 14-03-22.theatre.tmp",
            "Show"
        ));
        assert!(!is_backup_of("Show.theatre", "Show"));
        assert!(is_backup_of("Show 2 2026-11-10 14-03-22.theatre", "Show 2"));
    }

    #[test]
    fn only_the_last_backups_are_kept() {
        let dir = TempDir::new();
        let project = dir.0.join("Show.theatre");
        let other = dir
            .0
            .join(BACKUP_FOLDER)
            .join("Show 2 2026-01-01 00-00-00.theatre");
        fs::create_dir_all(other.parent().unwrap()).unwrap();
        fs::write(&other, "other project").unwrap();

        for second in 0..BACKUPS_KEPT + 2 {
            let stamp = format!("2026-11-10 14-03-{second:02}");
            write_backup(&project, &format!("v{second}"), &stamp).unwrap();
        }

        let names = dir.names(BACKUP_FOLDER);
        assert_eq!(names.len(), BACKUPS_KEPT + 1);
        assert!(names.contains(&"Show 2 2026-01-01 00-00-00.theatre".to_string()));
        assert!(!names.contains(&"Show 2026-11-10 14-03-00.theatre".to_string()));
        assert!(!names.contains(&"Show 2026-11-10 14-03-01.theatre".to_string()));
        let newest = dir
            .0
            .join(BACKUP_FOLDER)
            .join("Show 2026-11-10 14-03-06.theatre");
        assert_eq!(fs::read_to_string(newest).unwrap(), "v6");
    }

    #[test]
    fn the_recovery_copy_round_trips_and_clears() {
        let dir = TempDir::new();
        let recovery = dir.0.join(RECOVERY_FOLDER);
        assert!(read_recovery_in(&recovery).unwrap().is_none());

        write_recovery_in(
            &recovery,
            "{}",
            Some("C:/Show.theatre".into()),
            "Show".into(),
        )
        .unwrap();
        let read = read_recovery_in(&recovery).unwrap().unwrap();
        assert_eq!(read.content, "{}");
        assert_eq!(read.info.project_name, "Show");
        assert_eq!(read.info.project_path.as_deref(), Some("C:/Show.theatre"));
        assert!(read.info.saved_at > 0);

        clear_recovery_in(&recovery).unwrap();
        assert!(read_recovery_in(&recovery).unwrap().is_none());
        // Clearing twice is not an error.
        clear_recovery_in(&recovery).unwrap();
    }
}
