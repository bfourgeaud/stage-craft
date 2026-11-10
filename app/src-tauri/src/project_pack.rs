//! `.theatrepack`: a zip holding one `.theatre` file at its root and the media
//! under `Media/`. Media are stored uncompressed: they already are compressed,
//! and the zip format still checks each file with a CRC when it is read back.

#![deny(clippy::unwrap_used, clippy::expect_used)]

use serde::{Deserialize, Serialize};
use std::ffi::OsStr;
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tauri_plugin_fs::FsExt;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const PROGRESS_EVENT: &str = "project-pack-progress";
const PROGRESS_PERIOD: Duration = Duration::from_millis(100);
const COPY_BUFFER_SIZE: usize = 1 << 20;
const MEDIA_FOLDER: &str = "Media";
const NOT_A_PACK: &str = "This file is damaged or is not a StageCraft pack.";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackFile {
    source: String,
    archive_path: String,
}

#[derive(Clone, Serialize)]
struct PackProgress {
    done: u64,
    total: u64,
}

struct Progress<F: FnMut(u64, u64)> {
    done: u64,
    total: u64,
    last_report: Instant,
    report: F,
}

impl<F: FnMut(u64, u64)> Progress<F> {
    fn new(total: u64, report: F) -> Self {
        Self {
            done: 0,
            total,
            last_report: Instant::now(),
            report,
        }
    }

    fn advance(&mut self, bytes: u64) {
        self.done += bytes;
        if self.last_report.elapsed() >= PROGRESS_PERIOD {
            self.last_report = Instant::now();
            (self.report)(self.done, self.total);
        }
    }
}

fn copy_with_progress<F: FnMut(u64, u64)>(
    reader: &mut impl Read,
    writer: &mut impl Write,
    progress: &mut Progress<F>,
) -> std::io::Result<()> {
    let mut buffer = vec![0; COPY_BUFFER_SIZE];
    loop {
        let read = reader.read(&mut buffer)?;
        if read == 0 {
            return Ok(());
        }
        writer.write_all(&buffer[..read])?;
        progress.advance(read as u64);
    }
}

#[derive(PartialEq)]
enum EntryKind {
    Project,
    Media,
}

/// The only two things a pack may hold. Everything else, starting with paths
/// that climb out of the folder (`../`), is refused rather than ignored.
fn classify(path: &Path) -> Option<EntryKind> {
    let mut names = Vec::new();
    for component in path.components() {
        match component {
            Component::Normal(name) => names.push(name),
            _ => return None,
        }
    }
    match names.as_slice() {
        [_] if path.extension() == Some(OsStr::new("theatre")) => Some(EntryKind::Project),
        [folder, _, ..] if *folder == OsStr::new(MEDIA_FOLDER) => Some(EntryKind::Media),
        _ => None,
    }
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

fn write_archive<F: FnMut(u64, u64)>(
    path: &Path,
    project_file_name: &str,
    project_json: &str,
    files: &[PackFile],
    report: F,
) -> Result<(), String> {
    if classify(Path::new(project_file_name)) != Some(EntryKind::Project) {
        return Err(format!("Invalid project file name: {project_file_name}"));
    }

    let mut total = project_json.len() as u64;
    for file in files {
        if classify(Path::new(&file.archive_path)) != Some(EntryKind::Media) {
            return Err(format!("Invalid media path: {}", file.archive_path));
        }
        let metadata = fs::metadata(&file.source)
            .map_err(|e| format!("Could not read \"{}\": {e}", file.source))?;
        total += metadata.len();
    }

    let mut progress = Progress::new(total, report);
    let output = File::create(path).map_err(|e| format!("Could not create the pack: {e}"))?;
    let mut zip = ZipWriter::new(BufWriter::new(output));
    let options = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Stored)
        .large_file(true);

    zip.start_file(project_file_name, options)
        .and_then(|()| Ok(zip.write_all(project_json.as_bytes())?))
        .map_err(|e| format!("Could not write the pack: {e}"))?;
    progress.advance(project_json.len() as u64);

    for file in files {
        zip.start_file(file.archive_path.as_str(), options)
            .map_err(|e| format!("Could not write the pack: {e}"))?;
        let mut source = File::open(&file.source)
            .map_err(|e| format!("Could not read \"{}\": {e}", file.source))?;
        copy_with_progress(&mut source, &mut zip, &mut progress)
            .map_err(|e| format!("Could not copy \"{}\": {e}", file.source))?;
    }

    let mut output = zip
        .finish()
        .map_err(|e| format!("Could not write the pack: {e}"))?;
    output
        .flush()
        .and_then(|()| output.get_ref().sync_all())
        .map_err(|e| format!("Could not write the pack: {e}"))
}

