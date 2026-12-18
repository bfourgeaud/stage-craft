import type { Cue, Scene } from "./types"

/**
 * Where "Back" goes: the last GO of the scene before `next`, the cue that
 * plays next (the number of cues once the scene is over). Without one, the
 * beginning of the scene. Null when there is nothing before.
 */
export function previousGo(cues: Cue[], next: number): number | null {
  for (let i = next - 1; i >= 0; i--) {
    if (cues[i]?.trigger.type === "go") return i
  }
  return next > 0 ? 0 : null
}

/** Where a live was, to find it again in the project as it is now. */
export interface SavedPosition {
  sceneId: string
  cueIndex: number
  /** Null once the scene was over. */
  cueId: string | null
}

/** Null if the scene is gone. */
export function findPosition(
  scenes: Scene[],
  { sceneId, cueIndex, cueId }: SavedPosition,
): { sceneId: string; cueIndex: number } | null {
  const cues = scenes.find((s) => s.id === sceneId)?.cues
  if (!cues) return null
  if (cueId === null) return { sceneId, cueIndex: cues.length }
  const index = cues.findIndex((c) => c.id === cueId)
  return {
    sceneId,
    cueIndex: index >= 0 ? index : Math.min(cueIndex, cues.length),
  }
}
