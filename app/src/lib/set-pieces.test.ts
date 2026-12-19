import type { SetPiece } from "@/lib/types"
import { describe, expect, it } from "vitest"
import { aimHeightAt, isOver, newSetPiece, topAt } from "./set-pieces"

const piece = (data: Partial<SetPiece> = {}): SetPiece => ({
  id: "table",
  name: "Table",
  kind: "table",
  shape: "rectangle",
  x: 1,
  y: -2,
  width: 2,
  depth: 1,
  height: 0.75,
  rotation: 0,
  locked: false,
  ...data,
})

describe("set pieces", () => {
  it("are turned with their rotation", () => {
    const end = { x: 1.9, y: -2 }
    expect(isOver(piece(), end)).toBe(true)
    expect(isOver(piece({ rotation: 90 }), end)).toBe(false)
    expect(isOver(piece({ rotation: 90 }), { x: 1, y: -1.1 })).toBe(true)
  })

  it("have no corners when round", () => {
    const corner = { x: 1.9, y: -1.6 }
    expect(isOver(piece(), corner)).toBe(true)
    expect(isOver(piece({ shape: "round" }), corner)).toBe(false)
  })

  it("give the highest top", () => {
    const platform = piece({ id: "p", width: 4, depth: 4, height: 0.4 })
    expect(topAt([platform, piece()], { x: 1, y: -2 })).toBe(0.75)
    expect(topAt([platform, piece()], { x: 1, y: -0.5 })).toBe(0.4)
    expect(topAt([platform, piece()], { x: -4, y: -2 })).toBeNull()
  })

  it("get their own name", () => {
    const first = newSetPiece("chair", { x: 0, y: -3 }, [])
    const second = newSetPiece("chair", { x: 0, y: -3 }, [first])
    expect([first.name, second.name]).toEqual(["Chair", "Chair 2"])
  })
})

describe("the height of a target that is dragged", () => {
  const on = { x: 1, y: -2 }
  const off = { x: -4, y: -2 }
  const pieces = [piece()]

  it("takes the top of the piece, then goes back to the floor", () => {
    expect(aimHeightAt(pieces, off, on)).toBe(0.75)
    expect(aimHeightAt(pieces, { ...on, z: 0.75 }, off)).toBe(0)
  })

  it("keeps the one that was chosen", () => {
    expect(aimHeightAt(pieces, { ...off, z: 1.5 }, { x: -3, y: -1 })).toBe(1.5)
  })
})
