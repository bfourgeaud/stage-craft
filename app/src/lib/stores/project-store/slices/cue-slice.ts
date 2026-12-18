import type { Cue, CueAction, Project } from "@/lib/types"
import type { Draft } from "immer"
import { v4 as uuid } from "uuid"
import { ProjectStateCreator } from "../types"
import { applyProjectChange } from "../utils"

/** `Omit` on each kind of action, not on what they have in common. */
type WithoutId<T> = T extends { id: string } ? Omit<T, "id"> : never
export type NewCueAction = WithoutId<CueAction>

export interface CueSlice {
  /** Added at the end. Returns its id. */
  addCue: (sceneId: string, cue: Omit<Cue, "id">) => string
  updateCue: (
    sceneId: string,
    cueId: string,
    updates: Partial<Omit<Cue, "id" | "actions">>,
  ) => void
  removeCue: (sceneId: string, cueId: string) => void
  /** `offset`: -1 to play it earlier, 1 later. */
  moveCue: (sceneId: string, cueId: string, offset: number) => void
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
  addCue: (sceneId, cue) => {
    const id = uuid()
    applyProjectChange(set, (p) => {
      findScene(p, sceneId)?.cues.push({ ...cue, id })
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
      const cues = findScene(p, sceneId)?.cues
      const from = cues?.findIndex((cue) => cue.id === cueId) ?? -1
      const to = from + offset
      if (!cues || from < 0 || to < 0 || to >= cues.length) return
      cues.splice(to, 0, ...cues.splice(from, 1))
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
