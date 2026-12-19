//! Update of the app from the GitHub releases, by channel.
//!
//! The release job of the CI publishes one manifest per channel on a fixed
//! release (`updates`): `stable.json`, `prerelease.json` and `preview.json`. The
//! installer is only accepted if it is signed with the key whose public half is in
//! `tauri.conf.json`, for the version that the manifest announces
//! (`requireSignedVersion`).
//!
//! Nothing is installed without a click, and never during a live.

use crate::dmx::lock_or_recover;
use crate::live_resume;
use crate::playback::PlaybackEngine;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State, Url};
use tauri_plugin_updater::{Error as UpdaterError, Update, UpdaterExt};
use tokio::sync::Notify;

const RELEASES: &str = "https://github.com/bfourgeaud/stage-craft/releases";
/// Debug builds only: folder of the manifests, to try an update locally.
#[cfg(debug_assertions)]
const TEST_URL_VARIABLE: &str = "STAGECRAFT_UPDATE_URL";

/// Theatres often have no network, or a bad one: do not wait for it.
const CHECK_TIMEOUT: Duration = Duration::from_secs(15);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(30 * 60);

const LIVE_ERROR: &str = "The show is live: StageCraft is not updated during a live";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Channel {
    Stable,
    /// Every build of `main`, and the stable versions.
    Prerelease,
    /// Every build of `preview`, and nothing else.
    Preview,
}

impl Channel {
    fn manifest(self) -> &'static str {
        match self {
            Channel::Stable => "stable.json",
            Channel::Prerelease => "prerelease.json",
            Channel::Preview => "preview.json",
        }
    }

    fn url(self) -> Result<Url, String> {
        let folder = format!("{RELEASES}/download/updates");
        #[cfg(debug_assertions)]
        let folder = std::env::var(TEST_URL_VARIABLE).unwrap_or(folder);
        Url::parse(&format!("{folder}/{}", self.manifest())).map_err(|e| e.to_string())
    }
}

/// `AvailableUpdate` in `update-store.ts`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvailableUpdate {
    version: String,
    /// Page of the release, with what changed.
    url: String,
}

impl AvailableUpdate {
    fn new(version: &str) -> Self {
        Self {
            version: version.to_string(),
            url: format!("{RELEASES}/tag/app-v{version}"),
        }
    }
}

/// `app-update-progress`, schema in `update-store.ts`.
#[derive(Debug, Clone, Serialize)]
struct Progress {
    downloaded: u64,
    total: Option<u64>,
}

/// The update found by the last check, then its verified installer.
#[derive(Default)]
pub struct AppUpdates {
    found: Mutex<Option<Update>>,
    ready: Mutex<Option<(Update, Vec<u8>)>>,
    cancel: Notify,
}

fn describe(error: &UpdaterError) -> String {
    match error {
        UpdaterError::ReleaseNotFound => "No version is published on this channel yet".to_string(),
        UpdaterError::Reqwest(_) => {
            "GitHub cannot be reached: check the internet connection".to_string()
        }
        UpdaterError::Minisign(_)
        | UpdaterError::SignatureUtf8(_)
        | UpdaterError::SignedVersionMismatch { .. }
        | UpdaterError::MissingSignedVersion => {
            "The signature of the update is not valid: it was not installed".to_string()
        }
        other => other.to_string(),
    }
}

fn failed(step: &str, error: UpdaterError) -> String {
    log::warn!("[Update] {} failed: {}", step, error);
    describe(&error)
}

/// The updates are signed: without the public key, none can be trusted.
fn has_public_key(app: &AppHandle) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|updater| updater.get("pubkey"))
        .and_then(|key| key.as_str())
        .is_some_and(|key| !key.is_empty())
}

