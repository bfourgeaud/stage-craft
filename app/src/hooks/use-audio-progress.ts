import { invoke } from "@tauri-apps/api/core"
import { useEffect, useState } from "react"
import { create } from "zustand"

/**
 * The last position reported by the projection window for the video playing
 * (`media-progress`, fed by `use-app-events.ts`). Matched by play id.
 */
export const useVideoProgressStore = create<{
  progress: {
    playId: number
    positionMs: number
    durationMs: number | null
    paused: boolean
  } | null
}>()(() => ({ progress: null }))

/** `audio.rs`, `AudioProgress`. */
export interface AudioProgress {
  assetId: string
  playId: number
  positionMs: number
  /** Unknown for some files. One turn for a loop. */
  durationMs: number | null
  paused: boolean
}

const POLL_MS = 250

/**
 * Position of the sounds playing, by play id, asked to Rust while `enabled`.
 * A failed poll is skipped: the progress bars are only a help.
 */
export function useAudioProgress(enabled: boolean) {
  const [progress, setProgress] = useState<Map<number, AudioProgress>>(
    () => new Map(),
  )

  useEffect(() => {
    if (!enabled) {
      setProgress(new Map())
      return
    }
    let cancelled = false
    let busy = false
    const poll = async () => {
      // A slow answer must not pile up requests.
      if (busy) return
      busy = true
      try {
        const list = await invoke<AudioProgress[]>("get_audio_progress")
        if (!cancelled) setProgress(new Map(list.map((p) => [p.playId, p])))
      } catch {
        // Skipped: the next poll will try again.
      } finally {
        busy = false
      }
    }
    void poll()
    const timer = setInterval(() => void poll(), POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [enabled])

  return progress
}

export const formatTime = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(total / 60)
  return `${minutes}:${String(total % 60).padStart(2, "0")}`
}
