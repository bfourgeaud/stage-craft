import type { LampState } from "@/lib/fixture-state"
import type { DMXFixture } from "@/lib/types"
import { describe, expect, it } from "vitest"
import {
  advance,
  currentLight,
  isMoving,
  startMotion,
  strobeLevel,
} from "./lamp-motion"
import {
  aimedAt,
  aimOf,
  beamOf,
  facing,
  lampLayout,
  lampRays,
  nextStagePosition,
  outlineOf,
  positionOf,
  targetsOf,
  throwOf,
  turnedTo,
  type Point,
} from "./stage-light"

const fixture = (data: Partial<DMXFixture> = {}): DMXFixture => ({
  id: "fixture",
  name: "Fixture",
  startChannel: 1,
  channelCount: 1,
  layout: { type: "line", spacing: 2 },
  channels: [],
  ...data,
})

const lamp = (data: Partial<LampState> = {}): LampState => ({
  light: [1, 1, 1],
  strobe: null,
  pan: null,
  tilt: null,
  panRpm: 0,
  tiltRpm: 0,
  beamAngle: 20,
  frost: 0,
  gobo: null,
  prism: false,
  cycle: null,
  ...data,
})

const REST = { pan: 0, tilt: 0 }

const rayOf = (f: DMXFixture) => ({ from: positionOf(f), to: aimOf(f) })

/** Where the middle of the beam meets the floor. */
const landing = (f: DMXFixture, state: LampState, head = REST) => {
  const { from, axis } = beamOf(rayOf(f), state, head, f.standing)
  if (axis[2] >= 0) return null
  const length = from.z / -axis[2]
  return { x: from.x + axis[0] * length, y: from.y + axis[1] * length }
}

describe("beamOf", () => {
  it("lights the point a fixture is aimed at", () => {
    const f = fixture({
      stagePosition: { x: -3, y: 2, z: 5 },
      aim: { x: 1, y: -2 },
    })
    const point = landing(f, lamp())
    expect(point?.x).toBeCloseTo(1)
    expect(point?.y).toBeCloseTo(-2)
  })

  it("lands further when it is aimed at a face", () => {
    const f = fixture({
      stagePosition: { x: 0, y: 3, z: 4.5 },
      aim: { x: 0, y: -1, z: 1.5 },
    })
    // 4 m away and 3 m down to the face, then 1.5 m more to the floor.
    expect(landing(f, lamp())?.y).toBeCloseTo(-3)
    expect(throwOf(rayOf(f)).distance).toBeCloseTo(5)
  })

  it("turns with pan and goes further with tilt", () => {
    const head = fixture({ stagePosition: { x: 0, y: -5, z: 4 } })
    const state = lamp({ pan: 0, tilt: 0 })
    expect(landing(head, state)).toEqual({ x: 0, y: -5 })

    const front = landing(head, state, { pan: 0, tilt: 45 })
    expect(front?.y).toBeCloseTo(-1)
    const turned = landing(head, state, { pan: 90, tilt: 45 })
    expect(turned?.x).toBeCloseTo(-4)
    expect(turned?.y).toBeCloseTo(-5)
    // The other side of straight down is the other way.
    const back = landing(head, state, { pan: 180, tilt: -45 })
    expect(back?.x).toBeCloseTo(0)
    expect(back?.y).toBeCloseTo(-1)
  })

  it("looks up from a head that stands, and turns the other way", () => {
    const state = lamp({ pan: 0, tilt: 0 })
    const axis = (standing: boolean, pan: number, tilt: number) =>
      beamOf(rayOf(fixture()), state, { pan, tilt }, standing).axis
    expect(axis(false, 0, 0)[2]).toBeCloseTo(-1)
    expect(axis(true, 0, 0)[2]).toBeCloseTo(1)
    expect(axis(true, 90, 30)[0]).toBeCloseTo(-axis(false, 90, 30)[0])
  })
})

