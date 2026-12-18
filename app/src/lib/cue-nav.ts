import type { CueTrigger, Scene } from "./types"

/** A cue, by its place. `NextCue` in `cues.rs`. */
export interface CuePosition {
  sceneId: string
  cueIndex: number
}

/** "2.3": the third cue of the second scene. */
export const cueNumber = (sceneIndex: number, cueIndex: number) =>
  `${sceneIndex + 1}.${cueIndex + 1}`

/** The scene in the editor, for the list of scenes to scroll to it. */
export const sceneElementId = (sceneId: string) => `scene-${sceneId}`

/** The first cue of the show, maybe not in its first scene. */
export const isShowStart = (
  scenes: Scene[],
  { sceneId, cueIndex }: CuePosition,
) => cueIndex === 0 && scenes.find((s) => s.cues.length > 0)?.id === sceneId

/** What really starts a cue: the operator always starts the show. */
export const triggerOf = (scenes: Scene[], at: CuePosition): CueTrigger => {
  const trigger = scenes.find((s) => s.id === at.sceneId)?.cues[at.cueIndex]
    ?.trigger
  return trigger && !(trigger.type === "follow" && isShowStart(scenes, at))
    ? trigger
    : { type: "go" }
}

/**
 * The cues that play before `next`, over all the scenes. `null`: every cue has
 * played.
 */
export function cuesBefore(
  scenes: Scene[],
  next: CuePosition | null,
): CuePosition[] {
  const before: CuePosition[] = []
  for (const { id, cues } of scenes) {
    const isLast = id === next?.sceneId
    const count = isLast ? Math.min(next!.cueIndex, cues.length) : cues.length
    for (let cueIndex = 0; cueIndex < count; cueIndex++) {
      before.push({ sceneId: id, cueIndex })
    }
    if (isLast) break
  }
  return before
}

/** Where "Back" goes: the last GO before `next`. Null when there is none. */
export const previousGo = (
  scenes: Scene[],
  next: CuePosition | null,
): CuePosition | null =>
  cuesBefore(scenes, next)
    .reverse()
    .find((at) => triggerOf(scenes, at).type === "go") ?? null

/** Where a live was, to find it again in the project as it is now. */
export interface SavedPosition {
  sceneId: string
  cueIndex: number
  /** Null once the show was over. */
  cueId: string | null
}

/** Null if the scene is gone. */
export function findPosition(
  scenes: Scene[],
  { sceneId, cueIndex, cueId }: SavedPosition,
): CuePosition | null {
  const cues = scenes.find((s) => s.id === sceneId)?.cues
  if (!cues) return null
  if (cueId === null) return { sceneId, cueIndex: cues.length }
  const index = cues.findIndex((c) => c.id === cueId)
  return {
    sceneId,
    cueIndex: index >= 0 ? index : Math.min(cueIndex, cues.length),
  }
}