/// Writes next to the destination, then renames: an export that fails half way
/// leaves neither a partial pack nor a damaged previous one.
fn write_pack<F: FnMut(u64, u64)>(
    destination: &Path,
    project_file_name: &str,
    project_json: &str,
    files: &[PackFile],
    report: F,
) -> Result<(), String> {
    let partial = with_suffix(destination, ".part");
    let result = write_archive(&partial, project_file_name, project_json, files, report)
        .and_then(|()| fs::rename(&partial, destination).map_err(|e| e.to_string()));
    if result.is_err() {
        let _ = fs::remove_file(&partial);
    }
    result
}

type Pack = ZipArchive<BufReader<File>>;

fn open_pack(path: &Path) -> Result<Pack, String> {
    let file = File::open(path).map_err(|e| format!("Could not read the pack: {e}"))?;
    ZipArchive::new(BufReader::new(file)).map_err(|_| NOT_A_PACK.to_string())
}

struct PackContent {
    project_index: usize,
    project_name: PathBuf,
    total: u64,
}

fn inspect_pack(pack: &mut Pack) -> Result<PackContent, String> {
    let mut project = None;
    let mut total = 0;

    for index in 0..pack.len() {
        let entry = pack.by_index(index).map_err(|_| NOT_A_PACK.to_string())?;
        if entry.is_dir() {
            continue;
        }
        let path = entry
            .enclosed_name()
            .ok_or_else(|| NOT_A_PACK.to_string())?;
        total += entry.size();
        match classify(&path) {
            Some(EntryKind::Media) => {}
            Some(EntryKind::Project) if project.is_none() => project = Some((index, path)),
            _ => return Err(NOT_A_PACK.to_string()),
        }
    }

    let (project_index, project_name) = project.ok_or_else(|| NOT_A_PACK.to_string())?;
    Ok(PackContent {
        project_index,
        project_name,
        total,
    })
}

fn read_project(path: &Path) -> Result<String, String> {
    let mut pack = open_pack(path)?;
    let content = inspect_pack(&mut pack)?;
    let mut entry = pack
        .by_index(content.project_index)
        .map_err(|_| NOT_A_PACK.to_string())?;
    let mut text = String::new();
    entry
        .read_to_string(&mut text)
        .map_err(|_| NOT_A_PACK.to_string())?;
    Ok(text)
}

/// `name`, then `name (2)`: an import never lands in an existing folder.
fn free_folder(parent: &Path, name: &str) -> PathBuf {
    let mut candidate = parent.join(name);
    let mut number = 2;
    while candidate.exists() {
        candidate = parent.join(format!("{name} ({number})"));
        number += 1;
    }
    candidate
}

fn extract_entries<F: FnMut(u64, u64)>(
    pack: &mut Pack,
    folder: &Path,
    total: u64,
    report: F,
) -> Result<(), String> {
    fs::create_dir_all(folder).map_err(|e| format!("Could not create the folder: {e}"))?;
    let mut progress = Progress::new(total, report);

    for index in 0..pack.len() {
        let mut entry = pack.by_index(index).map_err(|_| NOT_A_PACK.to_string())?;
        if entry.is_dir() {
            continue;
        }
        let relative = entry
            .enclosed_name()
            .ok_or_else(|| NOT_A_PACK.to_string())?;
        let target = folder.join(&relative);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Could not create the folder: {e}"))?;
        }

        let describe = |e: std::io::Error| format!("Could not extract {relative:?}: {e}");
        let mut output = BufWriter::new(File::create_new(&target).map_err(describe)?);
        copy_with_progress(&mut entry, &mut output, &mut progress).map_err(describe)?;
        output.flush().map_err(describe)?;
    }
    Ok(())
}

