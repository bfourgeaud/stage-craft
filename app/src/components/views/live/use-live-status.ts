import { cueNumber, triggerOf, type CuePosition } from "@/lib/cue-nav"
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

export interface LiveCue {
  scene: Scene
  cue: Cue
  index: number
  /** "2.3" */
  number: string
}

/** The cue that plays next. */
export interface NextCue extends LiveCue {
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
  /** The cue on stage: the last one played. */
  current?: LiveCue
  next?: NextCue
}

function findCue(scenes: Scene[], at: CuePosition | null): LiveCue | undefined {
  const sceneIndex = scenes.findIndex((s) => s.id === at?.sceneId)
  const scene = scenes[sceneIndex]
  const cue = at && scene?.cues[at.cueIndex]
  if (!cue) return undefined
  const number = cueNumber(sceneIndex, at.cueIndex)
  return { scene, cue, index: at.cueIndex, number }
}

export function useLiveStatus(): LiveInfo {
  const project = useProjectStore((s) => s.project)
  const state = usePlaybackStore(
    useShallow((s) => ({
      isPlaying: s.isPlaying,
      isPaused: s.isPaused,
      current: s.current,
      nextAt: s.next,
      go: s.go,
    })),
  )

  const scenes = project?.scenes ?? []
  const { go, nextAt } = state
  const current = findCue(scenes, state.current)
  const scene = current?.scene

  let next: NextCue | undefined
  const nextCue = findCue(scenes, nextAt)
  if (nextCue && nextAt) {
    const trigger = triggerOf(scenes, nextAt)
    next = {
      ...nextCue,
      line: trigger.type === "go" ? trigger.line?.trim() : undefined,
      startsScene: nextCue.index === 0,
    }
  }

  let status: LiveStatus
  if (state.isPaused) status = "paused"
  else if (!next) status = "ended"
  else if (!state.isPlaying) status = "ready"
  else status = go.kind === "cue" ? "cue" : "auto"

  return { status, go, scene, current, next }
}
