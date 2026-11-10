import {
  error as logError,
  info as logInfo,
  warn as logWarn,
} from "@tauri-apps/plugin-log"
import { toast } from "sonner"
import { create } from "zustand"
import { runTask } from "./activity-store"

export type NotificationSeverity = "info" | "success" | "warning" | "error"
export type NotificationSource =
  | "dmx"
  | "audio"
  | "video"
  | "project"
  | "system"

export interface NotificationInput {
  severity: NotificationSeverity
  source: NotificationSource
  title: string
  detail?: string
  /**
   * Identifies a condition that can change over time, e.g. "dmx-link".
   * A new notification with the same key replaces the previous one, so
   * reporting success under the key of an error clears that error.
   */
  key?: string
}

/** An error or warning that stays listed until resolved or dismissed. */
export interface AppNotification extends NotificationInput {
  id: string
  key: string
  timestamp: number
  /** How many times this problem happened since it was first reported. */
  count: number
}

// Keeps memory bounded during a long show.
const MAX_NOTIFICATIONS = 200
const ERROR_TOAST_DURATION_MS = 8000

let nextId = 0

const keyOf = (input: NotificationInput) =>
  input.key ??
  `${input.source}:${input.severity}:${input.title}:${input.detail ?? ""}`

interface NotificationState {
  /** Ongoing errors and warnings, most recent first. */
  notifications: AppNotification[]
  /** Returns false when the event only repeats an ongoing problem. */
  report: (input: NotificationInput) => boolean
  /** Clears the ongoing problem reported under this key, if any. */
  resolve: (key: string) => void
  dismiss: (id: string) => void
  clear: () => void
}

export const useNotificationStore = create<NotificationState>()((set, get) => ({
  notifications: [],

  report: (input) => {
    const { notifications } = get()
    const key = keyOf(input)
    const timestamp = Date.now()

    const repeated = notifications.find(
      (n) =>
        n.key === key &&
        n.severity === input.severity &&
        n.title === input.title &&
        n.detail === input.detail,
    )
    if (repeated) {
      set({
        notifications: notifications.map((n) =>
          n === repeated ? { ...n, timestamp, count: n.count + 1 } : n,
        ),
      })
      return false
    }

    const others = notifications.filter((n) => n.key !== key)
    const isProblem = input.severity === "error" || input.severity === "warning"
    set({
      notifications: isProblem
        ? [
            { ...input, id: String(nextId++), key, timestamp, count: 1 },
            ...others,
          ].slice(0, MAX_NOTIFICATIONS)
        : others,
    })
    return true
  },

  resolve: (key) =>
    set(({ notifications }) => ({
      notifications: notifications.filter((n) => n.key !== key),
    })),

  dismiss: (id) =>
    set(({ notifications }) => ({
      notifications: notifications.filter((n) => n.id !== id),
    })),

  clear: () => set({ notifications: [] }),
}))

/**
 * Shows an event as a toast; errors and warnings also stay in the status bar.
 * Callable from anywhere, including stores.
 */
export const notify = (
  input: NotificationInput,
  /** True for an event sent by Rust, which logged it already. */
  { logged = false }: { logged?: boolean } = {},
) => {
  // A failure repeated at every DMX update must not flood the screen.
  if (!useNotificationStore.getState().report(input)) return

  if (!logged) writeToLog(input)

  toast[input.severity](input.title, {
    id: keyOf(input),
    description: input.detail,
    duration: input.severity === "error" ? ERROR_TOAST_DURATION_MS : undefined,
  })
}

const LOGGERS = {
  info: logInfo,
  success: logInfo,
  warning: logWarn,
  error: logError,
} satisfies Record<NotificationSeverity, unknown>

/** Keeps a timestamped trace in the log file, for support after a show. */
const writeToLog = ({ severity, source, title, detail }: NotificationInput) =>
  LOGGERS[severity](
    `[${source}] ${title}${detail ? `: ${detail}` : ""}`,
    // Never an unhandled rejection: it would be notified, then logged again.
  ).catch(() => {})

interface NotifyPromiseOptions<T> {
  source: NotificationSource
  /** A retry under the same key reuses the toast and clears the previous failure. */
  key: string
  loading: string
  success: string | ((result: T) => string)
  error: string
}

/**
 * Runs a task with a toast that goes from loading to success or error. The task
 * also shows in the status bar and, if it fails, stays listed as a problem.
 * Returns the task's promise: it still rejects, so callers can react to a failure.
 */
export function notifyPromise<T>(
  task: () => Promise<T>,
  { source, key, loading, success, error }: NotifyPromiseOptions<T>,
): Promise<T> {
  const result = runTask(loading, task)

  toast.promise(result, {
    id: key,
    loading,
    success,
    error: (reason: unknown) => ({
      message: error,
      description: errorMessage(reason),
      duration: ERROR_TOAST_DURATION_MS,
    }),
  })

  const { report, resolve } = useNotificationStore.getState()
  result.then(
    () => resolve(key),
    (reason) => {
      const failure: NotificationInput = {
        severity: "error",
        source,
        key,
        title: error,
        detail: errorMessage(reason),
      }
      report(failure)
      writeToLog(failure)
    },
  )

  return result
}

/** Tauri commands reject with plain strings, JavaScript code with `Error`s. */
export const errorMessage = (error: unknown): string => {
  if (typeof error === "string") return error
  if (error instanceof Error) return error.message
  try {
    return JSON.stringify(error) ?? String(error)
  } catch {
    return String(error)
  }
}
