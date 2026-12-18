import type { Cue, CueAction, Project } from "@/lib/types"
import type { Draft } from "immer"
import { v4 as uuid } from "uuid"
import { ProjectStateCreator } from "../types"
import { applyProjectChange } from "../utils"

/** `Omit` on each kind of action, not on what they have in common. */
type WithoutId<T> = T extends { id: string } ? Omit<T, "id"> : never
export type NewCueAction = WithoutId<CueAction>

export interface CueSlice {
  /** Added after `afterId`, or at the end of the scene. Returns its id. */
  addCue: (sceneId: string, cue: Omit<Cue, "id">, afterId?: string) => string
  updateCue: (
    sceneId: string,
    cueId: string,
    updates: Partial<Omit<Cue, "id" | "actions">>,
  ) => void
  removeCue: (sceneId: string, cueId: string) => void
  /**
   * Plays it one step earlier (-1) or later (1). At the edge of its scene, it
   * goes into the scene before or after.
   */
  moveCue: (sceneId: string, cueId: string, offset: -1 | 1) => void
  addAction: (sceneId: string, cueId: string, action: NewCueAction) => string
  /** Replaces the action that has the same id. */
  setAction: (sceneId: string, cueId: string, action: CueAction) => void
  removeAction: (sceneId: string, cueId: string, actionId: string) => void
}

const findScene = (project: Draft<Project>, sceneId: string) =>
  project.scenes.find((scene) => scene.id === sceneId)

const findCue = (project: Draft<Project>, sceneId: string, cueId: string) =>
  findScene(project, sceneId)?.cues.find((cue) => cue.id === cueId)

export const createCueSlice: ProjectStateCreator<CueSlice> = (set) => ({
  addCue: (sceneId, cue, afterId) => {
    const id = uuid()
    applyProjectChange(set, (p) => {
      const cues = findScene(p, sceneId)?.cues
      if (!cues) return
      const after = cues.findIndex((c) => c.id === afterId)
      cues.splice(after >= 0 ? after + 1 : cues.length, 0, { ...cue, id })
    })
    return id
  },

  updateCue: (sceneId, cueId, updates) =>
    applyProjectChange(set, (p) => {
      const cue = findCue(p, sceneId, cueId)
      if (cue) Object.assign(cue, updates)
    }),

  removeCue: (sceneId, cueId) =>
    applyProjectChange(set, (p) => {
      const scene = findScene(p, sceneId)
      if (scene) scene.cues = scene.cues.filter((cue) => cue.id !== cueId)
    }),

  moveCue: (sceneId, cueId, offset) =>
    applyProjectChange(set, (p) => {
      const scene = p.scenes.findIndex((s) => s.id === sceneId)
      const cues = p.scenes[scene]?.cues
      const from = cues?.findIndex((cue) => cue.id === cueId) ?? -1
      if (from < 0) return
      const to = from + offset
      if (to >= 0 && to < cues.length) {
        cues.splice(to, 0, ...cues.splice(from, 1))
        return
      }
      const neighbour = p.scenes[scene + offset]?.cues
      if (!neighbour) return
      neighbour.splice(
        offset < 0 ? neighbour.length : 0,
        0,
        ...cues.splice(from, 1),
      )
    }),

  addAction: (sceneId, cueId, action) => {
    const id = uuid()
    applyProjectChange(set, (p) => {
      findCue(p, sceneId, cueId)?.actions.push({ ...action, id })
    })
    return id
  },

  setAction: (sceneId, cueId, action) =>
    applyProjectChange(set, (p) => {
      const actions = findCue(p, sceneId, cueId)?.actions
      const index = actions?.findIndex((a) => a.id === action.id) ?? -1
      if (actions && index >= 0) actions[index] = action
    }),

  removeAction: (sceneId, cueId, actionId) =>
    applyProjectChange(set, (p) => {
      const cue = findCue(p, sceneId, cueId)
      if (cue) cue.actions = cue.actions.filter((a) => a.id !== actionId)
    }),
})