/// Extracts to a temporary folder, then renames it: the project folder either
/// is complete or does not exist. Returns the path of the `.theatre` file.
fn extract_pack<F: FnMut(u64, u64)>(
    path: &Path,
    parent: &Path,
    report: F,
) -> Result<PathBuf, String> {
    let mut pack = open_pack(path)?;
    let content = inspect_pack(&mut pack)?;
    let stem = content
        .project_name
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .ok_or_else(|| NOT_A_PACK.to_string())?;

    let target = free_folder(parent, &stem);
    let staging = free_folder(parent, &format!("{stem}.importing"));
    let result = extract_entries(&mut pack, &staging, content.total, report)
        .and_then(|()| fs::rename(&staging, &target).map_err(|e| format!("Could not finish: {e}")));
    if result.is_err() {
        let _ = fs::remove_dir_all(&staging);
    }
    result.map(|()| target.join(&content.project_name))
}

fn progress_emitter(app: AppHandle) -> impl FnMut(u64, u64) {
    move |done, total| {
        let _ = app.emit(PROGRESS_EVENT, PackProgress { done, total });
    }
}

async fn run_blocking<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn export_project_pack(
    app: AppHandle,
    destination: String,
    project_file_name: String,
    project_json: String,
    files: Vec<PackFile>,
) -> Result<(), String> {
    run_blocking(move || {
        write_pack(
            Path::new(&destination),
            &project_file_name,
            &project_json,
            &files,
            progress_emitter(app),
        )
    })
    .await
}

/// The content of the `.theatre` file, to validate it before extracting.
#[tauri::command]
pub async fn read_project_pack(pack: String) -> Result<String, String> {
    run_blocking(move || read_project(Path::new(&pack))).await
}

