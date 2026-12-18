// stores/fixture-library-store.ts
import type { FixtureDefinition } from "@/lib/types"
import { v4 as uuid } from "uuid"
import { create } from "zustand"
import { FIXTURE_TEMPLATES } from "../constants"
import { upgradeFixture } from "../fixture-upgrade"
import { fixtureDefinitionSchema } from "../project-schema"
import { errorMessage, notify } from "./notification-store"

import { appConfigDir, join } from "@tauri-apps/api/path"
import {
  exists,
  mkdir,
  readTextFile,
  writeTextFile,
} from "@tauri-apps/plugin-fs"

type Definitions = Record<string, FixtureDefinition>

const LIBRARY_FILE = "fixture-presets.json"
/** A library that cannot be read is kept there, rather than overwritten. */
const DAMAGED_FILE = "fixture-presets.damaged.json"

const BUILT_IN_LIBRARY: Definitions = Object.fromEntries(
  Object.entries(FIXTURE_TEMPLATES).map(([key, definition]) => [
    key,
    { ...definition, isBuiltIn: true, manufacturer: "Generic" },
  ]),
)

interface FixtureLibraryState {
  /** The built-in definitions, then those saved by the user. */
  lib: Definitions
  initLibrary: () => Promise<void>
  addDefinition: (def: FixtureDefinition) => Promise<void>
  removeDefinition: (id: string) => Promise<void>
}

/** The definitions of the user in the content of the library file. */
export function readDefinitions(text: string): {
  definitions: Definitions
  /** Entries this version cannot use, saved back as they are. */
  unreadable: Record<string, unknown>
} {
  const content: unknown = JSON.parse(text)
  if (typeof content !== "object" || content === null) {
    throw new Error("The fixture library is not a list of fixtures.")
  }
  const definitions: Definitions = {}
  const unreadable: Record<string, unknown> = {}
  for (const [id, saved] of Object.entries(content)) {
    const result = fixtureDefinitionSchema.safeParse(upgradeFixture(saved))
    if (!result.success) unreadable[id] = saved
    // Older versions also saved the built-in ones, which now follow the app.
    else if (!result.data.isBuiltIn) definitions[id] = result.data
  }
  return { definitions, unreadable }
}

export const useFixtureLibraryStore = create<FixtureLibraryState>(
  (set, get) => {
    let unreadable: Record<string, unknown> = {}

    const save = async () => {
      const own = Object.entries(get().lib).filter(([, def]) => !def.isBuiltIn)
      try {
        const folder = await appConfigDir()
        if (!(await exists(folder))) await mkdir(folder, { recursive: true })
        await writeTextFile(
          await join(folder, LIBRARY_FILE),
          JSON.stringify(
            { ...unreadable, ...Object.fromEntries(own) },
            null,
            2,
          ),
        )
      } catch (error) {
        notify({
          severity: "error",
          source: "project",
          title: "Your fixture models could not be saved",
          detail: errorMessage(error),
        })
      }
    }

    const initLibrary = async () => {
      try {
        const folder = await appConfigDir()
        const path = await join(folder, LIBRARY_FILE)
        if (!(await exists(path))) return
        const text = await readTextFile(path)
        try {
          const saved = readDefinitions(text)
          unreadable = saved.unreadable
          set({ lib: { ...BUILT_IN_LIBRARY, ...saved.definitions } })
        } catch (error) {
          console.error("Fixture library damaged, starting a new one:", error)
          await writeTextFile(await join(folder, DAMAGED_FILE), text)
        }
      } catch (error) {
        console.error("Could not read the fixture library:", error)
      }
    }

    void initLibrary()

    return {
      lib: BUILT_IN_LIBRARY,
      initLibrary,

      addDefinition: async (def) => {
        set({ lib: { ...get().lib, [uuid()]: { ...def, isBuiltIn: false } } })
        await save()
      },

      removeDefinition: async (id) => {
        const { [id]: removed, ...lib } = get().lib
        if (!removed || removed.isBuiltIn) return
        set({ lib })
        await save()
      },
    }
  },
)
