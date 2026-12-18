import { usePlaybackStore, type GoAction } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { Cue, Scene } from "@/lib/types"
import { useShallow } from "zustand/react/shallow"

/**
 * What the operator must know, in one value:
 * - `cue`: `cue` waits for GO: the operator acts, on its line if any;
 * - `auto`: the scene runs on its own: nothing to do;
 * - `paused`: the show is paused: resume it;
 * - `ready`: nothing playing (not started yet, or stopped): GO starts `next`;
 * - `ended`: the scene is over: GO starts `next`, or it was the last one.
 */
export type LiveStatus =
  | { kind: "cue"; scene: Scene; cue: Cue }
  /** `cue` plays next, on its own. */
  | { kind: "auto"; scene: Scene; cue?: Cue }
  | { kind: "paused"; scene?: Scene }
  | { kind: "ready"; next?: Scene }
  | { kind: "ended"; scene?: Scene; next?: Scene }

export interface LiveInfo {
  status: LiveStatus
  go: GoAction
  /** The scene playing, or the last one played. */
  scene?: Scene
  /** Instructions written for that scene. */
  instructions?: string
}

export function useLiveStatus(): LiveInfo {
  const project = useProjectStore((s) => s.project)
  const state = usePlaybackStore(
    useShallow((s) => ({
      isPlaying: s.isPlaying,
      isPaused: s.isPaused,
      sceneEnded: s.sceneEnded,
      currentSceneId: s.currentSceneId,
      cueIndex: s.cueIndex,
      go: s.go,
    })),
  )

  const findScene = (id: string | null | undefined) =>
    id ? project?.scenes.find((s) => s.id === id) : undefined

  const { go } = state
  const scene = findScene(state.currentSceneId)
  const next = go.kind === "scene" ? findScene(go.sceneId) : undefined
  const instructions = scene?.instructions?.trim() || undefined
  const cue = state.cueIndex !== null ? scene?.cues[state.cueIndex] : undefined

  let status: LiveStatus
  if (state.isPaused) {
    status = { kind: "paused", scene }
  } else if (scene && cue && go.kind === "cue") {
    status = { kind: "cue", scene, cue }
  } else if (scene && state.isPlaying && !state.sceneEnded) {
    status = { kind: "auto", scene, cue }
  } else if (state.sceneEnded) {
    status = { kind: "ended", scene, next }
  } else {
    status = { kind: "ready", next }
  }

  return { status, go, scene, instructions }
}
