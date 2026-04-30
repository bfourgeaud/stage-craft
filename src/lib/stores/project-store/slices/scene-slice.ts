import { Scene } from "@/lib/types"
import { Draft } from "immer"
import { v4 as uuid } from "uuid"
import { ProjectStateCreator } from "../types"
import { applyProjectChange } from "../utils"

export interface SceneSlice {
  scenes: {
    addScene: (name: string) => void
    removeScene: (id: string) => void
    updateScene: (id: string, updates: Partial<Scene>) => void
  }
}

export const createSceneSlice: ProjectStateCreator<SceneSlice> = (set) => ({
  scenes: {
    addScene: (name: string) => {
      const newScene: Draft<Scene> = {
        id: uuid(),
        name,
        nodes: [
          {
            id: uuid(),
            type: "start",
            position: { x: 100, y: 200 },
            data: {
              type: "start",
              label: "Start",
              autoFollow: true,
              stopMedia: true,
            },
          },
        ],
        edges: [],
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
  },
})
