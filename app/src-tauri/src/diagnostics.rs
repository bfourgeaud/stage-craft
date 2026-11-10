//! Crash reports and log files, for support after a show.
//!
//! - Every Rust panic is logged with its backtrace and written as a report in
//!   the log folder, even when the thread recovers (DMX threads restart).
//! - The frontend sends its own errors (React error boundary, uncaught errors)
//!   through `report_frontend_error`.
#![deny(clippy::unwrap_used, clippy::expect_used)]

use std::backtrace::Backtrace;
use std::fs;
use std::panic;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::thread;
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

/// Report files written per session: a panic repeated at every DMX frame
/// must not fill the disk.
const MAX_REPORT_FILES_PER_SESSION: u32 = 5;
/// Panics fully logged per session, then one in a thousand.
const MAX_LOGGED_PANICS: u32 = 20;
/// Report files kept in the log folder, the oldest are removed.
const KEPT_REPORT_FILES: usize = 20;
const REPORT_PREFIX: &str = "crash-";

static REPORTS_WRITTEN: AtomicU32 = AtomicU32::new(0);
static PANICS: AtomicU32 = AtomicU32::new(0);

/// Local date and time, `2026-11-10 14-03-22` with `separator` = ' '. Sorts
/// like the time it describes, and is valid in a file name on every system.
pub(crate) fn local_timestamp(separator: char) -> String {
    let now = time::OffsetDateTime::now_local().unwrap_or_else(|_| time::OffsetDateTime::now_utc());
    format!(
        "{:04}-{:02}-{:02}{}{:02}-{:02}-{:02}",
        now.year(),
        u8::from(now.month()),
        now.day(),
        separator,
        now.hour(),
        now.minute(),
        now.second()
    )
}

/// Writes a report file in `dir`, within the per-session limit.
fn write_report(dir: &Path, kind: &str, report: &str) {
    let id = REPORTS_WRITTEN.fetch_add(1, Ordering::SeqCst) + 1;
    if id > MAX_REPORT_FILES_PER_SESSION {
        return;
    }
    if let Err(e) = fs::create_dir_all(dir) {
        log::error!("[Crash report] Cannot create {}: {}", dir.display(), e);
        return;
    }
    let stamp = local_timestamp('_');
    let path = dir.join(format!("{REPORT_PREFIX}{stamp}-{id}-{kind}.log"));
    match fs::write(&path, report) {
        Ok(()) => log::error!("[Crash report] Written to {}", path.display()),
        Err(e) => log::error!("[Crash report] Cannot write {}: {}", path.display(), e),
    }
    prune_reports(dir);
}

fn prune_reports(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut reports: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with(REPORT_PREFIX) && name.ends_with(".log"))
        })
        .collect();
    // The name starts with the date: the newest sort last.
    reports.sort();
    let excess = reports.len().saturating_sub(KEPT_REPORT_FILES);
    for old in reports.iter().take(excess) {
        let _ = fs::remove_file(old);
    }
}

fn header(kind: &str) -> String {
    format!(
        "StageCraft {} - {} report - {}\nOS: {} {}\n\n",
        env!("CARGO_PKG_VERSION"),
        kind,
        local_timestamp(' '),
        std::env::consts::OS,
        std::env::consts::ARCH
    )
}

/// Logs every panic with its backtrace and writes a report file, then runs
/// the default hook (message on stderr).
pub fn install_panic_hook(log_dir: PathBuf) {
    let default_hook = panic::take_hook();
    panic::set_hook(Box::new(move |info| {
        let count = PANICS.fetch_add(1, Ordering::SeqCst);
        if count >= MAX_LOGGED_PANICS && !count.is_multiple_of(1000) {
            return;
        }

        let message = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "(no message)".to_string());
        let location = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "unknown location".to_string());
        let thread = thread::current();
        let thread_name = thread.name().unwrap_or("unnamed");
        let backtrace = Backtrace::force_capture();

        log::error!(
            "[Panic] Thread '{}' panicked at {}: {}",
            thread_name,
            location,
            message
        );
        let report = format!(
            "{}Thread '{}' panicked at {}\n{}\n\nBacktrace:\n{}\n",
            header("Rust panic"),
            thread_name,
            location,
            message,
            backtrace
        );
        write_report(&log_dir, "rust", &report);

        default_hook(info);
    }));
}

/// An error of the user interface: a React render error or an uncaught
/// exception. Logged, and written as a crash report.
#[tauri::command]
pub fn report_frontend_error(
    app: AppHandle,
    message: String,
    stack: Option<String>,
    component_stack: Option<String>,
    window: Option<String>,
) {
    let window = window.unwrap_or_else(|| "main".to_string());
    log::error!("[Frontend:{}] {}", window, message);

    let Ok(dir) = app.path().app_log_dir() else {
        return;
    };
    let mut report = format!(
        "{}Window: {}\n{}\n",
        header("Frontend error"),
        window,
        message
    );
    if let Some(stack) = stack.filter(|s| !s.is_empty()) {
        report.push_str(&format!("\nStack:\n{}\n", stack));
    }
    if let Some(component_stack) = component_stack.filter(|s| !s.is_empty()) {
        report.push_str(&format!("\nComponent stack:\n{}\n", component_stack));
    }
    write_report(&dir, "frontend", &report);
}

/// Opens the folder with the log files and crash reports, for support.
#[tauri::command]
pub fn open_logs_folder(app: AppHandle) -> Result<(), String> {
    let dir = app.path().app_log_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn timestamps_have_a_fixed_shape() {
        let stamp = local_timestamp(' ');
        assert_eq!(stamp.len(), 19);
        for (i, b) in stamp.bytes().enumerate() {
            match i {
                4 | 7 | 13 | 16 => assert_eq!(b, b'-'),
                10 => assert_eq!(b, b' '),
                _ => assert!(b.is_ascii_digit(), "{stamp}"),
            }
        }
    }

    #[test]
    fn only_the_newest_reports_are_kept() {
        let dir = std::env::temp_dir().join(format!("stagecraft-reports-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        for i in 0..KEPT_REPORT_FILES + 3 {
            fs::write(
                dir.join(format!("{REPORT_PREFIX}2026-01-01_00-00-{i:02}-x.log")),
                "",
            )
            .unwrap();
        }
        fs::write(dir.join("stagecraft.log"), "").unwrap();

        prune_reports(&dir);

        let mut names: Vec<String> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        assert_eq!(names.len(), KEPT_REPORT_FILES + 1);
        assert!(names.contains(&"stagecraft.log".to_string()));
        assert!(!names.contains(&format!("{REPORT_PREFIX}2026-01-01_00-00-00-x.log")));
        fs::remove_dir_all(&dir).unwrap();
    }
}
