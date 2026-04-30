import type {
  DMXFixture,
  DMXUniversePreset,
  MediaAsset,
  MediaAssetType,
  Project,
  Scene,
  SceneEdge,
  SceneNode,
} from "@/lib/types"
import { throttle } from "@tanstack/pacer"
import {
  open as openDialog,
  save as saveDialog,
} from "@tauri-apps/plugin-dialog"
import { readTextFile, writeTextFile } from "@tauri-apps/plugin-fs"
import { Draft } from "immer"
import { v4 as uuid } from "uuid"
import { temporal } from "zundo"
import { create, StateCreator } from "zustand"
import { immer } from "zustand/middleware/immer"

interface ProjectState {
  // Current project
  project: Project | null
  currentPath: string | null
  isDirty: boolean

  // Actions Globales
  setProject: (project: Project | null, path?: string) => void

  // Le "Generic Updater" : La clé pour éviter la duplication
  // On passe une fonction qui reçoit le projet et le modifie directement (via Immer)
  dispatch: (next: (project: Draft<Project>) => void) => void

  // Actions de fichiers
  save: () => Promise<void>
  saveAs: () => Promise<void>
  open: () => Promise<void>
  autoLoadLast: () => Promise<void>
}

const storeLogic: StateCreator<ProjectState, [["zustand/immer", never]], []> = (
  set,
  get,
) => ({
  project: null,
  currentPath: null,
  isDirty: false,

  setProject: (project, path) => {
    set((state: Draft<ProjectState>) => {
      state.project = project
      state.currentPath = path ?? null
      state.isDirty = false
    })
  },

  dispatch: (recipe) => {
    set((state: Draft<ProjectState>) => {
      if (state.project) {
        recipe(state.project)
        state.project.updatedAt = new Date().toISOString()
        state.isDirty = true
      }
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

export const useProjectStore = create<ProjectState>()(
  temporal(immer(storeLogic), {
    limit: 100,
    handleSet: (handle) =>
      throttle<typeof handle>((state) => handle(state), {
        wait: 1000,
        trailing: true,
      }),
  }),
)

// Helper pour accéder au Undo/Redo facilement
export const useProjectHistory = () => useProjectStore.temporal.getState()

export function useFixtureStore() {
  const dispatch = useProjectStore((s) => s.dispatch)

  return {
    add: (data: Omit<DMXFixture, "id">) =>
      dispatch((p) => {
        p.fixtures.push({ id: uuid(), ...data })
      }),
    remove: (id: string) =>
      dispatch((p) => {
        p.fixtures = p.fixtures.filter((f) => f.id !== id)
      }),
    update: (id: string, updates: Partial<DMXFixture>) =>
      dispatch((p) => {
        const i = p.fixtures.findIndex((f) => f.id === id)
        if (i !== -1) Object.assign(p.fixtures[i], updates)
      }),
  }
}

export function useSceneStore() {
  const dispatch = useProjectStore((s) => s.dispatch)

  return {
    add: (name: string) => {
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
      dispatch((p) => {
        p.scenes.push(newScene)
      })
      return newScene.id
    },
    remove: (id: string) =>
      dispatch((p) => {
        p.scenes = p.scenes.filter((s) => s.id !== id)
      }),
    update: (id: string, updates: Partial<Scene>) =>
      dispatch((p) => {
        const i = p.scenes.findIndex((s) => s.id === id)
        if (i !== -1) Object.assign(p.scenes[i], updates)
      }),
  }
}

export function useSceneNodeStore(sceneId: string) {
  const dispatch = useProjectStore((s) => s.dispatch)

  return {
    add: (node: Omit<SceneNode, "id">) => {
      const id = uuid()
      dispatch((p) => {
        const scene = p.scenes.find((s) => s.id === sceneId)
        if (scene) {
          scene.nodes.push({ ...node, id })
        }
      })
      return id
    },
    update: (nodeId: string, updates: Partial<SceneNode>) =>
      dispatch((p) => {
        const scene = p.scenes.find((s) => s.id === sceneId)
        if (scene) {
          const node = scene.nodes.find((n) => n.id === nodeId)
          if (node) Object.assign(node, updates)
        }
      }),
    remove: (nodeId: string) =>
      dispatch((p) => {
        const scene = p.scenes.find((s) => s.id === sceneId)
        if (scene) {
          scene.nodes = scene.nodes.filter((n) => n.id !== nodeId)
          scene.edges = scene.edges.filter(
            (e) => e.source !== nodeId && e.target !== nodeId,
          )
        }
      }),
    addEdge: (edge: Omit<SceneEdge, "id">) => {
      const id = uuid()
      dispatch((p) => {
        const scene = p.scenes.find((s) => s.id === sceneId)
        if (scene) {
          scene.edges.push({ ...edge, id })
        }
      })
      return id
    },
    removeEdge: (edgeId: string) =>
      dispatch((p) => {
        const scene = p.scenes.find((s) => s.id === sceneId)
        if (scene) {
          scene.edges = scene.edges.filter((e) => e.id !== edgeId)
        }
      }),
  }
}

export function useMediaAssetStore(type?: MediaAssetType) {
  const dispatch = useProjectStore((s) => s.dispatch)
  const allAssets = useProjectStore((s) => s.project?.mediaAssets ?? [])

  const assets = type ? allAssets.filter((a) => a.type === type) : allAssets

  return {
    add: (asset: Omit<MediaAsset, "id">) =>
      dispatch((p) => {
        const isDuplicate = p.mediaAssets.some((a) => a.url === asset.url)
        if (isDuplicate) return
        p.mediaAssets.push({ ...asset, id: uuid() })
      }),
    remove: (id: string) =>
      dispatch((p) => {
        p.mediaAssets = p.mediaAssets.filter((a) => a.id !== id)
      }),
    assets,
  }
}

export function usePresetStore() {
  const dispatch = useProjectStore((s) => s.dispatch)

  return {
    add(preset: Omit<DMXUniversePreset, "id">) {
      dispatch((p) => {
        p.presets.push({ ...preset, id: uuid() })
      })
    },
    remove(id: string) {
      dispatch((p) => {
        p.presets = p.presets.filter((p) => p.id !== id)
      })
    },
    update(id: string, updates: Partial<DMXUniversePreset>) {
      dispatch((p) => {
        const i = p.presets.findIndex((p) => p.id === id)
        if (i !== -1) Object.assign(p.presets[i], updates)
      })
    },
  }
}
