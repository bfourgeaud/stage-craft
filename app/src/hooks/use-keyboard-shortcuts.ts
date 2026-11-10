import { useDMXStore } from "@/lib/stores/dmx-store"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectHistory, useProjectStore } from "@/lib/stores/project-store"
import { useCallback, useEffect } from "react"

interface KeyboardShortcutsOptions {
  isLiveScreen?: boolean
}

export function useKeyboardShortcuts(options: KeyboardShortcutsOptions = {}) {
  const { isLiveScreen = false } = options
  const { blackout, emergencyStop } = useDMXStore()
  const {
    isLive,
    isPaused,
    stop,
    pause,
    resume,
    triggerNext,
    waitingFor,
  } = usePlaybackStore()
  const { project, save } = useProjectStore()
  const { undo, redo } = useProjectHistory()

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
        save()
      }

      // Ctrl+Z: Undo - always available
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault()
        undo()
      }

      // Ctrl+Y: Redo - always available
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "y") {
        event.preventDefault()
        redo()
      }

      // Emergency keys of the live screen, live or not. The light and sound
      // part is done by one Rust command each, whatever the state of React or
      // of the playback engine.
      if (isLiveScreen && !event.repeat) {
        switch (event.key.toLowerCase()) {
          case "escape":
            event.preventDefault()
            void emergencyStop()
            // Then the playback state, which no longer drives anything.
            if (usePlaybackStore.getState().isPlaying) void stop()
            return

          case "b":
            event.preventDefault()
            void blackout()
            return
        }
      }

      // Playback shortcuts - only available when live mode is active and playing
      if (isLiveScreen && isLive) {
        switch (event.key.toLowerCase()) {
          case " ":
            // Space: Pause/Resume
            event.preventDefault()
            if (isPaused) {
              resume()
            } else {
              pause()
            }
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
    },
    [
      blackout,
      emergencyStop,
      isPaused,
      stop,
      pause,
      resume,
      triggerNext,
      waitingFor,
      project,
      isLiveScreen,
      save,
      undo,
      redo,
    ],
  )

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [handleKeyDown])
}
