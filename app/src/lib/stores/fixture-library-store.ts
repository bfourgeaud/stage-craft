// stores/fixture-library-store.ts
import { FixtureDefinition } from "@/lib/types"
import { v4 as uuid } from "uuid"
import { create } from "zustand"
import { FIXTURE_TEMPLATES } from "../constants"

import { appConfigDir, join } from "@tauri-apps/api/path"
import {
  exists,
  mkdir,
  readTextFile,
  writeTextFile,
} from "@tauri-apps/plugin-fs"

// 1. On prépare les templates d'usine avec le tag isBuiltIn
const BUILT_IN_LIBRARY: Record<string, FixtureDefinition> = Object.entries(
  FIXTURE_TEMPLATES,
).reduce(
  (acc, [key, def]) => {
    acc[key] = {
      ...def,
      isBuiltIn: true,
      manufacturer: "Generic",
    }
    return acc
  },
  {} as Record<string, FixtureDefinition>,
)

interface FixtureLibraryState {
  lib: Record<string, FixtureDefinition>
  isLoading: boolean
  initLibrary: () => Promise<void>
  addDefinition: (def: FixtureDefinition) => Promise<void>
  removeDefinition: (id: string) => Promise<void>
}

export const useFixtureLibraryStore = create<FixtureLibraryState>(
  (set, get) => {
    const initLibrary = async () => {
      try {
        const configDir = await appConfigDir()
        const filePath = await join(configDir, "fixture-presets.json")

        // 1. S'assurer que le dossier existe
        if (!(await exists(configDir))) {
          await mkdir(configDir, { recursive: true })
        }

        // 2. Vérifier si le fichier existe
        const fileExists = await exists(filePath)

        if (fileExists) {
          // Charger le contenu existant
          const content = await readTextFile(filePath)
          try {
            const parsed = JSON.parse(content)
            set({ lib: parsed, isLoading: false })
          } catch (jsonErr) {
            console.error(
              "Fichier config corrompu, initialisation à vide",
              jsonErr,
            )
            set({ lib: { ...BUILT_IN_LIBRARY }, isLoading: false })
          }
        } else {
          // 3. Créer le fichier par défaut s'il n'existe pas
          const initialData = { ...BUILT_IN_LIBRARY }
          await writeTextFile(filePath, JSON.stringify(initialData, null, 2))
          set({ lib: initialData, isLoading: false })
        }
      } catch (e) {
        console.error("Échec de l'initialisation de la librairie", e)
        set({ isLoading: false })
      }
    }

    initLibrary()

    return {
      lib: {},
      isLoading: true,

      initLibrary,

      addDefinition: async (def) => {
        const newState = {
          ...get().lib,
          [uuid()]: { ...def, isBuiltIn: false },
        }

        set({ lib: newState })
        await saveToFile(newState)
      },

      removeDefinition: async (id) => {
        const newState = { ...get().lib }
        delete newState[id]
        set({ lib: newState })
        await saveToFile(newState)
      },
    }
  },
)

// --- Helpers de gestion de fichiers ---

async function getFilePath() {
  const appConfig = await appConfigDir()
  return await join(appConfig, "fixture-presets.json")
}

async function saveToFile(data: Record<string, FixtureDefinition>) {
  const path = await getFilePath()
  const appConfig = await appConfigDir()

  // S'assurer que le dossier parent existe
  if (!(await exists(appConfig))) {
    await mkdir(appConfig, { recursive: true })
  }

  await writeTextFile(path, JSON.stringify(data, null, 2))
}
