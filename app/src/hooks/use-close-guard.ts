import { clearRecovery, whenRecoveryIdle } from "@/lib/recovery"
import { confirmDialog, showDialog } from "@/lib/stores/dialog-store"
import { useDMXStore } from "@/lib/stores/dmx-store"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { useEffect } from "react"

/** Leaves time for the black frame to go out before the app stops sending. */
const LAST_FRAME_DELAY_MS = 150

/**
 * Asks before closing the window while live, or with unsaved changes. Reads
 * the stores when the close is requested, so the listener is registered once.
 */
export function useCloseGuard() {
  useEffect(() => {
    const window = getCurrentWindow()
    let asking = false

    const unlisten = window.onCloseRequested(async (event) => {
      const { isLive } = usePlaybackStore.getState()
      const { isDirty, project } = useProjectStore.getState()
      const unsaved = isDirty && project !== null
      if (!isLive && !unsaved) return

      event.preventDefault()
      // A second click on the close button while a dialog is open.
      if (asking) return
      asking = true
      try {
        if (
          isLive &&
          !(await confirmDialog({
            title: "The show is live",
            description:
              "Closing StageCraft ends the show: the lights go to black, and the sound and the projection stop.",
            severity: "warning",
            confirmLabel: "End the show and close",
            cancelLabel: "Keep the show running",
            destructive: true,
          }))
        ) {
          return
        }

        if (unsaved) {
          const choice = await showDialog({
            title: "Save changes before closing?",
            description: `"${project.name}" has unsaved changes.`,
            severity: "warning",
            cancelLabel: "Cancel",
            actions: [
              { id: "discard", label: "Don't save", variant: "outline" },
              { id: "save", label: "Save" },
            ],
          })
          if (choice === null) return
          if (choice === "save") {
            await useProjectStore.getState().save()
            // Save failed, or the "Save as" dialog was cancelled.
            if (useProjectStore.getState().isDirty) return
          } else {
            // Discarded on purpose: nothing to offer at the next launch.
            await clearRecovery()
          }
        }

        if (usePlaybackStore.getState().isLive) {
          // Without the app, the interface holds its last frame: make it black.
          await useDMXStore.getState().emergencyStop()
          await new Promise((resolve) =>
            setTimeout(resolve, LAST_FRAME_DELAY_MS),
          )
        }
        await whenRecoveryIdle()
        await window.destroy()
      } finally {
        asking = false
      }
    })

    return () => {
      unlisten.then((stop) => stop())
    }
  }, [])
}