/// The version to update to on this channel, or `None` if up to date.
#[tauri::command]
pub async fn check_app_update(
    app: AppHandle,
    updates: State<'_, AppUpdates>,
    channel: Channel,
) -> Result<Option<AvailableUpdate>, String> {
    if !has_public_key(&app) {
        return Err("This build of StageCraft cannot update itself".to_string());
    }
    let updater = app
        .updater_builder()
        .endpoints(vec![channel.url()?])
        .and_then(|builder| builder.timeout(CHECK_TIMEOUT).build())
        .map_err(|e| failed("Check", e))?;
    let found = updater.check().await.map_err(|e| failed("Check", e))?;

    let available = found
        .as_ref()
        .map(|update| AvailableUpdate::new(&update.version));
    log::info!(
        "[Update] {:?} channel: {}",
        channel,
        available
            .as_ref()
            .map_or("up to date", |update| update.version.as_str())
    );
    *lock_or_recover(&updates.ready) = None;
    *lock_or_recover(&updates.found) = found;
    Ok(available)
}

/// Downloads and verifies the update found by the last check. Returns `false`
/// if `cancel_app_update` stopped it.
#[tauri::command]
pub async fn download_app_update(
    app: AppHandle,
    engine: State<'_, PlaybackEngine>,
    updates: State<'_, AppUpdates>,
) -> Result<bool, String> {
    if engine.is_live() {
        return Err(LIVE_ERROR.to_string());
    }
    let Some(mut update) = lock_or_recover(&updates.found).clone() else {
        return Err("There is no update to download".to_string());
    };
    update.timeout = Some(DOWNLOAD_TIMEOUT);

    let mut downloaded = 0u64;
    let mut last_percent = None;
    let on_chunk = |length: usize, total: Option<u64>| {
        downloaded += length as u64;
        // One event per percent is enough for the progress bar.
        let percent = total
            .filter(|total| *total > 0)
            .map(|total| downloaded * 100 / total);
        if percent.is_some() && percent != last_percent {
            last_percent = percent;
            let _ = app.emit_to(
                "main",
                "app-update-progress",
                Progress { downloaded, total },
            );
        }
    };

    let package = tokio::select! {
        package = update.download(on_chunk, || {}) => package.map_err(|e| failed("Download", e))?,
        () = updates.cancel.notified() => {
            log::info!("[Update] Download cancelled");
            return Ok(false);
        }
    };
    log::info!("[Update] {} downloaded and verified", update.version);
    *lock_or_recover(&updates.ready) = Some((update, package));
    Ok(true)
}

/// Stops the download in progress, if any.
#[tauri::command]
pub fn cancel_app_update(updates: State<'_, AppUpdates>) {
    updates.cancel.notify_waiters();
}

/// Installs the downloaded update and restarts the app. Only returns if the
/// installation could not start.
#[tauri::command(async)]
pub fn install_app_update(
    app: AppHandle,
    engine: State<'_, PlaybackEngine>,
    updates: State<'_, AppUpdates>,
) -> Result<(), String> {
    if engine.is_live() {
        return Err(LIVE_ERROR.to_string());
    }
    let ready = lock_or_recover(&updates.ready);
    let Some((update, package)) = ready.as_ref() else {
        return Err("The update is not downloaded".to_string());
    };
    log::info!("[Update] Installing {}", update.version);
    // Closed on purpose: no show to resume at the next launch.
    live_resume::save(&app, None);
    // On Windows, this starts the installer and exits the app. The installer
    // starts the new version.
    update.install(package).map_err(|e| failed("Install", e))?;
    app.restart()
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn each_channel_has_its_manifest() {
        let url = |channel: &str| {
            serde_json::from_str::<Channel>(channel)
                .unwrap()
                .url()
                .unwrap()
                .to_string()
        };
        assert_eq!(
            url("\"stable\""),
            "https://github.com/bfourgeaud/stage-craft/releases/download/updates/stable.json"
        );
        assert_eq!(
            url("\"prerelease\""),
            "https://github.com/bfourgeaud/stage-craft/releases/download/updates/prerelease.json"
        );
        assert_eq!(
            url("\"preview\""),
            "https://github.com/bfourgeaud/stage-craft/releases/download/updates/preview.json"
        );
    }

    /// Same tags as `scripts/release.mjs`.
    #[test]
    fn the_page_of_a_release_is_the_one_of_its_tag() {
        assert_eq!(
            AvailableUpdate::new("0.2.0-build.98").url,
            "https://github.com/bfourgeaud/stage-craft/releases/tag/app-v0.2.0-build.98"
        );
    }
}
