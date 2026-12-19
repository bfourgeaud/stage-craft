import type { LampState } from "@/lib/fixture-state"
import type { DMXFixture, Place, StageArea } from "@/lib/types"

// The stage is measured in metres (see `Place`) and drawn from above, like a
// lighting plot: the audience is at the bottom.

/** Usual height of the lamps on a pipe, and on a stand, in metres. */
export const HANGING_HEIGHT = 4
export const STAND_HEIGHT = 2.4

/** A direction or an offset seen from above. */
export interface Point {
  x: number
  y: number
}

/** A place whose height is known. */
export type Place3 = Required<Place>

const ORIGIN: Place3 = { x: 0, y: -3, z: 0 }

export const positionOf = (
  fixture: Pick<DMXFixture, "stagePosition">,
): Place3 => ({ ...ORIGIN, z: HANGING_HEIGHT, ...fixture.stagePosition })

export const aimOf = (fixture: Pick<DMXFixture, "aim">): Place3 => ({
  ...ORIGIN,
  ...fixture.aim,
})

export const middleOf = ({ depth }: StageArea): Place => ({
  x: 0,
  y: -depth / 2,
})

/** A free place for a new fixture, at the back of the stage if possible. */
export function nextStagePosition(
  fixtures: Pick<DMXFixture, "stagePosition">[],
  stage: StageArea,
): Place {
  const taken = fixtures.map(positionOf)
  for (const back of [0.1, 0.9, 0.3, 0.7]) {
    for (const side of [0, -0.1, 0.1, -0.2, 0.2, -0.3, 0.3, -0.4, 0.4]) {
      const x = side * stage.width
      const y = (back - 1) * stage.depth
      if (
        !taken.some((p) => Math.abs(p.x - x) < 0.5 && Math.abs(p.y - y) < 0.5)
      )
        return { x, y }
    }
  }
  return middleOf(stage)
}

/** From a lamp to the point it is aimed at. */
export interface Ray {
  from: Place3
  to: Place3
}

