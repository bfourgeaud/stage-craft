//! Before going live, media on a network share or a removable drive are copied
//! to a local cache, so that the show no longer depends on them. A copy is
//! reused as long as the source keeps the same path, size and modification date.

#![deny(clippy::unwrap_used, clippy::expect_used)]

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::{self, File};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime};
use tauri::{AppHandle, Emitter, Manager};

const PROGRESS_EVENT: &str = "live-media-progress";
const PROGRESS_PERIOD: Duration = Duration::from_millis(100);
const CACHE_FOLDER: &str = "live-media";
const COPY_BUFFER_SIZE: usize = 1 << 20;
/// A copy that no show has used for this long is deleted.
const UNUSED_LIFETIME: Duration = Duration::from_secs(30 * 24 * 3600);
const CANCELLED_MESSAGE: &str = "Cancelled";

static CANCELLED: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Deserialize)]
pub struct MediaRequest {
    id: String,
    path: String,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PreparedMedia {
    id: String,
    /// The file to play: the local copy, or the original if none was needed.
    path: String,
    copied: bool,
    /// Why no local copy could be made: the original will be played.
    error: Option<String>,
}

#[derive(Clone, Serialize)]
struct Progress {
    done: u64,
    total: u64,
}

/// A network share or a drive that can be unplugged during the show.
#[cfg(windows)]
fn needs_local_copy(path: &str) -> bool {
    use windows_sys::Win32::Storage::FileSystem::GetDriveTypeW;
    use windows_sys::Win32::System::WindowsProgramming::{
        DRIVE_CDROM, DRIVE_REMOTE, DRIVE_REMOVABLE,
    };

    if path.starts_with(r"\\") || path.starts_with("//") {
        return true;
    }
    let bytes = path.as_bytes();
    if bytes.len() < 2 || bytes[1] != b':' || !bytes[0].is_ascii_alphabetic() {
        return false;
    }
    let root: Vec<u16> = format!("{}:\\", bytes[0] as char)
        .encode_utf16()
        .chain(Some(0))
        .collect();
    // SAFETY: `root` is a NUL-terminated UTF-16 string that outlives the call.
    let kind = unsafe { GetDriveTypeW(root.as_ptr()) };
    matches!(kind, DRIVE_REMOTE | DRIVE_REMOVABLE | DRIVE_CDROM)
}

#[cfg(not(windows))]
fn needs_local_copy(path: &str) -> bool {
    path.starts_with("//")
}

fn cache_name(path: &str, size: u64, modified: Option<SystemTime>) -> String {
    let mut hasher = DefaultHasher::new();
    path.hash(&mut hasher);
    size.hash(&mut hasher);
    modified.hash(&mut hasher);
    // The webview picks the media type from the extension.
    let extension = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| format!(".{}", e.to_lowercase()))
        .unwrap_or_default();
    format!("{:016x}{extension}", hasher.finish())
}

struct Reporter<F: FnMut(u64, u64)> {
    done: u64,
    total: u64,
    last: Instant,
    report: F,
}

impl<F: FnMut(u64, u64)> Reporter<F> {
    fn advance(&mut self, bytes: u64) {
        self.done += bytes;
        if self.last.elapsed() >= PROGRESS_PERIOD {
            self.last = Instant::now();
            (self.report)(self.done, self.total);
        }
    }
}

fn check_cancelled() -> Result<(), String> {
    if CANCELLED.load(Ordering::Relaxed) {
        Err(CANCELLED_MESSAGE.to_string())
    } else {
        Ok(())
    }
}

/// Copies through a `.part` file: a copy cut short is never taken for a good one.
fn copy_file<F: FnMut(u64, u64)>(
    source: &str,
    target: &Path,
    expected: u64,
    reporter: &mut Reporter<F>,
) -> Result<(), String> {
    let partial = target.with_extension("part");
    let result = (|| {
        let mut input = File::open(source).map_err(|e| e.to_string())?;
        let mut output = File::create(&partial).map_err(|e| e.to_string())?;
        let mut buffer = vec![0; COPY_BUFFER_SIZE];
        let mut written = 0;
        loop {
            check_cancelled()?;
            let read = input.read(&mut buffer).map_err(|e| e.to_string())?;
            if read == 0 {
                break;
            }
            output
                .write_all(&buffer[..read])
                .map_err(|e| e.to_string())?;
            written += read as u64;
            reporter.advance(read as u64);
        }
        output.flush().map_err(|e| e.to_string())?;
        if written != expected {
            return Err("the file changed during the copy".to_string());
        }
        drop(output);
        fs::rename(&partial, target).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&partial);
    }
    result
}

