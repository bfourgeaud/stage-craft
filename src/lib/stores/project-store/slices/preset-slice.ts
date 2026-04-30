// src/lib/stores/project/slices/media-slice.ts
import { DMXUniversePreset } from "@/lib/types"
import { v4 as uuid } from "uuid"
import { ProjectStateCreator } from "../types"
import { applyProjectChange } from "../utils"

export interface PresetSlice {
  addPreset: (preset: Omit<DMXUniversePreset, "id">) => void
  removePreset: (id: string) => void
  updatePreset: (id: string, updates: Partial<DMXUniversePreset>) => void
  listPresets: () => DMXUniversePreset[]
}

export const createPresetSlice: ProjectStateCreator<PresetSlice> = (
  set,
  get,
) => ({
  addPreset(preset: Omit<DMXUniversePreset, "id">) {
    applyProjectChange(set, (p) => {
      p.presets.push({ ...preset, id: uuid() })
    })
  },
  removePreset(id: string) {
    applyProjectChange(set, (p) => {
      p.presets = p.presets.filter((p) => p.id !== id)
    })
  },
  updatePreset(id: string, updates: Partial<DMXUniversePreset>) {
    applyProjectChange(set, (p) => {
      const i = p.presets.findIndex((ps) => ps.id === id)
      if (i !== -1) Object.assign(p.presets[i], updates)
    })
  },
  listPresets: () => get().project?.presets ?? [],
})
