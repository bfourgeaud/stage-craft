import { useDMXStore } from "@/lib/stores/dmx-store"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import { useCallback, useEffect } from "react"

interface KeyboardShortcutsOptions {
  isLiveMode?: boolean
}

export function useKeyboardShortcuts(options: KeyboardShortcutsOptions = {}) {
  const { isLiveMode = false } = options
  const { blackout } = useDMXStore()
  const { isPlaying, isPaused, stop, pause, resume, triggerNext, waitingFor } =
    usePlaybackStore()
  const { project, exportProject } = useProjectStore()

  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      // Ignore if user is typing in an input
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement
      ) {
        return
      }

      // Ctrl+S: Save/Export project - always available
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "s" &&
        project
      ) {
        event.preventDefault()
        const json = exportProject()
        if (json) {
          const blob = new Blob([json], { type: "application/json" })
          const url = URL.createObjectURL(blob)
          const a = document.createElement("a")
          a.href = url
          a.download = `${project.name}.theatre`
          a.click()
          URL.revokeObjectURL(url)
        }
        return
      }

      // Playback shortcuts - only available when live mode is active and playing
      if (isLiveMode && isPlaying) {
        switch (event.key.toLowerCase()) {
          case "escape":
            // Emergency blackout and stop
            event.preventDefault()
            blackout()
            stop()
            return

          case " ":
            // Space: Pause/Resume
            event.preventDefault()
            if (isPaused) {
              resume()
            } else {
              pause()
            }
            return

          case "b":
            // B: Blackout (but don't stop)
            event.preventDefault()
            blackout()
            return

          case "arrowright":
            // Trigger next (for manual conditions)
            event.preventDefault()
            if (waitingFor.type === "manual") {
              triggerNext()
            }
            return
        }

        // Number keys 1-9: Quick scene triggers - only when playing
        if (
          event.key >= "1" &&
          event.key <= "9" &&
          !event.metaKey &&
          !event.ctrlKey
        ) {
          event.preventDefault()
          const sceneIndex = parseInt(event.key) - 1
          if (project && project.scenes[sceneIndex]) {
            const { play } = usePlaybackStore.getState()
            play(project.scenes[sceneIndex].id)
          }
          return
        }
      }

      // Live mode shortcuts - available when in live mode (even if not playing)
      if (isLiveMode) {
        switch (event.key.toLowerCase()) {
          case "escape":
            // Emergency blackout
            event.preventDefault()
            blackout()
            if (isPlaying) stop()
            return

          case "b":
            // B: Blackout
            event.preventDefault()
            blackout()
            return
        }
      }
    },
    [
      blackout,
      isPlaying,
      isPaused,
      stop,
      pause,
      resume,
      triggerNext,
      waitingFor,
      project,
      exportProject,
      isLiveMode,
    ],
  )

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [handleKeyDown])
}