fn touch(path: &Path) {
    if let Ok(file) = File::options().write(true).open(path) {
        let _ = file.set_modified(SystemTime::now());
    }
}

/// Deletes copies left over by an interrupted run, or unused for a long time.
fn evict_unused(cache_dir: &Path, used: &HashSet<PathBuf>) {
    let Ok(entries) = fs::read_dir(cache_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if used.contains(&path) {
            continue;
        }
        let is_partial = path.extension().is_some_and(|e| e == "part");
        let is_old = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|modified| modified.elapsed().ok())
            .is_some_and(|age| age > UNUSED_LIFETIME);
        if is_partial || is_old {
            let _ = fs::remove_file(&path);
        }
    }
}

enum Plan {
    Original,
    Cached(PathBuf),
    Copy { target: PathBuf, size: u64 },
    Failed(String),
}

fn prepare<F: FnMut(u64, u64)>(
    items: &[MediaRequest],
    cache_dir: &Path,
    needs_copy: impl Fn(&str) -> bool,
    report: F,
) -> Result<Vec<PreparedMedia>, String> {
    let plans: Vec<Plan> = items
        .iter()
        .map(|item| {
            if !needs_copy(&item.path) {
                return Plan::Original;
            }
            let metadata = match fs::metadata(&item.path) {
                Ok(metadata) => metadata,
                Err(e) => return Plan::Failed(e.to_string()),
            };
            let target = cache_dir.join(cache_name(
                &item.path,
                metadata.len(),
                metadata.modified().ok(),
            ));
            match fs::metadata(&target) {
                Ok(existing) if existing.len() == metadata.len() => Plan::Cached(target),
                _ => Plan::Copy {
                    target,
                    size: metadata.len(),
                },
            }
        })
        .collect();

    let total = plans
        .iter()
        .map(|plan| match plan {
            Plan::Copy { size, .. } => *size,
            _ => 0,
        })
        .sum();
    let mut reporter = Reporter {
        done: 0,
        total,
        last: Instant::now(),
        report,
    };
    if plans.iter().any(|plan| matches!(plan, Plan::Copy { .. })) {
        fs::create_dir_all(cache_dir)
            .map_err(|e| format!("Could not create the media cache: {e}"))?;
    }

    let mut used = HashSet::new();
    let mut prepared = Vec::with_capacity(items.len());
    for (item, plan) in items.iter().zip(plans) {
        check_cancelled()?;
        let (path, copied, error) = match plan {
            Plan::Original => (item.path.clone(), false, None),
            Plan::Failed(error) => (item.path.clone(), false, Some(error)),
            Plan::Cached(target) => {
                touch(&target);
                used.insert(target.clone());
                (target.to_string_lossy().into_owned(), false, None)
            }
            Plan::Copy { target, size } => {
                match copy_file(&item.path, &target, size, &mut reporter) {
                    Ok(()) => {
                        used.insert(target.clone());
                        (target.to_string_lossy().into_owned(), true, None)
                    }
                    Err(e) if e == CANCELLED_MESSAGE => return Err(e),
                    Err(e) => (item.path.clone(), false, Some(e)),
                }
            }
        };
        prepared.push(PreparedMedia {
            id: item.id.clone(),
            path,
            copied,
            error,
        });
    }
    (reporter.report)(reporter.total, reporter.total);

    evict_unused(cache_dir, &used);
    Ok(prepared)
}

