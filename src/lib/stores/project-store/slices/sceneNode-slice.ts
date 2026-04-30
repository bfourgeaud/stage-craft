import { SceneEdge, SceneNode } from "@/lib/types"
import { v4 as uuid } from "uuid"
import { ProjectStateCreator } from "../types"
import { applyProjectChange } from "../utils"

export interface SceneNodeSlice {
  addNode: (sceneId: string, node: Omit<SceneNode, "id">) => string
  removeNode: (sceneId: string, id: string) => void
  updateNode: (
    sceneId: string,
    nodeId: string,
    updates: Partial<SceneNode>,
  ) => void
  addEdge: (sceneId: string, edge: Omit<SceneEdge, "id">) => void
  removeEdge: (sceneId: string, id: string) => void
}

export const createSceneNodeSlice: ProjectStateCreator<SceneNodeSlice> = (
  set,
) => ({
  addNode: (sceneId, node) => {
    const id = uuid()
    applyProjectChange(set, (p) => {
      const scene = p.scenes.find((s) => s.id === sceneId)
      if (scene) {
        scene.nodes.push({ ...node, id })
      }
    })
    return id
  },
  updateNode: (sceneId, nodeId, updates) =>
    applyProjectChange(set, (p) => {
      const scene = p.scenes.find((s) => s.id === sceneId)
      if (scene) {
        const node = scene.nodes.find((n) => n.id === nodeId)
        if (node) Object.assign(node, updates)
      }
    }),
  removeNode: (sceneId, nodeId) =>
    applyProjectChange(set, (p) => {
      const scene = p.scenes.find((s) => s.id === sceneId)
      if (scene) {
        scene.nodes = scene.nodes.filter((n) => n.id !== nodeId)
        scene.edges = scene.edges.filter(
          (e) => e.source !== nodeId && e.target !== nodeId,
        )
      }
    }),
  addEdge: (sceneId, edge) => {
    const id = uuid()
    applyProjectChange(set, (p) => {
      const scene = p.scenes.find((s) => s.id === sceneId)
      if (scene) {
        scene.edges.push({ ...edge, id })
      }
    })
    return id
  },
  removeEdge: (sceneId, edgeId) =>
    applyProjectChange(set, (p) => {
      const scene = p.scenes.find((s) => s.id === sceneId)
      if (scene) {
        scene.edges = scene.edges.filter((e) => e.id !== edgeId)
      }
    }),
})
