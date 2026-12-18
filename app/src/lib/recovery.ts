// Autosave and crash recovery.
//
// While the project has unsaved changes, a recovery copy is written by Rust in
// the app data folder, shortly after each change. It is removed as soon as the
// project is saved or its changes are discarded. If StageCraft did not close
// normally, the copy is still there at the next launch and is offered back.

import { showConversion } from "@/lib/project-conversion"
import { parseProjectFile, stringifyProject } from "@/lib/project-file"
import { alertDialog, showDialog } from "@/lib/stores/dialog-store"
import { errorMessage, notify } from "@/lib/stores/notification-store"
import { useProjectStore } from "@/lib/stores/project-store"
import { invoke } from "@tauri-apps/api/core"
import { format } from "date-fns"

/** Written this long after the last change… */
const AUTOSAVE_DELAY_MS = 2_000
/** …or at least this often while the changes go on. */
const AUTOSAVE_MAX_WAIT_MS = 15_000

interface RecoveryInfo {
  projectPath: string | null
  projectName: string
  savedAt: number
}

interface Recovery {
  info: RecoveryInfo
  content: string
}

// Rust runs commands in parallel: a write still in flight could land after the
// clear that follows a save. Chained, they reach the disk in order.
let queue: Promise<void> = Promise.resolve()
const enqueue = (command: string, args?: Record<string, unknown>) => {
  queue = queue
    .then(() => invoke<void>(command, args))
    .catch((error) => console.warn(`[Recovery] ${command} failed:`, error))
  return queue
}

/** Resolves once every pending write or clear has reached the disk. */
export const whenRecoveryIdle = () => queue

let hasRecovery = false

export const clearRecovery = () => {
  hasRecovery = false
  return enqueue("clear_recovery")
}

/** Starts the autosave of the project store. Returns the function that stops it. */
export function startAutosave() {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pendingSince: number | null = null

  const cancel = () => {
    clearTimeout(timer)
    timer = undefined
    pendingSince = null
  }

  const write = () => {
    cancel()
    const { project, currentPath, isDirty } = useProjectStore.getState()
    if (!project || !isDirty) return
    hasRecovery = true
    void enqueue("write_recovery", {
      // Media paths stay absolute: the copy does not live next to the project.
      content: stringifyProject(project),
      projectPath: currentPath,
      projectName: project.name,
    })
  }

  const unsubscribe = useProjectStore.subscribe((state, previous) => {
    if (
      state.project === previous.project &&
      state.isDirty === previous.isDirty &&
      state.currentPath === previous.currentPath
    ) {
      return
    }

    if (!state.project || !state.isDirty) {
      cancel()
      if (hasRecovery) void clearRecovery()
      return
    }

    const now = Date.now()
    pendingSince ??= now
    clearTimeout(timer)
    timer = setTimeout(
      write,
      Math.max(
        0,
        Math.min(AUTOSAVE_DELAY_MS, pendingSince + AUTOSAVE_MAX_WAIT_MS - now),
      ),
    )
  })

  return () => {
    cancel()
    unsubscribe()
  }
}

let offered = false

/**
 * Offers to restore the copy left by a session that did not end normally.
 * Resolves with true if a project was restored.
 */
export async function offerRecovery(): Promise<boolean> {
  // Once per launch, even if React mounts the app twice in development.
  if (offered) return false
  offered = true

  let recovery: Recovery | null
  try {
    recovery = await invoke<Recovery | null>("read_recovery")
  } catch (error) {
    console.warn("[Recovery] Could not read the recovery copy:", error)
    return false
  }
  if (!recovery) return false

  const { projectName, projectPath, savedAt } = recovery.info
  const choice = await showDialog({
    title: "Recover unsaved changes?",
    description: `StageCraft did not close normally while "${projectName}" had unsaved changes. A copy was kept on ${format(savedAt, "d MMM yyyy 'at' HH:mm:ss")}.`,
    details: projectPath ?? "This project had never been saved.",
    severity: "warning",
    actions: [
      { id: "discard", label: "Discard the changes", variant: "outline" },
      { id: "restore", label: "Restore" },
    ],
  })
  // Closed without choosing: the copy is kept for the next launch.
  if (choice === null) return false
  if (choice === "discard") {
    hasRecovery = true
    await clearRecovery()
    return false
  }

  try {
    const { project, conversion } = parseProjectFile(
      recovery.content,
      projectPath ?? "",
    )
    useProjectStore.getState().restore(project, projectPath)
    if (conversion) {
      void showConversion(project.name, conversion).then((save) => {
        const store = useProjectStore.getState()
        if (save && store.project?.id === project.id) return store.save()
      })
    }
  } catch (error) {
    await alertDialog({
      title: "The recovered copy could not be opened",
      description: errorMessage(error),
    })
    return false
  }

  notify({
    severity: "success",
    source: "project",
    key: "project-open",
    title: `Restored "${projectName}"`,
    detail: "Its changes are not saved yet: save the project to keep them.",
  })
  return true
}