/** The way a lamp faces seen from above, as a unit vector. */
export function facing({ from, to }: { from: Point; to: Point }): Point {
  const x = to.x - from.x
  const y = to.y - from.y
  const length = Math.hypot(x, y)
  // Straight down: towards the audience, to have a direction.
  return length < 0.05 ? { x: 0, y: 1 } : { x: x / length, y: y / length }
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

/**
 * Size of the icon of a fixture, in pixels: larger than the real one, to be
 * seen and caught with the mouse. Smaller in a small preview.
 * @param scale pixels per metre
 */
export const fixtureIconSize = (scale: number) =>
  Math.max(Math.min(18, 0.9 * scale), Math.min(48, 0.35 * scale))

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
 * @param iconSize size of a fixture icon, in metres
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
    const y = lamp.y * iconSize
    const own = aims?.[i]
    return {
      from: { x: position.x + x, y: position.y + y, z: position.z },
      to: own ? { z: 0, ...own } : { x: aim.x + x, y: aim.y + y, z: aim.z },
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
  const y = point.y - position.y
  const degrees = (Math.atan2(y, x) * 180) / Math.PI + (isFirstEnd ? 180 : 0)
  const straight = Math.round(degrees / 45) * 45
  const turned =
    Math.abs(degrees - straight) <= SNAP_DEGREES
      ? straight
      : Math.round(degrees)
  return (turned + 360) % 360
}

/** Every point a fixture is aimed at. */
export function targetsOf(fixture: DMXFixture): Place3[] {
  const aim = aimOf(fixture)
  if (!hasSeparateLamps(fixture)) return [aim]
  return Array.from({ length: lampCount(fixture) }, (_, i) => {
    const own = fixture.lampAims?.[i]
    return own ? { z: 0, ...own } : aim
  })
}

/** The changes that set every target of a fixture at the same height. */
export const aimedAt = (
  fixture: DMXFixture,
  height: number,
): Partial<DMXFixture> => ({
  aim: { ...aimOf(fixture), z: height },
  ...(fixture.lampAims && {
    lampAims: fixture.lampAims.map((aim) => aim && { ...aim, z: height }),
  }),
})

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

const radians = (degrees: number) => (degrees * Math.PI) / 180

/** Distance from a lamp to its target, and its angle from straight down. */
export function throwOf({ from, to }: Ray) {
  const across = Math.hypot(to.x - from.x, to.y - from.y)
  const down = from.z - to.z
  return {
    distance: Math.hypot(across, down),
    angle: (Math.atan2(across, down) * 180) / Math.PI,
  }
}

export type Vector = [x: number, y: number, z: number]

/** The cone of light of a lamp. */
export interface Beam {
  from: Place3
  /** Unit vector along the middle of the beam, `z` up. */
  axis: Vector
  /** The way it goes seen from above, even straight down: unit vector. */
  direction: Point
  /** Half of its opening, in degrees. */
  half: number
}

/** Pan and tilt as they are now, which may lag behind the DMX values. */
export interface HeadPosition {
  pan: number
  tilt: number
}

/** @param standing the head is up: turned over, it looks and turns the other way */
export function beamOf(
  ray: Ray,
  lamp: Pick<LampState, "pan" | "tilt" | "panRpm" | "tiltRpm" | "beamAngle">,
  head: HeadPosition,
  standing = false,
): Beam {
  const home = facing(ray)
  const turnsPan = lamp.pan !== null || lamp.panRpm !== 0
  const turnsTilt = lamp.tilt !== null || lamp.tiltRpm !== 0

  const tilt = radians(turnsTilt ? head.tilt : throwOf(ray).angle)
  const down = turnsTilt && standing ? -1 : 1
  const pan = turnsPan ? radians(head.pan) * (standing ? -1 : 1) : 0
  const direction = {
    x: home.x * Math.cos(pan) - home.y * Math.sin(pan),
    y: home.x * Math.sin(pan) + home.y * Math.cos(pan),
  }
  const level = Math.sin(tilt)
  const side = level < 0 ? -1 : 1
  return {
    from: ray.from,
    axis: [direction.x * level, direction.y * level, -Math.cos(tilt) * down],
    direction: { x: direction.x * side, y: direction.y * side },
    half: Math.min(80, Math.max(1, lamp.beamAngle / 2)),
  }
}

/** Two unit vectors across the beam: level, and the other one. */
export function across({ axis, direction }: Beam): [Vector, Vector] {
  const side: Vector = [-direction.y, direction.x, 0]
  const [ax, ay, az] = axis
  return [side, [-az * side[1], az * side[0], ax * side[1] - ay * side[0]]]
}

/** Light does not matter further than this, in metres. */
const FAR = 40

/**
 * The edge of the beam on a level plane: its nominal opening, where the light
 * is half as strong. Several lines when a part of it never meets the plane.
 */
export function outlineOf(beam: Beam, height: number): Point[][] {
  const { from, axis } = beam
  const [u, v] = across(beam)
  const [cos, sin] = [
    Math.cos(radians(beam.half)),
    Math.sin(radians(beam.half)),
  ]
  const steps = 72
  const points = Array.from({ length: steps }, (_, i): Point | null => {
    const turn = (i / steps) * 2 * Math.PI
    const [a, b] = [sin * Math.cos(turn), sin * Math.sin(turn)]
    const ray = axis.map((value, c) => value * cos + u[c] * a + v[c] * b)
    const length = (height - from.z) / ray[2]
    if (!(length > 0)) return null
    const point = { x: from.x + ray[0] * length, y: from.y + ray[1] * length }
    return Math.hypot(point.x - from.x, point.y - from.y) > FAR ? null : point
  })

  const gap = points.indexOf(null)
  if (gap === -1) return [[...points, points[0]] as Point[]]
  // From a gap, so that no line is cut where the turn starts.
  const lines: Point[][] = []
  let line: Point[] = []
  for (let i = 1; i <= steps; i++) {
    const point = points[(gap + i) % steps]
    if (point) line.push(point)
    else {
      if (line.length > 1) lines.push(line)
      line = []
    }
  }
  return lines
}
