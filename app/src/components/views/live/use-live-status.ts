import { triggerOf } from "@/lib/cue-nav"
import { usePlaybackStore, type GoAction } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { Cue, Scene } from "@/lib/types"
import { useShallow } from "zustand/react/shallow"

/**
 * What the operator must know:
 * - `ready`: nothing playing (not started yet, or stopped): GO plays the next
 *   cue;
 * - `cue`: the next cue waits for GO: the operator acts, on its line if any;
 * - `auto`: the next cue plays on its own: nothing to do;
 * - `paused`: the show is paused: resume it;
 * - `ended`: every cue has played, or there is none.
 */
export type LiveStatus = "ready" | "cue" | "auto" | "paused" | "ended"

/** The cue that plays next. */
export interface NextCue {
  scene: Scene
  cue: Cue
  index: number
  /** What the operator waits for, if GO plays it. */
  line?: string
  /** The scene on stage changes with it. */
  startsScene: boolean
}

export interface LiveInfo {
  status: LiveStatus
  go: GoAction
  /** The scene on stage. */
  scene?: Scene
  next?: NextCue
}

export function useLiveStatus(): LiveInfo {
  const project = useProjectStore((s) => s.project)
  const state = usePlaybackStore(
    useShallow((s) => ({
      isPlaying: s.isPlaying,
      isPaused: s.isPaused,
      currentSceneId: s.currentSceneId,
      nextSceneId: s.next?.sceneId,
      nextIndex: s.next?.cueIndex,
      go: s.go,
    })),
  )

  const scenes = project?.scenes ?? []
  const { go, nextSceneId, nextIndex } = state
  const scene = scenes.find((s) => s.id === state.currentSceneId)

  let next: NextCue | undefined
  const nextScene = scenes.find((s) => s.id === nextSceneId)
  const cue = nextIndex !== undefined ? nextScene?.cues[nextIndex] : undefined
  if (nextScene && cue && nextIndex !== undefined) {
    const at = { sceneId: nextScene.id, cueIndex: nextIndex }
    const trigger = triggerOf(scenes, at)
    next = {
      scene: nextScene,
      cue,
      index: nextIndex,
      line: trigger.type === "go" ? trigger.line?.trim() : undefined,
      startsScene: nextIndex === 0,
    }
  }

  let status: LiveStatus
  if (state.isPaused) status = "paused"
  else if (!next) status = "ended"
  else if (!state.isPlaying) status = "ready"
  else status = go.kind === "cue" ? "cue" : "auto"

  return { status, go, scene, next }
}
