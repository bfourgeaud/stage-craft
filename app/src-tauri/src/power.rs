//! Keeps the computer awake during a show: no sleep, no screen dimming, no
//! screensaver. Released when the show ends; the OS also releases it by itself
//! if the app quits or crashes.
#![deny(clippy::unwrap_used, clippy::expect_used)]

use crate::dmx::lock_or_recover;
use std::sync::Mutex;
use tauri::State;

#[derive(Default)]
pub struct KeepAwake {
    active: Mutex<Option<platform::Guard>>,
}

/// `enabled`: true while live. Calling it twice with the same value does nothing.
#[tauri::command]
pub fn set_keep_awake(state: State<'_, KeepAwake>, enabled: bool) -> Result<(), String> {
    let mut active = lock_or_recover(&state.active);
    match (enabled, active.is_some()) {
        (true, false) => {
            *active = Some(platform::Guard::acquire()?);
            log::info!("[Power] Sleep and screensaver blocked for the show");
        }
        (false, true) => {
            // Dropping the guard gives the power settings back to the OS.
            *active = None;
            log::info!("[Power] Sleep and screensaver allowed again");
        }
        _ => {}
    }
    Ok(())
}

#[cfg(windows)]
mod platform {
    use std::sync::mpsc;
    use std::thread;
    use windows_sys::Win32::System::Power::{
        SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED,
    };

    /// `SetThreadExecutionState` applies to the calling thread as long as it
    /// lives: a dedicated thread holds the request until the guard is dropped.
    pub struct Guard {
        _stop: mpsc::Sender<()>,
    }

    impl Guard {
        pub fn acquire() -> Result<Self, String> {
            let (stop, stopped) = mpsc::channel::<()>();
            let (ready, applied) = mpsc::channel::<bool>();
            thread::Builder::new()
                .name("keep-awake".into())
                .spawn(move || {
                    // SAFETY: plain Win32 call with constant flags.
                    let previous = unsafe {
                        SetThreadExecutionState(
                            ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED,
                        )
                    };
                    let _ = ready.send(previous != 0);
                    // Returns when the guard (the sender) is dropped.
                    let _ = stopped.recv();
                    // SAFETY: same as above.
                    unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
                })
                .map_err(|e| e.to_string())?;

            match applied.recv() {
                Ok(true) => Ok(Guard { _stop: stop }),
                _ => Err("Windows refused to keep the computer awake.".to_string()),
            }
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use std::process::{Child, Command};

    /// `caffeinate` holds the IOPMAssertions; `-w` ends it with the app.
    pub struct Guard {
        child: Child,
    }

    impl Guard {
        pub fn acquire() -> Result<Self, String> {
            Command::new("caffeinate")
                .args(["-d", "-i", "-w", &std::process::id().to_string()])
                .spawn()
                .map(|child| Guard { child })
                .map_err(|e| format!("Could not keep the computer awake: {}", e))
        }
    }

    impl Drop for Guard {
        fn drop(&mut self) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod platform {
    pub struct Guard;

    impl Guard {
        pub fn acquire() -> Result<Self, String> {
            log::warn!("[Power] Keeping the computer awake is not supported on this system");
            Ok(Guard)
        }
    }
}