/// Gives back, for each media, the file to play during the show. A media that
/// cannot be copied keeps its original path and says why.
#[tauri::command]
pub async fn prepare_live_media(
    app: AppHandle,
    items: Vec<MediaRequest>,
) -> Result<Vec<PreparedMedia>, String> {
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join(CACHE_FOLDER);
    CANCELLED.store(false, Ordering::Relaxed);

    tauri::async_runtime::spawn_blocking(move || {
        prepare(&items, &cache_dir, needs_local_copy, |done, total| {
            let _ = app.emit(PROGRESS_EVENT, Progress { done, total });
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn cancel_live_media_preparation() {
    CANCELLED.store(true, Ordering::Relaxed);
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::sync::Mutex;

    // CANCELLED is global: these tests must not run at the same time.
    static SERIAL: Mutex<()> = Mutex::new(());
    static NEXT_DIR: AtomicUsize = AtomicUsize::new(0);

    struct TestDir(PathBuf);

    impl TestDir {
        fn new() -> Self {
            let id = NEXT_DIR.fetch_add(1, Ordering::Relaxed);
            let path =
                std::env::temp_dir().join(format!("stagecraft-live-{}-{id}", std::process::id()));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn file(&self, name: &str, content: &[u8]) -> String {
            let path = self.0.join(name);
            fs::write(&path, content).unwrap();
            path.to_string_lossy().into_owned()
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn request(id: &str, path: &str) -> MediaRequest {
        MediaRequest {
            id: id.into(),
            path: path.into(),
        }
    }

    fn remote(path: &str) -> bool {
        path.contains("share")
    }

    #[test]
    fn remote_media_are_copied_once_then_reused() {
        let _serial = SERIAL.lock().unwrap();
        CANCELLED.store(false, Ordering::Relaxed);
        let source = TestDir::new();
        let cache = TestDir::new();
        let items = [
            request("a", &source.file("share-song.mp3", b"SONG")),
            request("b", &source.file("local.jpg", b"PIC")),
        ];

        let first = prepare(&items, &cache.0, remote, |_, _| {}).unwrap();
        assert!(first[0].copied);
        assert_ne!(first[0].path, items[0].path);
        assert!(first[0].path.ends_with(".mp3"));
        assert_eq!(fs::read(&first[0].path).unwrap(), b"SONG");
        assert_eq!(first[1].path, items[1].path);
        assert!(!first[1].copied);

        let second = prepare(&items, &cache.0, remote, |_, _| {}).unwrap();
        assert_eq!(second[0].path, first[0].path);
        assert!(!second[0].copied);
    }

    #[test]
    fn a_changed_source_gets_a_new_copy() {
        let _serial = SERIAL.lock().unwrap();
        CANCELLED.store(false, Ordering::Relaxed);
        let source = TestDir::new();
        let cache = TestDir::new();
        let items = [request("a", &source.file("share-a.mp3", b"OLD"))];

        let first = prepare(&items, &cache.0, remote, |_, _| {}).unwrap();
        fs::write(&items[0].path, b"NEWER").unwrap();
        let second = prepare(&items, &cache.0, remote, |_, _| {}).unwrap();

        assert_ne!(second[0].path, first[0].path);
        assert_eq!(fs::read(&second[0].path).unwrap(), b"NEWER");
    }

    #[test]
    fn an_unreadable_media_falls_back_to_its_original_path() {
        let _serial = SERIAL.lock().unwrap();
        CANCELLED.store(false, Ordering::Relaxed);
        let cache = TestDir::new();
        let missing = cache
            .0
            .join("share-gone.mp3")
            .to_string_lossy()
            .into_owned();

        let prepared = prepare(&[request("a", &missing)], &cache.0, remote, |_, _| {}).unwrap();

        assert_eq!(prepared[0].path, missing);
        assert!(prepared[0].error.is_some());
    }

    #[test]
    fn cancelling_stops_and_leaves_no_partial_copy() {
        let _serial = SERIAL.lock().unwrap();
        let source = TestDir::new();
        let cache = TestDir::new();
        let items = [request("a", &source.file("share-a.mp3", b"DATA"))];

        CANCELLED.store(true, Ordering::Relaxed);
        let result = prepare(&items, &cache.0, remote, |_, _| {});
        CANCELLED.store(false, Ordering::Relaxed);

        assert_eq!(result.unwrap_err(), CANCELLED_MESSAGE);
        let leftovers = fs::read_dir(&cache.0).unwrap().count();
        assert_eq!(leftovers, 0);
    }

    #[test]
    fn eviction_keeps_used_and_recent_copies() {
        let cache = TestDir::new();
        let used = PathBuf::from(cache.file("used.mp3", b"x"));
        let recent = PathBuf::from(cache.file("recent.mp3", b"x"));
        let partial = PathBuf::from(cache.file("broken.part", b"x"));
        let old = PathBuf::from(cache.file("old.mp3", b"x"));
        File::options()
            .write(true)
            .open(&old)
            .unwrap()
            .set_modified(SystemTime::now() - UNUSED_LIFETIME * 2)
            .unwrap();

        evict_unused(&cache.0, &HashSet::from([used.clone()]));

        assert!(used.exists());
        assert!(recent.exists());
        assert!(!partial.exists());
        assert!(!old.exists());
    }

    #[cfg(windows)]
    #[test]
    fn shares_need_a_copy_but_the_system_drive_does_not() {
        assert!(needs_local_copy(r"\\nas\share\a.mp3"));
        assert!(!needs_local_copy(r"C:\Windows\a.mp3"));
        assert!(!needs_local_copy("relative/a.mp3"));
    }
}
