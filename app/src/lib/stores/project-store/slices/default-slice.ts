// src/lib/stores/project/slices/media-slice.ts
import { Project } from "@/lib/types"
import { readTextFile, writeTextFile } from "@tauri-apps/plugin-fs"
import { Draft } from "immer"
import { v4 as uuid } from "uuid"
import { ProjectState, ProjectStateCreator } from "../types"

import { DEFAULT_PROJECT } from "@/lib/constants"
import {
  open as openDialog,
  save as saveDialog,
} from "@tauri-apps/plugin-dialog"

export interface DefaultSlice {
  project: Project | null
  currentPath: string | null
  isDirty: boolean

  // Actions Globales
  setProject: (project: Project | null, path?: string) => void

  // Actions de fichiers
  create: (name: string, description: string) => void
  save: () => Promise<void>
  saveAs: () => Promise<void>
  open: () => Promise<void>
  autoLoadLast: () => Promise<void>
}

export const createDefaultProjectSlice: ProjectStateCreator<DefaultSlice> = (
  set,
  get,
) => ({
  project: null,
  currentPath: null,
  isDirty: false,

  create: (name, desc) => {
    set((state) => {
      state.project = {
        ...DEFAULT_PROJECT,
        id: uuid(),
        name,
        description: desc,
      }
      state.isDirty = false
    })
  },

  setProject: (project, path) => {
    set((state: Draft<ProjectState>) => {
      state.project = project ? { ...DEFAULT_PROJECT, ...project } : null
      state.currentPath = path ?? null
      state.isDirty = false
    })
  },

  save: async () => {
    const { project, currentPath, saveAs } = get()
    if (!project) return
    if (!currentPath) return saveAs()

    await writeTextFile(currentPath, JSON.stringify(project, null, 2))
    set({ isDirty: false })
  },

  saveAs: async () => {
    const { project } = get()
    if (!project) return

    const path = await saveDialog({
      filters: [{ name: "Theatre Project", extensions: ["theatre"] }],
      defaultPath: `${project.name}.theatre`,
    })

    if (path) {
      await writeTextFile(path, JSON.stringify(project, null, 2))
      set({ currentPath: path, isDirty: false })
      localStorage.setItem("last_project_path", path)
    }
  },

  open: async () => {
    const path = await openDialog({
      multiple: false,
      filters: [{ name: "Theatre Project", extensions: ["theatre"] }],
    })

    if (path && typeof path === "string") {
      const content = await readTextFile(path)
      const project = JSON.parse(content) as Project
      get().setProject(project, path)
    }
  },

  autoLoadLast: async () => {
    const lastPath = localStorage.getItem("last_project_path")
    if (lastPath) {
      try {
        const content = await readTextFile(lastPath)
        const project = JSON.parse(content) as Project
        get().setProject(project, lastPath)
      } catch (e) {
        console.warn("Impossible de charger le dernier projet", e)
      }
    }
  },
})
