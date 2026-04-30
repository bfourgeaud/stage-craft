// src/lib/stores/project/slices/media-slice.ts
import { DMXFixture } from "@/lib/types"
import { v4 as uuid } from "uuid"
import { ProjectStateCreator } from "../types"
import { applyProjectChange } from "../utils"

export interface FixtureSlice {
  addFixture: (data: Omit<DMXFixture, "id">) => void
  removeFixture: (id: string) => void
  updateFixture: (id: string, updates: Partial<DMXFixture>) => void
}

export const createFixtureSlice: ProjectStateCreator<FixtureSlice> = (set) => ({
  addFixture: (data: Omit<DMXFixture, "id">) =>
    applyProjectChange(set, (p) => p.fixtures.push({ id: uuid(), ...data })),
  removeFixture: (id: string) =>
    applyProjectChange(set, (p) => {
      p.fixtures = p.fixtures.filter((f) => f.id !== id)
    }),
  updateFixture: (id: string, updates: Partial<DMXFixture>) =>
    applyProjectChange(set, (p) => {
      const i = p.fixtures.findIndex((f) => f.id === id)
      if (i !== -1) Object.assign(p.fixtures[i], updates)
    }),
})