describe("outlineOf", () => {
  const sizes = (lines: Point[][]) => {
    const points = lines.flat()
    const range = (values: number[]) => [
      Math.min(...values),
      Math.max(...values),
    ]
    return {
      x: range(points.map(({ x }) => x)),
      y: range(points.map(({ y }) => y)),
    }
  }

  it("is a circle under the lamp", () => {
    const f = fixture({
      stagePosition: { x: 0, y: 0, z: 4 },
      aim: { x: 0, y: 0 },
    })
    const radius = 4 * Math.tan((20 * Math.PI) / 180)
    const { x, y } = sizes(
      outlineOf(beamOf(rayOf(f), lamp({ beamAngle: 40 }), REST), 0),
    )
    expect(x[1]).toBeCloseTo(radius)
    expect(x[0]).toBeCloseTo(-radius)
    expect(y[1]).toBeCloseTo(radius)
  })

  it("stretches away from the lamp, as computed by hand", () => {
    const f = fixture({
      stagePosition: { x: 0, y: 0, z: 4 },
      aim: { x: 0, y: -3 },
    })
    const { x, y } = sizes(
      outlineOf(beamOf(rayOf(f), lamp({ beamAngle: 40 }), REST), 0),
    )
    // 36.87° ± 20°: from 1.21 m to 6.13 m.
    expect(y[1]).toBeCloseTo(-1.21, 1)
    expect(y[0]).toBeCloseTo(-6.13, 1)
    expect(x[1]).toBeCloseTo(1.89, 1)
  })

  it("stays open when a part of the beam never lands", () => {
    const f = fixture({
      stagePosition: { x: 0, y: 0, z: 2 },
      aim: { x: 0, y: -9 },
    })
    const beam = beamOf(rayOf(f), lamp({ beamAngle: 40 }), REST)
    const lines = outlineOf(beam, 0)
    expect(lines).toHaveLength(1)
    expect(lines[0].length).toBeLessThan(72)
    expect(lines[0].every(({ x, y }) => Number.isFinite(x + y))).toBe(true)
    const up = { ...beam, axis: [0, 0, 1] as [number, number, number] }
    expect(outlineOf(up, 0)).toEqual([])
  })
})

describe("nextStagePosition", () => {
  it("finds a free place on the stage, whatever its size", () => {
    const stage = { width: 6, depth: 4, wings: 1, house: 2 }
    const fixtures: DMXFixture[] = []
    for (let i = 0; i < 8; i++) {
      const stagePosition = nextStagePosition(fixtures, stage)
      expect(Math.abs(stagePosition.x)).toBeLessThanOrEqual(3)
      expect(stagePosition.y).toBeLessThanOrEqual(0)
      expect(stagePosition.y).toBeGreaterThanOrEqual(-4)
      fixtures.push(fixture({ stagePosition }))
    }
    const places = fixtures.map((f) => JSON.stringify(f.stagePosition))
    expect(new Set(places).size).toBe(8)
  })
})

describe("lampLayout", () => {
  const bar = (data: Partial<DMXFixture> = {}) =>
    fixture({
      channels: [
        { id: "g", label: "g", type: "group", instances: 4, channels: [] },
      ],
      ...data,
    })

  it("lies across the light, first lamp on the left", () => {
    for (const y of [-6, 1]) {
      const { lamps } = lampLayout(bar({ stagePosition: { x: 0, y } }))
      expect(lamps[0].x).toBeLessThan(lamps[3].x)
      expect(lamps[0].y).toBeCloseTo(lamps[3].y)
    }
    const side = lampLayout(bar({ stagePosition: { x: -4, y: -3 } }))
    expect(side.lamps[0].x).toBeCloseTo(side.lamps[3].x)
    expect(side.halfHeight).toBeGreaterThan(side.halfWidth)
  })

  it("makes the lamps of a long bar smaller", () => {
    const long = bar()
    if (long.channels[0].type === "group") long.channels[0].instances = 24
    expect(lampLayout(long).size).toBeLessThan(0.3)
  })

  it("faces the audience without a direction", () => {
    expect(facing(rayOf(fixture()))).toEqual({ x: 0, y: 1 })
  })
})

