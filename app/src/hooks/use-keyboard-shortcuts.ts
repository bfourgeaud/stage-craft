import { useDMXStore } from "@/lib/stores/dmx-store"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import { useEffect } from "react"

interface KeyboardShortcutsOptions {
  isLiveScreen?: boolean
}

/** Shown on the live buttons and in the shortcut help. */
export const LIVE_KEYS = {
  go: "Space",
  goAlt: "→",
  back: "←",
  skipWait: "S",
  pause: "P",
  blackout: "B",
  emergencyStop: "Esc",
  scenes: "1-9",
} as const

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLInputElement ||
  target instanceof HTMLTextAreaElement ||
  target instanceof HTMLSelectElement

/**
 * A key pressed in an open dialog belongs to it: Esc closes it (it must not
 * black out the stage when the operator only wants to cancel), Space clicks
 * the focused button. The emergency stop stays on the live screen's button.
 */
const inDialog = (target: EventTarget | null) =>
  target instanceof Element &&
  !!target.closest('[role="dialog"], [role="alertdialog"]')

/** Controls that move with the arrow keys: → must not also GO, nor ← go back. */
const ARROW_ROLES = new Set(["slider", "tab", "radio", "menuitem", "option"])
const usesArrows = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  ARROW_ROLES.has(target.getAttribute("role") ?? "")

/**
 * The stores are read when a key is pressed, not subscribed to: the live
 * view would otherwise re-render, and the listener be added again, at every
 * update of the playback (10 times a second during a delay).
 */
export function useKeyboardShortcuts(options: KeyboardShortcutsOptions = {}) {
  const { isLiveScreen = false } = options

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTyping(event.target)) return

      const playback = usePlaybackStore.getState()
      const projectStore = useProjectStore.getState()
      const ctrl = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()

      // Ctrl+S: Save project - always available
      if (ctrl && key === "s" && projectStore.project) {
        event.preventDefault()
        void projectStore.save()
        return
      }

      // Undo / redo: never during a live, the show must not change under
      // the operator's hands.
      if (ctrl && (key === "z" || key === "y")) {
        event.preventDefault()
        if (playback.isLive) return
        const history = useProjectStore.temporal.getState()
        if (key === "z") history.undo()
        else history.redo()
        return
      }

      if (!isLiveScreen || ctrl || inDialog(event.target)) return

      // Emergency keys of the live screen, live or not. The light and sound
      // part is done by one Rust command each, whatever the state of React or
      // of the playback engine.
      if (!event.repeat) {
        switch (key) {
          case "escape":
            event.preventDefault()
            // Esc in the "jump?" dialog only closes it.
            if (playback.jumpRequest) {
              playback.cancelJump()
              return
            }
            playback.emergencyStop()
            return

          case "b":
            event.preventDefault()
            void useDMXStore.getState().blackout()
            return
        }
      }

      if (!playback.isLive) return

      switch (key) {
        case "arrowright":
        case " ":
          if (key === "arrowright" && usesArrows(event.target)) return
          // GO. preventDefault also keeps Space from clicking a focused button.
          event.preventDefault()
          if (!event.repeat && !playback.jumpRequest) void playback.goNext()
          return

        // Always confirmed.
        case "arrowleft":
          if (usesArrows(event.target)) return
          event.preventDefault()
          if (!event.repeat) playback.requestBack()
          return

        case "s":
          event.preventDefault()
          if (!event.repeat) void playback.skipWait()
          return

        case "p":
          event.preventDefault()
          if (event.repeat) return
          if (playback.isPaused) void playback.resume()
          else void playback.pause()
          return
      }

      // 1-9: jump to a scene, confirmed when cues are left out.
      if (event.key >= "1" && event.key <= "9" && !event.repeat) {
        event.preventDefault()
        const scene = projectStore.project?.scenes[parseInt(event.key, 10) - 1]
        if (scene?.cues.length) playback.requestScene(scene.id)
      }
    }

    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [isLiveScreen])
}
