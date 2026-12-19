import type { Light } from "@/lib/light-color"
import { describe, expect, it } from "vitest"
import type { Beam } from "./stage-light"
import {
  addLight,
  develop,
  footprintOf,
  type DrawnLamp,
  type LightPlane,
} from "./stage-render"

// A stage of 10 x 5.6 m, in cells of 10 cm.
const GRID = { columns: 100, rows: 56, cell: 0.1, x: 0, y: 0 }

/** Unit vector to a point `across` further down the plan, `down` lower. */
const towards = (across: number, down: number): Beam["axis"] => {
  const length = Math.hypot(across, down)
  return [0, across / length, -down / length]
}

/** A lamp 4 m over the cell (x, 5), aimed 2.5 m further: at (x, 30). */
const lampAt = (
  x: number,
  data: Partial<Omit<DrawnLamp, "light">> = {},
  beam: Partial<Beam> = {},
) => ({
  radius: 2,
  beam: {
    from: { x: x / 10, y: 0.5, z: 4 },
    axis: towards(2.5, 4),
    direction: { x: 0, y: 1 },
    half: 12,
    ...beam,
  },
  sharp: true,
  frost: 0,
  gobo: null,
  prism: false,
  ...data,
})

/** Where the light is the strongest along the middle of the beam, in cells. */
const peakOf = (lamp: ReturnType<typeof lampAt>, plane: LightPlane) => {
  const { left, top, columns, rows, levels } = footprintOf(lamp, GRID, plane)
  const column = Math.round(lamp.beam.from.x * 10) - left
  const line = Array.from(
    { length: rows },
    (_, i) => levels[i * columns + column],
  )
  return {
    row: top + line.indexOf(Math.max(...line)),
    level: Math.max(...line),
  }
}

/** The screen colour at a point of the stage. */
const render = (...lamps: [ReturnType<typeof lampAt>, Light][]) => {
  const field = new Float32Array(GRID.columns * GRID.rows * 3)
  for (const [lamp, light] of lamps) {
    addLight(field, GRID.columns, footprintOf(lamp, GRID, "floor"), light)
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

  it("is the strongest on the side of the lamp", () => {
    // 40° from 4 m, aimed 3 m further: about 2 m, not the 3.7 m of the centre
    // of the ellipse.
    const wide = { axis: towards(3, 4), half: 20 }
    const { row } = peakOf(lampAt(50, { sharp: false }, wide), "floor")
    expect(row).toBeGreaterThan(5 + 15)
    expect(row).toBeLessThan(5 + 25)
  })

  it("is half as strong at the edge of the beam", () => {
    const straight = { axis: towards(0, 4), half: 20 }
    const { left, top, columns, levels } = footprintOf(
      lampAt(50, { sharp: false }, straight),
      { ...GRID, x: -0.05, y: -0.05 },
      "floor",
    )
    const at = (x: number, y: number) =>
      levels[(y - top) * columns + (x - left)]
    const edge = Math.round(40 * Math.tan((20 * Math.PI) / 180))
    // Half, and a little less from the distance and the angle: cos³.
    expect(at(50 + edge, 5) / at(50, 5)).toBeCloseTo(0.5 * 0.83, 1)
  })

  it("reaches faces before the floor", () => {
    expect(peakOf(lampAt(50), "faces").row).toBeLessThan(
      peakOf(lampAt(50), "floor").row,
    )
  })

  it("lights faces from the floor, not the floor itself", () => {
    const up = lampAt(
      50,
      {},
      {
        from: { x: 5, y: 0.5, z: 0 },
        axis: towards(2.5, -1.5),
      },
    )
    const pool = (plane: LightPlane) => peakOf(up, plane).level
    expect(pool("faces")).toBeGreaterThan(0.3)
    expect(pool("floor")).toBeLessThan(0.25)
  })

  it("never gives a wrong number, wherever the lamp points", () => {
    for (const plane of ["floor", "faces"] as const) {
      for (const z of [0, 1.5, 4]) {
        for (const axis of [
          [0, 0, 1],
          [0, 0, -1],
          [0, 1, 0],
          [0, -1, 0],
        ] as Beam["axis"][]) {
          const lamp = lampAt(50, {}, { from: { x: 5, y: 0.5, z }, axis })
          const { levels } = footprintOf(lamp, GRID, plane)
          expect(levels.every((l) => Number.isFinite(l) && l >= 0)).toBe(true)
        }
      }
    }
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
