import {
  goAction,
  usePlaybackStore,
  type GoAction,
} from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { Scene, StartData, TriggerData } from "@/lib/types"
import { useShallow } from "zustand/react/shallow"

/**
 * What the operator must know, in one value:
 * - `cue`: a manual trigger waits: the operator acts (GO), on `lines` if any;
 * - `auto`: the scene runs on its own: nothing to do;
 * - `paused`: the show is paused: resume it;
 * - `ready`: nothing playing (not started yet, or stopped): GO starts `next`;
 * - `ended`: the scene is over: GO starts `next`, or it was the last one.
 */
export type LiveStatus =
  | { kind: "cue"; scene: Scene; lines: string[] }
  | { kind: "auto"; scene: Scene }
  | { kind: "paused"; scene?: Scene }
  | { kind: "ready"; next?: Scene }
  | { kind: "ended"; scene?: Scene; next?: Scene }

export interface LiveInfo {
  status: LiveStatus
  go: GoAction
  /** The scene playing, or the last one played. */
  scene?: Scene
  /** Instructions written on the Start node of that scene. */
  instructions?: string
}

export function useLiveStatus(): LiveInfo {
  const project = useProjectStore((s) => s.project)
  const state = usePlaybackStore(
    useShallow((s) => ({
      isLive: s.isLive,
      isPlaying: s.isPlaying,
      isPaused: s.isPaused,
      awaitingTrigger: s.awaitingTrigger,
      waitingTriggerIds: s.waitingTriggerIds,
      sceneEnded: s.sceneEnded,
      nextSceneId: s.nextSceneId,
      currentSceneId: s.currentSceneId,
      // Not `waitingFor`: the delay countdown changes 10 times a second and
      // would re-render the whole live screen. `DelayCountdown` reads it.
    })),
  )

  const findScene = (id: string | null | undefined) =>
    id ? project?.scenes.find((s) => s.id === id) : undefined

  const go = goAction(state, project)
  const scene = findScene(state.currentSceneId)
  const next = go.kind === "scene" ? findScene(go.sceneId) : undefined
  const start = scene?.nodes.find((n) => n.type === "start")
  const instructions =
    (start?.data as StartData | undefined)?.instructions?.trim() || undefined

  let status: LiveStatus
  if (state.isPaused) {
    status = { kind: "paused", scene }
  } else if (scene && state.awaitingTrigger) {
    status = {
      kind: "cue",
      scene,
      lines: triggerLines(scene, state.waitingTriggerIds),
    }
  } else if (scene && state.isPlaying && !state.sceneEnded) {
    status = { kind: "auto", scene }
  } else if (state.sceneEnded) {
    status = { kind: "ended", scene, next }
  } else {
    status = { kind: "ready", next }
  }

  return { status, go, scene, instructions }
}

/** The lines written on the triggers waiting: what the operator waits for. */
function triggerLines(scene: Scene, waitingIds: string[]) {
  const lines = waitingIds
    .map((id) => scene.nodes.find((n) => n.id === id))
    .map((n) => (n?.data as TriggerData | undefined)?.helpText?.trim())
    .filter((line): line is string => !!line)
  return [...new Set(lines)]
}
