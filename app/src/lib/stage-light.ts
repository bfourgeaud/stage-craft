import type { LampState } from "@/lib/fixture-state"
import type { DMXFixture } from "@/lib/types"

// The stage is seen from above, like a lighting plot: the audience is at the
// bottom. The fixtures hang over it, and their light lands on the floor.

/** Width of the stage as drawn, and height of the fixtures, in metres. */
const STAGE_WIDTH = 10
const HANGING_HEIGHT = 4
/** Past this angle from straight down, the light leaves the stage. */
const MAX_FLOOR_ANGLE = 78

export interface Point {
  x: number
  y: number
}

const CENTER: Point = { x: 50, y: 50 }

export const positionOf = (fixture: Pick<DMXFixture, "stagePosition">) =>
  fixture.stagePosition ?? CENTER

export const aimOf = (fixture: Pick<DMXFixture, "aim">) => fixture.aim ?? CENTER

/** A free place at the back of the stage for a new fixture. */
export function nextStagePosition(
  fixtures: Pick<DMXFixture, "stagePosition">[],
): Point {
  const taken = fixtures.map(positionOf)
  for (const y of [12, 88, 30, 70]) {
    for (const x of [50, 40, 60, 30, 70, 20, 80, 10, 90]) {
      if (!taken.some((p) => Math.abs(p.x - x) < 5 && Math.abs(p.y - y) < 8)) {
        return { x, y }
      }
    }
  }
  return CENTER
}

/** From a lamp to the point it is aimed at, in % of the stage. */
export interface Ray {
  from: Point
  to: Point
}

/** The way a lamp faces, as a unit vector on the (16:9) screen. */
export function facing({ from, to }: Ray): Point {
  const x = (to.x - from.x) * (16 / 9)
  const y = to.y - from.y
  const length = Math.hypot(x, y)
  // Straight down: towards the audience, to have a direction.
  return length < 0.5 ? { x: 0, y: 1 } : { x: x / length, y: y / length }
}

export interface Lamp extends Point {
  id: string
}

export interface LampLayout {
  /** Centres of the lamps around that of the fixture, in fixture icons. */
  lamps: Lamp[]
  /** Size of a lamp, in fixture icons. */
  size: number
  /** How the row of lamps is turned, in degrees, clockwise. */
  rotation: number
  /** Room the lamps take around the centre of the fixture. */
  halfWidth: number
  halfHeight: number
}

/** The fixtures grow with the zoom, up to this factor. */
const MAX_FIXTURE_GROWTH = 1.6

/** Size of the icon of a fixture in a stage view `width` pixels wide. */
export const fixtureIconSize = (width: number, zoom: number) => {
  const scale = Math.min(zoom, MAX_FIXTURE_GROWTH)
  return Math.max(18, Math.min(32 * scale, width * 0.032 * scale))
}

/** The longest row of lamps, in fixture icons. */
const MAX_SPAN = 6

/** Where the lamps of a fixture are, turned the way it faces. */
export function lampLayout(fixture: DMXFixture): LampLayout {
  const places = lampPlaces(fixture)
  const xs = places.map(({ x }) => x)
  const ys = places.map(({ y }) => y)
  const middle = (values: number[]) =>
    (Math.min(...values) + Math.max(...values)) / 2
  const span = Math.max(
    1,
    Math.max(...xs) - Math.min(...xs) + 1,
    Math.max(...ys) - Math.min(...ys) + 1,
  )
  const size = Math.min(1, MAX_SPAN / span)

  // A bar lies across its light. It never turns more than a quarter, so that
  // its first lamp stays on the left.
  const face = facing({ from: positionOf(fixture), to: aimOf(fixture) })
  const flip = face.y < 0 ? -1 : 1
  const turn =
    hasSeparateLamps(fixture) && fixture.rotation !== undefined
      ? radians(fixture.rotation)
      : Math.atan2(-face.x * flip, face.y * flip)
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
  const lamps = places.map(({ id, x, y }) => {
    const [left, top] = [(x - middle(xs)) * size, (y - middle(ys)) * size]
    return { id, x: left * cos - top * sin, y: left * sin + top * cos }
  })
  const reach = (values: number[]) =>
    Math.max(0, ...values.map(Math.abs)) + size / 2
  return {
    lamps,
    size,
    rotation: (turn * 180) / Math.PI,
    halfWidth: reach(lamps.map(({ x }) => x)),
    halfHeight: reach(lamps.map(({ y }) => y)),
  }
}

export const lampCount = (fixture: Pick<DMXFixture, "channels">) =>
  fixture.channels.reduce(
    (sum, item) => sum + (item.type === "group" ? item.instances : 0),
    0,
  ) || 1

/** Several lamps, each aimed on its own. */
export const hasSeparateLamps = (
  fixture: Pick<DMXFixture, "channels" | "physical">,
) => fixture.physical?.separateLamps === true && lampCount(fixture) > 1

/**
 * From each lamp to the point it is aimed at. The lamps of one solid block
 * shine side by side.
 * @param iconSize size of a fixture icon, in % of the width of the stage
 */
export function lampRays(
  fixture: DMXFixture,
  { lamps }: LampLayout,
  iconSize: number,
): Ray[] {
  const position = positionOf(fixture)
  const aim = aimOf(fixture)
  const aims = hasSeparateLamps(fixture) ? fixture.lampAims : undefined
  return lamps.map((lamp, i) => {
    const x = lamp.x * iconSize
    const y = (lamp.y * iconSize * 16) / 9
    return {
      from: { x: position.x + x, y: position.y + y },
      to: aims?.[i] ?? { x: aim.x + x, y: aim.y + y },
    }
  })
}

