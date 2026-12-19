import type { SetPiece, StageArea } from "@/lib/types"
import { v4 as uuid } from "uuid"
import { ProjectStateCreator } from "../types"
import { applyProjectChange } from "../utils"

export interface StageSlice {
  updateStage: (updates: Partial<StageArea>) => void
  /** Returns the id of the new piece. */
  addSetPiece: (data: Omit<SetPiece, "id">) => string
  updateSetPiece: (id: string, updates: Partial<SetPiece>) => void
  removeSetPiece: (id: string) => void
}

export const createStageSlice: ProjectStateCreator<StageSlice> = (set) => ({
  updateStage: (updates) =>
    applyProjectChange(set, (p) => void Object.assign(p.stage, updates)),
  addSetPiece: (data) => {
    const id = uuid()
    applyProjectChange(set, (p) => p.setPieces.push({ id, ...data }))
    return id
  },
  updateSetPiece: (id, updates) =>
    applyProjectChange(set, (p) => {
      const piece = p.setPieces.find((piece) => piece.id === id)
      if (piece) Object.assign(piece, updates)
    }),
  removeSetPiece: (id) =>
    applyProjectChange(set, (p) => {
      p.setPieces = p.setPieces.filter((piece) => piece.id !== id)
    }),
})
