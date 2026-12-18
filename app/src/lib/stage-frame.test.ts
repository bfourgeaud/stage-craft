import type { DMXFixture } from "@/lib/types"
import { describe, expect, it } from "vitest"
import { contentFrame, FULL_STAGE } from "./stage-frame"

/** A fixture that lights its own place, or another one. */
const at = (x: number, y: number, aim = { x, y }) =>
  ({ id: `${x}-${y}`, stagePosition: { x, y }, aim }) as DMXFixture

describe("contentFrame", () => {
  it("shows the whole stage without fixtures", () => {
    expect(contentFrame([])).toEqual(FULL_STAGE)
  })

  it("closes in on fixtures grouped in the centre", () => {
    const frame = contentFrame([at(40, 45), at(60, 55)])
    // 20 % wide + 12 % on each side.
    expect(frame.size).toBe(44)
    expect(frame.x).toBe(28)
    expect(frame.y).toBe(28)
  })

  it("never closes in more than 40 % of the stage", () => {
    expect(contentFrame([at(50, 50)])).toEqual({ x: 30, y: 30, size: 40 })
  })

  it("stays on the stage for fixtures near an edge", () => {
    const frame = contentFrame([at(5, 90), at(15, 95)])
    expect(frame.x).toBe(0)
    expect(frame.y + frame.size).toBe(100)
  })

  it("keeps the place a fixture lights in the view", () => {
    const frame = contentFrame([at(50, 10, { x: 50, y: 60 })])
    expect(frame.y).toBe(0)
    expect(frame.size).toBe(74)
  })

  it("shows the whole stage when the fixtures are spread over it", () => {
    expect(contentFrame([at(5, 10), at(95, 90)])).toEqual(FULL_STAGE)
  })

  it("puts a fixture without position in the centre", () => {
    expect(contentFrame([{ id: "a" } as DMXFixture])).toEqual({
      x: 30,
      y: 30,
      size: 40,
    })
  })
})