#[tauri::command]
pub async fn import_project_pack(
    app: AppHandle,
    pack: String,
    parent_dir: String,
) -> Result<String, String> {
    run_blocking(move || {
        let project = extract_pack(
            Path::new(&pack),
            Path::new(&parent_dir),
            progress_emitter(app.clone()),
        )?;
        // The front-end reads and saves this file, which no dialog has picked.
        app.fs_scope()
            .allow_file(&project)
            .map_err(|e| e.to_string())?;
        Ok(project.to_string_lossy().into_owned())
    })
    .await
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static NEXT_DIR: AtomicUsize = AtomicUsize::new(0);

    struct TestDir(PathBuf);

    impl TestDir {
        fn new() -> Self {
            let id = NEXT_DIR.fetch_add(1, Ordering::Relaxed);
            let path =
                std::env::temp_dir().join(format!("stagecraft-pack-{}-{id}", std::process::id()));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn file(&self, name: &str, content: &[u8]) -> String {
            let path = self.0.join(name);
            fs::write(&path, content).unwrap();
            path.to_string_lossy().into_owned()
        }

        fn names(&self) -> Vec<String> {
            let mut names: Vec<_> = fs::read_dir(&self.0)
                .unwrap()
                .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                .collect();
            names.sort();
            names
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn sample_pack(dir: &TestDir) -> PathBuf {
        let files = [
            PackFile {
                source: dir.file("a.mp3", b"AUDIO-CONTENT"),
                archive_path: "Media/Audio/a.mp3".into(),
            },
            PackFile {
                source: dir.file("b.jpg", b"IMAGE-CONTENT"),
                archive_path: "Media/Images/b.jpg".into(),
            },
        ];
        let pack = dir.0.join("show.theatrepack");
        write_pack(&pack, "Show.theatre", "{\"name\":\"x\"}", &files, |_, _| {}).unwrap();
        pack
    }

    fn raw_pack(dir: &TestDir, entries: &[&str]) -> PathBuf {
        let path = dir.0.join("raw.theatrepack");
        let mut zip = ZipWriter::new(File::create(&path).unwrap());
        for name in entries {
            zip.start_file(*name, SimpleFileOptions::default()).unwrap();
            zip.write_all(b"x").unwrap();
        }
        zip.finish().unwrap();
        path
    }

    #[test]
    fn a_pack_unpacks_into_a_project_folder() {
        let dir = TestDir::new();
        let pack = sample_pack(&dir);
        let target = TestDir::new();

        assert_eq!(read_project(&pack).unwrap(), "{\"name\":\"x\"}");
        let project = extract_pack(&pack, &target.0, |_, _| {}).unwrap();

        assert_eq!(project, target.0.join("Show").join("Show.theatre"));
        assert_eq!(fs::read(&project).unwrap(), b"{\"name\":\"x\"}");
        let root = target.0.join("Show").join("Media");
        assert_eq!(
            fs::read(root.join("Audio").join("a.mp3")).unwrap(),
            b"AUDIO-CONTENT"
        );
        assert_eq!(
            fs::read(root.join("Images").join("b.jpg")).unwrap(),
            b"IMAGE-CONTENT"
        );
        assert_eq!(target.names(), ["Show"]);
    }

    #[test]
    fn an_import_never_overwrites_an_existing_folder() {
        let dir = TestDir::new();
        let pack = sample_pack(&dir);
        let target = TestDir::new();
        fs::create_dir(target.0.join("Show")).unwrap();
        let kept = target.0.join("Show").join("mine.txt");
        fs::write(&kept, b"mine").unwrap();

        let project = extract_pack(&pack, &target.0, |_, _| {}).unwrap();

        assert_eq!(project, target.0.join("Show (2)").join("Show.theatre"));
        assert_eq!(fs::read(&kept).unwrap(), b"mine");
    }

    #[test]
    fn a_failed_export_leaves_nothing_and_keeps_the_previous_pack() {
        let dir = TestDir::new();
        let pack = sample_pack(&dir);
        let before = fs::read(&pack).unwrap();
        let files = [PackFile {
            source: dir.0.join("gone.mp3").to_string_lossy().into_owned(),
            archive_path: "Media/Audio/gone.mp3".into(),
        }];

        assert!(write_pack(&pack, "Show.theatre", "{}", &files, |_, _| {}).is_err());

        assert_eq!(fs::read(&pack).unwrap(), before);
        assert!(!with_suffix(&pack, ".part").exists());
    }

    #[test]
    fn an_export_refuses_a_path_outside_the_layout() {
        let dir = TestDir::new();
        let files = [PackFile {
            source: dir.file("a.mp3", b"x"),
            archive_path: "../a.mp3".into(),
        }];
        let pack = dir.0.join("out.theatrepack");

        assert!(write_pack(&pack, "Show.theatre", "{}", &files, |_, _| {}).is_err());
        assert!(!pack.exists());
    }

    #[test]
    fn entries_escaping_the_folder_are_refused() {
        let dir = TestDir::new();
        let target = TestDir::new();

        for evil in ["../evil.txt", "Media/../../evil.txt", "/evil.txt"] {
            let pack = raw_pack(&dir, &["Show.theatre", evil]);
            assert!(extract_pack(&pack, &target.0, |_, _| {}).is_err(), "{evil}");
        }
        assert!(target.names().is_empty());
    }

    #[test]
    fn unexpected_content_is_refused() {
        let dir = TestDir::new();
        let target = TestDir::new();

        let cases: [&[&str]; 3] = [
            &["Media/Audio/a.mp3"],
            &["A.theatre", "B.theatre"],
            &["Show.theatre", "autorun.exe"],
        ];
        for entries in cases {
            let pack = raw_pack(&dir, entries);
            assert!(read_project(&pack).is_err(), "{entries:?}");
            assert!(
                extract_pack(&pack, &target.0, |_, _| {}).is_err(),
                "{entries:?}"
            );
        }
        assert!(target.names().is_empty());
    }

    #[test]
    fn a_corrupted_media_aborts_without_leaving_a_folder() {
        let dir = TestDir::new();
        let pack = sample_pack(&dir);
        let mut bytes = fs::read(&pack).unwrap();
        let at = bytes
            .windows(13)
            .position(|w| w == b"IMAGE-CONTENT")
            .unwrap();
        bytes[at] ^= 0xFF;
        fs::write(&pack, bytes).unwrap();
        let target = TestDir::new();

        assert!(extract_pack(&pack, &target.0, |_, _| {}).is_err());
        assert!(target.names().is_empty());
    }

    #[test]
    fn a_file_that_is_not_a_zip_is_reported() {
        let dir = TestDir::new();
        let path = dir.file("fake.theatrepack", b"not a zip");

        assert_eq!(read_project(Path::new(&path)).unwrap_err(), NOT_A_PACK);
    }
}
