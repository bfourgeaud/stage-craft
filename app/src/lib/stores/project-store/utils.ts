import { Draft } from "immer"
import { ProjectState, ProjectUpdater } from "./types"

// Cette fonction sera utilisée par tes slices
export const applyProjectChange = (set: any, recipe: ProjectUpdater) => {
  set((state: Draft<ProjectState>) => {
    if (!state.project) return

    // 1. Exécuter la modification demandée (addScene, updateNode, etc.)
    recipe(state.project)

    // 2. Injecter les effets de bord automatiques
    state.project.updatedAt = new Date().toISOString()
    state.isDirty = true
  })
}
