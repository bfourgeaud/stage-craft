import { Scene } from "@/lib/types"
import { Draft } from "immer"
import { v4 as uuid } from "uuid"
import { ProjectStateCreator } from "../types"
import { applyProjectChange } from "../utils"

export interface SceneSlice {
  /** Added at the end, with a first cue on GO. Returns its id. */
  addScene: (name: string) => string
  removeScene: (id: string) => void
  updateScene: (id: string, updates: Partial<Scene>) => void
  /** With its cues. `offset`: -1 to play it earlier, 1 later. */
  moveScene: (id: string, offset: number) => void
}

export const createSceneSlice: ProjectStateCreator<SceneSlice> = (set) => ({
  addScene: (name: string) => {
    const newScene: Draft<Scene> = {
      id: uuid(),
      name,
      stopMedia: true,
      cues: [{ id: uuid(), trigger: { type: "go" }, actions: [] }],
    }
    applyProjectChange(set, (p) => p.scenes.push(newScene))
    return newScene.id
  },
  removeScene: (id: string) =>
    applyProjectChange(set, (p) => {
      p.scenes = p.scenes.filter((s) => s.id !== id)
    }),
  updateScene: (id: string, updates: Partial<Scene>) =>
    applyProjectChange(set, (p) => {
      const i = p.scenes.findIndex((s) => s.id === id)
      if (i !== -1) Object.assign(p.scenes[i], updates)
    }),
  moveScene: (id, offset) =>
    applyProjectChange(set, (p) => {
      const from = p.scenes.findIndex((s) => s.id === id)
      const to = from + offset
      if (from < 0 || to < 0 || to >= p.scenes.length) return
      p.scenes.splice(to, 0, ...p.scenes.splice(from, 1))
    }),
})
