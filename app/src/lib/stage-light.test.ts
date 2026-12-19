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
  aimOf,
  beamOf,
  facing,
  lampLayout,
  lampRays,
  positionOf,
  targetsOf,
  turnedTo,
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

/** Where the centre of the pool lands, in % of the stage. */
const landing = (f: DMXFixture, state: LampState, head = REST) => {
  const { pool, direction } = beamOf(rayOf(f), state, head)
  if (!pool) return null
  return {
    x: (f.stagePosition?.x ?? 50) + direction.x * pool.distance,
    y: (f.stagePosition?.y ?? 50) + (direction.y * pool.distance * 16) / 9,
  }
}

describe("beamOf", () => {
  it("lights the point a fixture is aimed at", () => {
    const f = fixture({
      stagePosition: { x: 20, y: 90 },
      aim: { x: 45, y: 40 },
    })
    const point = landing(f, lamp({ beamAngle: 4 }))
    expect(point?.x).toBeCloseTo(45, 0)
    expect(point?.y).toBeCloseTo(40, 0)
  })

  it("makes a wider pool with a wider beam", () => {
    const width = (beamAngle: number) =>
      beamOf(rayOf(fixture()), lamp({ beamAngle }), REST).pool?.width ?? 0
    expect(width(40)).toBeGreaterThan(1.9 * width(20))
  })

  it("turns with pan and goes further with tilt", () => {
    const head = fixture({ stagePosition: { x: 50, y: 10 } })
    const state = lamp({ pan: 0, tilt: 0, beamAngle: 4 })
    const down = landing(head, state)
    expect(down?.x).toBeCloseTo(50, 0)
    expect(down?.y).toBeCloseTo(10, 0)

    const front = landing(head, state, { pan: 0, tilt: 30 })
    expect(front?.y).toBeGreaterThan(40)
    const turned = landing(head, state, { pan: 90, tilt: 30 })
    expect(turned?.y).toBeCloseTo(10, 0)
    expect(Math.abs((turned?.x ?? 50) - 50)).toBeGreaterThan(15)
    // The other side of straight down is the other way.
    const back = landing(head, state, { pan: 180, tilt: -30 })
    expect(back?.x).toBeCloseTo(front?.x ?? 0, 5)
    expect(back?.y).toBeCloseTo(front?.y ?? 0, 5)
  })

  it("has no pool on the floor when the head looks up", () => {
    const state = lamp({ pan: 0, tilt: 120 })
    expect(
      beamOf(rayOf(fixture()), state, { pan: 0, tilt: 120 }).pool,
    ).toBeNull()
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
    for (const y of [10, 90]) {
      const { lamps } = lampLayout(bar({ stagePosition: { x: 50, y } }))
      expect(lamps[0].x).toBeLessThan(lamps[3].x)
      expect(lamps[0].y).toBeCloseTo(lamps[3].y)
    }
    const side = lampLayout(bar({ stagePosition: { x: 5, y: 50 } }))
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
      stagePosition: { x: 50, y: 10 },
      aim: { x: 50, y: 60 },
      physical: { separateLamps },
      ...data,
    })
  const rays = (f: DMXFixture) => lampRays(f, lampLayout(f), 3)
  const lampAims = [{ x: 10, y: 40 }, null, null, { x: 90, y: 40 }]

  it("gives each lamp its own target", () => {
    const [first, second, , last] = rays(bar({ lampAims }))
    expect(first.to).toEqual({ x: 10, y: 40 })
    expect(last.to).toEqual({ x: 90, y: 40 })
    // Not aimed yet: straight ahead, like the fixture.
    expect(second.to.x - second.from.x).toBeCloseTo(0)
    expect(second.to.y).toBeCloseTo(60)
    expect(facing(first).x).toBeLessThan(-0.5)
    expect(facing(last).x).toBeGreaterThan(0.5)
  })

  it("keeps the light of a solid block parallel", () => {
    for (const { from, to } of rays(bar({ lampAims, rotation: 90 }, false))) {
      expect(to.x - from.x).toBeCloseTo(0)
      expect(to.y - from.y).toBeCloseTo(50)
      expect(from.y).toBeCloseTo(10)
    }
  })

  it("turns the bar without moving the targets", () => {
    const turned = bar({ lampAims, rotation: 90 })
    const { lamps, rotation } = lampLayout(turned)
    expect(rotation).toBeCloseTo(90)
    expect(lamps[0].x).toBeCloseTo(lamps[3].x)
    expect(lamps[0].y).toBeLessThan(lamps[3].y)
    expect(rays(turned)[0].to).toEqual({ x: 10, y: 40 })
  })

  it("follows the end of the bar that is held", () => {
    const center = { x: 50, y: 50 }
    expect(turnedTo(center, { x: 70, y: 50 }, false)).toBe(0)
    expect(turnedTo(center, { x: 30, y: 50 }, true)).toBe(0)
    expect(turnedTo(center, { x: 50, y: 80 }, false)).toBe(90)
    expect(turnedTo(center, { x: 50, y: 20 }, false)).toBe(270)
    // Nearly straight is straight.
    expect(turnedTo(center, { x: 70, y: 51 }, false)).toBe(0)
  })

  it("lists every target, to keep them in the view", () => {
    expect(targetsOf(bar({ lampAims }))).toContainEqual({ x: 90, y: 40 })
    expect(targetsOf(bar({ lampAims }, false))).toEqual([{ x: 50, y: 60 }])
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
