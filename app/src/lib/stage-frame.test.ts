import type { DMXFixture, StageArea } from "@/lib/types"
import { describe, expect, it } from "vitest"
import { contentFrame, fitFrame, wholeFrame } from "./stage-frame"

const STAGE: StageArea = { width: 10, depth: 6, wings: 1, house: 3 }
const AREA = { x: -6, y: -7, width: 12, height: 10 }

/** A fixture that lights its own place, or another one. */
const at = (x: number, y: number, aim = { x, y }) =>
  ({ id: `${x} ${y}`, stagePosition: { x, y }, aim }) as DMXFixture

describe("wholeFrame", () => {
  it("shows the stage, the wings and the house", () => {
    expect(wholeFrame(STAGE, [])).toEqual(AREA)
    expect(wholeFrame(STAGE, [at(0, 2), at(-5, -6)])).toEqual(AREA)
  })

  it("grows to keep what is further in the view", () => {
    const frame = wholeFrame(STAGE, [at(0, 8, { x: 0, y: -3 })])
    expect(frame.y).toBe(-7)
    expect(frame.y + frame.height).toBe(8.5)
    expect(wholeFrame(STAGE, [], [{ x: -9, y: -2 }]).x).toBe(-9.5)
  })
})

describe("contentFrame", () => {
  it("shows everything without fixtures", () => {
    expect(contentFrame(STAGE, [])).toEqual(AREA)
  })

  it("holds the fixtures and the places they light", () => {
    const frame = contentFrame(STAGE, [at(-1, 3, { x: 2, y: -2 })])
    expect(frame.x).toBeCloseTo(-2.2)
    expect(frame.y).toBeCloseTo(-3.2)
    expect(frame.width).toBeCloseTo(5.4)
    expect(frame.height).toBeCloseTo(7.4)
  })
})

describe("fitFrame", () => {
  it("takes the shape of the view without cropping", () => {
    expect(fitFrame(AREA, 2)).toEqual({ x: -10, y: -7, width: 20, height: 10 })
    expect(fitFrame(AREA, 1)).toEqual({ x: -6, y: -8, width: 12, height: 12 })
  })

  it("does not close in too much on one fixture", () => {
    const frame = fitFrame(contentFrame(STAGE, [at(0, -3)]), 16 / 9)
    expect(frame.height).toBeCloseTo(4)
    expect(frame.y + frame.height / 2).toBeCloseTo(-3)
  })
})