/** Near a multiple of 45°, the bar takes it: most are straight. */
const SNAP_DEGREES = 4

/**
 * Rotation of a bar whose end is brought to `point`.
 * @param isFirstEnd the end held is that of the first lamp
 */
export function turnedTo(
  position: Point,
  point: Point,
  isFirstEnd: boolean,
): number {
  const x = point.x - position.x
  const y = ((point.y - position.y) * 9) / 16
  const degrees = (Math.atan2(y, x) * 180) / Math.PI + (isFirstEnd ? 180 : 0)
  const straight = Math.round(degrees / 45) * 45
  const turned =
    Math.abs(degrees - straight) <= SNAP_DEGREES
      ? straight
      : Math.round(degrees)
  return (turned + 360) % 360
}

/** Every point a fixture is aimed at. */
export function targetsOf(fixture: DMXFixture): Point[] {
  if (!hasSeparateLamps(fixture)) return [aimOf(fixture)]
  return Array.from(
    { length: lampCount(fixture) },
    (_, i) => fixture.lampAims?.[i] ?? aimOf(fixture),
  )
}

/** Same order as the lamps of `fixtureState`. */
function lampPlaces(fixture: DMXFixture): Lamp[] {
  const groups = fixture.channels.filter((item) => item.type === "group")
  if (groups.length === 0) return [{ id: "lamp", x: 0, y: 0 }]

  const total = lampCount(fixture)
  if (groups.every(({ instances }) => instances === 0))
    return [{ id: "lamp", x: 0, y: 0 }]
  return groups
    .flatMap((group) =>
      Array.from({ length: group.instances }, (_, i) => ({ group, i })),
    )
    .map(({ group, i }, index) => ({
      id: `${group.id}-${i}`,
      ...(group.positions?.[i] ?? layoutPlace(fixture, index, total)),
    }))
}

function layoutPlace(
  { layout }: DMXFixture,
  index: number,
  total: number,
): Point {
  const step = 1 + layout.spacing / 8
  switch (layout.type) {
    case "circle": {
      const radius = Math.max(0.94, (total * 1.1) / (2 * Math.PI))
      const angle = (index / total) * 2 * Math.PI
      return { x: radius * Math.sin(angle), y: -radius * Math.cos(angle) }
    }
    case "grid": {
      const columns = layout.columns ?? 3
      return {
        x: (index % columns) * step,
        y: Math.floor(index / columns) * step,
      }
    }
    case "line":
      return { x: index * step, y: 0 }
  }
}

/** The light of a lamp on the floor, in % of the width of the stage. */
export interface Beam {
  /** Unit vector from the lamp to the pool. */
  direction: Point
  /** `null` when the light does not land on the stage. */
  pool: {
    /** From the lamp to the centre of the pool. */
    distance: number
    /** Half-sizes along the direction, and across it. */
    length: number
    width: number
  } | null
  /** Length and half-width at the end of the beam seen in the air. */
  reach: number
  spread: number
}

const radians = (degrees: number) => (degrees * Math.PI) / 180
const toPercent = (metres: number) => (metres / STAGE_WIDTH) * 100

/** Pan and tilt as they are now, which may lag behind the DMX values. */
export interface HeadPosition {
  pan: number
  tilt: number
}

export function beamOf(
  ray: Ray,
  lamp: Pick<LampState, "pan" | "tilt" | "panRpm" | "tiltRpm" | "beamAngle">,
  head: HeadPosition,
): Beam {
  const home = facing(ray)
  const turnsPan = lamp.pan !== null || lamp.panRpm !== 0
  const turnsTilt = lamp.tilt !== null || lamp.tiltRpm !== 0

  const { from, to } = ray
  const aimDistance =
    (Math.hypot(to.x - from.x, ((to.y - from.y) * 9) / 16) / 100) * STAGE_WIDTH
  // Degrees from straight down, in the direction the lamp faces.
  let angle = turnsTilt
    ? head.tilt
    : (Math.atan2(aimDistance, HANGING_HEIGHT) * 180) / Math.PI
  angle = ((((angle + 180) % 360) + 360) % 360) - 180

  const pan = turnsPan ? radians(head.pan) : 0
  const side = angle < 0 ? -1 : 1
  const direction = {
    x: (home.x * Math.cos(pan) - home.y * Math.sin(pan)) * side,
    y: (home.x * Math.sin(pan) + home.y * Math.cos(pan)) * side,
  }
  angle = Math.abs(angle)

  const half = Math.min(80, Math.max(1, lamp.beamAngle / 2))
  if (angle > MAX_FLOOR_ANGLE) {
    // Nearly level, or up: only the beam itself is seen, shorter as it rises.
    const level = Math.max(0, Math.sin(radians(angle)))
    const reach = toPercent(8 * level)
    return {
      direction,
      pool: null,
      reach,
      spread: reach * Math.tan(radians(Math.min(half, 40))),
    }
  }

  const floor = (degrees: number) =>
    HANGING_HEIGHT * Math.tan(radians(Math.min(MAX_FLOOR_ANGLE + 4, degrees)))
  const near = floor(angle - half)
  const far = floor(angle + half)
  const distance = (near + far) / 2
  const length = (far - near) / 2
  const width = Math.min(
    length,
    Math.hypot(distance, HANGING_HEIGHT) *
      Math.tan(radians(Math.min(half, 60))),
  )
  return {
    direction,
    pool: {
      distance: toPercent(distance),
      length: toPercent(length),
      width: toPercent(width),
    },
    reach: toPercent(distance),
    spread: toPercent(width),
  }
}
