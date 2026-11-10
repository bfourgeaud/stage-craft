import { invoke } from "@tauri-apps/api/core"
import { getCurrentWindow } from "@tauri-apps/api/window"

/**
 * Sends a user interface error to Rust, which logs it and writes a crash
 * report in the log folder. Never throws: it runs while handling an error.
 */
export function reportFrontendError(error: unknown, componentStack?: string) {
  const message =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : typeof error === "string"
        ? error
        : String(error)
  let window = "unknown"
  try {
    window = getCurrentWindow().label
  } catch {
    // Outside Tauri (plain browser): the label is unknown.
  }

  invoke("report_frontend_error", {
    message,
    stack: error instanceof Error ? (error.stack ?? null) : null,
    componentStack: componentStack ?? null,
    window,
  }).catch((reason) => console.error("Could not report the error:", reason))
}
