#![deny(clippy::unwrap_used, clippy::expect_used)]

use serde::Serialize;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::{Duration, Instant};

const CHECK_WORKERS: usize = 8;
/// Windows can wait much longer than this on a network share that is down.
const CHECK_TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaFileStatus {
    Found,
    Missing,
    /// No answer before the timeout: the file may still exist.
    Unreachable,
}

fn probe(path: &str) -> MediaFileStatus {
    match Path::new(path).metadata() {
        Ok(metadata) if metadata.is_file() => MediaFileStatus::Found,
        _ => MediaFileStatus::Missing,
    }
}

/// Probes every path in the background and returns at the deadline at the
/// latest. A worker stuck on a dead share is abandoned and ends with the OS call.
fn check_paths<F>(paths: Vec<String>, timeout: Duration, probe: F) -> Vec<MediaFileStatus>
where
    F: Fn(&str) -> MediaFileStatus + Send + Sync + 'static,
{
    let total = paths.len();
    let paths = Arc::new(paths);
    let probe = Arc::new(probe);
    let next = Arc::new(AtomicUsize::new(0));
    let (sender, receiver) = mpsc::channel();

    for _ in 0..CHECK_WORKERS.min(total) {
        let (paths, probe, next, sender) = (
            Arc::clone(&paths),
            Arc::clone(&probe),
            Arc::clone(&next),
            sender.clone(),
        );
        thread::spawn(move || {
            while let Some(path) = paths.get(next.fetch_add(1, Ordering::Relaxed)) {
                if sender.send((path.clone(), probe(path))).is_err() {
                    break;
                }
            }
        });
    }
    drop(sender);

    let deadline = Instant::now() + timeout;
    let mut results = std::collections::HashMap::with_capacity(total);
    while results.len() < paths.len() {
        let remaining = deadline.saturating_duration_since(Instant::now());
        match receiver.recv_timeout(remaining) {
            Ok((path, status)) => {
                results.insert(path, status);
            }
            Err(_) => break,
        }
    }

    paths
        .iter()
        .map(|path| {
            results
                .get(path)
                .copied()
                .unwrap_or(MediaFileStatus::Unreachable)
        })
        .collect()
}

/// A dedicated command rather than the fs plugin: its scope refuses paths that
/// were not picked in a dialog during this session, and it has no timeout.
#[tauri::command]
pub async fn check_media_files(paths: Vec<String>) -> Result<Vec<MediaFileStatus>, String> {
    tauri::async_runtime::spawn_blocking(move || check_paths(paths, CHECK_TIMEOUT, probe))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_found_and_missing_files_in_order() {
        let existing = file!().to_string();
        let statuses = check_paths(
            vec!["does/not/exist.mp3".into(), existing],
            Duration::from_secs(5),
            |path| {
                if path.ends_with(".mp3") {
                    MediaFileStatus::Missing
                } else {
                    MediaFileStatus::Found
                }
            },
        );
        assert_eq!(statuses, [MediaFileStatus::Missing, MediaFileStatus::Found]);
    }

    #[test]
    fn a_hung_share_does_not_block_past_the_deadline() {
        let start = Instant::now();
        let statuses = check_paths(
            vec!["//dead/share/a.mp3".into()],
            Duration::from_millis(50),
            |_| {
                thread::sleep(Duration::from_secs(2));
                MediaFileStatus::Found
            },
        );
        assert_eq!(statuses, [MediaFileStatus::Unreachable]);
        assert!(start.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn real_probe_tells_files_from_directories() {
        assert_eq!(probe(file!()), probe("src/media.rs"));
        assert_eq!(probe("src"), MediaFileStatus::Missing);
        assert_eq!(probe("does/not/exist.mp3"), MediaFileStatus::Missing);
    }
}