describe("lamps aimed separately", () => {
  const bar = (data: Partial<DMXFixture> = {}, separateLamps = true) =>
    fixture({
      channels: [
        { id: "g", label: "g", type: "group", instances: 4, channels: [] },
      ],
      stagePosition: { x: 0, y: -5 },
      aim: { x: 0, y: -1 },
      physical: { separateLamps },
      ...data,
    })
  const rays = (f: DMXFixture) => lampRays(f, lampLayout(f), 0.3)
  const lampAims = [{ x: -4, y: -3 }, null, null, { x: 4, y: -3, z: 1.5 }]

  it("gives each lamp its own target", () => {
    const [first, second, , last] = rays(bar({ lampAims }))
    expect(first.to).toEqual({ x: -4, y: -3, z: 0 })
    expect(last.to).toEqual({ x: 4, y: -3, z: 1.5 })
    // Not aimed yet: straight ahead, like the fixture.
    expect(second.to.x - second.from.x).toBeCloseTo(0)
    expect(second.to.y).toBeCloseTo(-1)
    expect(facing(first).x).toBeLessThan(-0.5)
    expect(facing(last).x).toBeGreaterThan(0.5)
  })

  it("keeps the light of a solid block parallel", () => {
    for (const { from, to } of rays(bar({ lampAims, rotation: 90 }, false))) {
      expect(to.x - from.x).toBeCloseTo(0)
      expect(to.y - from.y).toBeCloseTo(4)
      expect(from.y).toBeCloseTo(-5)
    }
  })

  it("turns the bar without moving the targets", () => {
    const turned = bar({ lampAims, rotation: 90 })
    const { lamps, rotation } = lampLayout(turned)
    expect(rotation).toBeCloseTo(90)
    expect(lamps[0].x).toBeCloseTo(lamps[3].x)
    expect(lamps[0].y).toBeLessThan(lamps[3].y)
    expect(rays(turned)[0].to).toEqual({ x: -4, y: -3, z: 0 })
  })

  it("follows the end of the bar that is held", () => {
    const center = { x: 0, y: -3 }
    expect(turnedTo(center, { x: 2, y: -3 }, false)).toBe(0)
    expect(turnedTo(center, { x: -2, y: -3 }, true)).toBe(0)
    expect(turnedTo(center, { x: 0, y: -1 }, false)).toBe(90)
    expect(turnedTo(center, { x: 0, y: -5 }, false)).toBe(270)
    // Nearly straight is straight.
    expect(turnedTo(center, { x: 2, y: -2.9 }, false)).toBe(0)
  })

  it("aims every lamp at the same height", () => {
    const f = bar({ lampAims })
    const raised = { ...f, ...aimedAt(f, 1.5) }
    expect(targetsOf(raised).map(({ z }) => z)).toEqual([1.5, 1.5, 1.5, 1.5])
    expect(targetsOf(raised)[0]).toMatchObject({ x: -4, y: -3 })
  })

  it("lists every target, to keep them in the view", () => {
    expect(targetsOf(bar({ lampAims }))).toContainEqual({
      x: 4,
      y: -3,
      z: 1.5,
    })
    expect(targetsOf(bar({ lampAims }, false))).toEqual([{ x: 0, y: -1, z: 0 }])
  })
})

describe("motion of a lamp", () => {
  it("takes a head some time to turn", () => {
    const state = lamp({ pan: 0, tilt: 0 })
    const motion = startMotion(state)
    const target = { ...state, pan: 240 }
    advance(motion, target, 0.5)
    expect(motion.pan).toBe(120)
    expect(isMoving(motion, target)).toBe(true)
    advance(motion, target, 1)
    expect(motion.pan).toBe(240)
    expect(isMoving(motion, target)).toBe(false)
  })

  it("flashes at the rate of the strobe", () => {
    const state = lamp({ strobe: { shape: "strobe", hz: 2 } })
    const motion = startMotion(state)
    expect(currentLight(state, motion)).toEqual([1, 1, 1])
    advance(motion, state, 0.25)
    expect(currentLight(state, motion)).toEqual([0, 0, 0])
    advance(motion, state, 0.25)
    expect(currentLight(state, motion)).toEqual([1, 1, 1])
    // Without flashes for people who asked for less motion.
    expect(currentLight(state, motion, true)).toEqual([0.5, 0.5, 0.5])
  })

  it("keeps every strobe shape between dark and full", () => {
    for (const shape of [
      "strobe",
      "pulse",
      "ramp-up",
      "ramp-down",
      "ramp",
      "random",
    ] as const) {
      for (let turns = 0; turns < 5; turns += 0.1) {
        const level = strobeLevel(shape, turns)
        expect(level).toBeGreaterThanOrEqual(0)
        expect(level).toBeLessThanOrEqual(1)
      }
    }
  })
})
