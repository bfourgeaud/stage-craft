import type { Light } from "@/lib/light-color"
import { describe, expect, it } from "vitest"
import { addLight, develop, footprintOf, type DrawnLamp } from "./stage-render"

// A stage of 100 x 56 cells, one pixel and 1 % of the width each.
const GRID = { columns: 100, rows: 56, cell: 1, unit: 1 }

/** A lamp at the top, its pool 25 cells below. */
const lampAt = (x: number, data: Partial<DrawnLamp> = {}) => ({
  position: { x, y: 5 },
  radius: 2,
  beam: {
    direction: { x: 0, y: 1 },
    pool: { distance: 25, length: 10, width: 10 },
    reach: 25,
    spread: 10,
  },
  frost: 0,
  gobo: null,
  prism: false,
  ...data,
})

/** The screen colour at a point of the stage. */
const render = (...lamps: [ReturnType<typeof lampAt>, Light][]) => {
  const field = new Float32Array(GRID.columns * GRID.rows * 3)
  for (const [lamp, light] of lamps) {
    addLight(field, GRID.columns, footprintOf(lamp, GRID), light)
  }
  const pixels = new Uint8ClampedArray(GRID.columns * GRID.rows * 4)
  develop(field, pixels)
  return (x: number, y: number) =>
    Array.from(pixels.slice((y * 100 + x) * 4, (y * 100 + x) * 4 + 3))
}

const RED: Light = [1, 0, 0]
const GREEN: Light = [0, 1, 0]

describe("light on the stage", () => {
  it("mixes the colours where the pools overlap, and only there", () => {
    const colorAt = render([lampAt(40), RED], [lampAt(52), GREEN])
    const [red, green, blue] = colorAt(46, 30)
    expect(red).toBeGreaterThan(120)
    expect(Math.abs(red - green)).toBeLessThan(12)
    expect(blue).toBe(0)
    expect(colorAt(32, 30)[0]).toBeGreaterThan(120)
    expect(colorAt(32, 30)[1]).toBe(0)
    expect(colorAt(60, 30)[0]).toBe(0)
  })

  it("keeps the colour when the same light adds up", () => {
    const one = render([lampAt(50), RED])(50, 30)
    const many = render(
      ...Array.from({ length: 8 }, (): [ReturnType<typeof lampAt>, Light] => [
        lampAt(50),
        RED,
      ]),
    )(50, 30)
    expect(many[0]).toBeGreaterThan(one[0])
    expect(many.slice(1)).toEqual([0, 0])
  })

  it("leaves the rest of the stage dark", () => {
    const colorAt = render([lampAt(50), RED])
    expect(colorAt(5, 30)).toEqual([0, 0, 0])
    expect(colorAt(50, 52)).toEqual([0, 0, 0])
  })

  it("draws a lamp that points out of the stage", () => {
    const lamp = lampAt(50)
    const outside = {
      ...lamp,
      beam: { ...lamp.beam, direction: { x: 0, y: -1 } },
    }
    const { rows, levels } = footprintOf(outside, GRID)
    expect(rows).toBeGreaterThan(0)
    expect(levels.every(Number.isFinite)).toBe(true)
  })

  it("cuts a pattern in the pool with a gobo", () => {
    const darkest = (gobo: number | null) => {
      const colorAt = render([lampAt(50, { gobo }), RED])
      const ring = Array.from({ length: 24 }, (_, i) => {
        const angle = (i / 24) * 2 * Math.PI
        return colorAt(
          Math.round(50 + 6 * Math.cos(angle)),
          Math.round(32 + 6 * Math.sin(angle)),
        )[0]
      })
      return Math.min(...ring)
    }
    expect(darkest(null)).toBeGreaterThan(120)
    expect(darkest(0)).toBeLessThan(70)
  })
})
