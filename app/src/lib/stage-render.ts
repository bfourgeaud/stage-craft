import { toScreen, type Light } from "@/lib/light-color"
import type { StageFrame } from "@/lib/stage-frame"
import { across, outlineOf, type Beam, type Point } from "@/lib/stage-light"
import { FACE_HEIGHT } from "@/lib/stage-measure"

/**
 * Where the light is looked at: on the floor, or on people standing anywhere
 * on the stage, at the height of their face.
 */
export type LightPlane = "floor" | "faces"

const planeHeight = (plane: LightPlane) => (plane === "faces" ? FACE_HEIGHT : 0)

/** One lamp to draw. */
export interface DrawnLamp {
  /** Radius of the lens, in pixels. */
  radius: number
  light: Light
  beam: Beam
  /** With optics that give the beam a clear edge. */
  sharp: boolean
  frost: number
  /** Turns of the pattern in the beam, `null` without a gobo. */
  gobo: number | null
  prism: boolean
}

/** The edge of a beam, to tell where it lands. */
export interface DrawnOutline {
  beam: Beam
  light: Light
  isSelected: boolean
}

const TURN = 2 * Math.PI
/** Light in the middle of one lamp at full: leaves room for the others. */
const POOL_LEVEL = 0.75
/** The beam is only seen in the air because of dust: far less than its pool. */
const AIR_LEVEL = 0.2
/** Radius of a beam, in metres, that is drawn at full level. */
const FULL_LEVEL_RADIUS = 0.9
/** Nothing is brighter than this, however near the lamp. */
const MAX_GAIN = 2.5
/** A beam that does not land is set for this distance, in metres. */
const MAX_THROW = 12
/** Length of a beam in the air that does not land, in metres. */
const AIR_LENGTH = 8
/** Over this many beam openings, there is no light left. */
const MAX_SPREAD = 3
/** Light below this cannot be seen on a screen. */
const DARK = 0.0005

const smoothstep = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

/** How much of the light of a lamp reaches each cell of a part of the stage. */
export interface Footprint {
  left: number
  top: number
  columns: number
  rows: number
  levels: Float32Array
}

export interface Grid {
  columns: number
  rows: number
  /** Size of a cell, and place of the first one, in metres. */
  cell: number
  x: number
  y: number
}

/**
 * The light that a lamp sends on the plane, worked out at each point as in
 * reality: from its angle to the middle of the beam, its distance to the lamp
 * and, on the floor, how much it grazes. Only the level of the lamps relative
 * to each other is evened out: their real power is not known.
 */
export function footprintOf(
  { beam, sharp, frost, gobo, prism }: Omit<DrawnLamp, "light" | "radius">,
  { columns, rows, cell, x: left, y: top }: Grid,
  plane: LightPlane,
): Footprint {
  const { from, axis, direction, half } = beam
  const [ax, ay, az] = axis
  const [[ux, uy], [vx, vy, vz]] = across(beam)
  const opening = (half * Math.PI) / 180
  const tangent = Math.tan(opening) * (1 + 0.35 * frost)

  const dz = planeHeight(plane) - from.z
  // The floor is only lit from above; a face, from any side.
  const isLit = plane === "faces" || dz < -0.02
  const landing = dz / az
  const distance = Math.min(MAX_THROW, landing > 0 ? landing : MAX_THROW)
  const received = (squared: number) =>
    plane === "faces" ? 1 / squared : -dz / (squared * Math.sqrt(squared))
  // Wide or far, the same light is dimmer, less than in reality so that it is
  // still seen.
  const level =
    (POOL_LEVEL *
      Math.sqrt(Math.min(1, FULL_LEVEL_RADIUS / (distance * tangent)))) /
    received(distance * distance)
  const maxLevel = POOL_LEVEL * MAX_GAIN

  const turn = (gobo ?? 0) * TURN
  const copies = prism
    ? [0, 1, 2].map((i) => {
        const angle = turn + (i * TURN) / 3
        return { x: 0.5 * Math.cos(angle), y: 0.5 * Math.sin(angle), size: 0.6 }
      })
    : [{ x: 0, y: 0, size: 1 }]
  // A frost filter leaves no clear edge.
  const edge = (sharp ? 12 : 5) * (1 - frost) + 2.5 * frost

  // Seen from above, the beam is a wedge that touches the edges of its pool.
  // A lamp over its own pool has none.
  const slope = Math.hypot(ax, ay)
  const narrowness = slope > 0 ? Math.sin(opening) / slope : 1
  const airLevel = AIR_LEVEL * (1 - smoothstep(0.6, 1, narrowness))
  const wedge = narrowness < 1 ? Math.tan(Math.asin(narrowness)) : 0
  const reach = slope * Math.min(MAX_THROW, landing > 0 ? landing : AIR_LENGTH)
  const fadeFrom = landing > 0 ? 0.55 : 0.2

  const all = workspace(columns * rows)
  let [firstColumn, lastColumn, firstRow, lastRow] = [columns, -1, rows, -1]
  for (let row = 0; row < rows; row++) {
    const dy = top + (row + 0.5) * cell - from.y
    for (let column = 0; column < columns; column++) {
      const dx = left + (column + 0.5) * cell - from.x
      let value = 0

      const forward = dx * ax + dy * ay + dz * az
      if (isLit && forward > 0) {
        // Across the beam, 1 is its edge.
        const scale = 1 / (forward * tangent)
        const x = (dx * ux + dy * uy) * scale
        const y = (dx * vx + dy * vy + dz * vz) * scale
        if (x * x + y * y < MAX_SPREAD * MAX_SPREAD) {
          let spot = 0
          for (const copy of copies) {
            spot += spotLevel(
              (x - copy.x) / copy.size,
              (y - copy.y) / copy.size,
              edge,
              gobo === null ? null : turn,
            )
          }
          if (spot > 0) {
            const squared = Math.max(0.01, dx * dx + dy * dy + dz * dz)
            value = spot * Math.min(maxLevel, level * received(squared))
          }
        }
      }

      const along = dx * direction.x + dy * direction.y
      if (airLevel > 0 && along > 0 && along < reach) {
        const halfWidth = along * wedge + cell
        const off = Math.abs(dy * direction.x - dx * direction.y) / halfWidth
        if (off < 1) {
          // Spreads with the distance, and melts into the pool at its end.
          value +=
            airLevel *
            (1 - smoothstep(0, 1, off)) *
            Math.sqrt(0.2 / (0.2 + halfWidth)) *
            (1 - smoothstep(fadeFrom, 1, along / reach))
        }
      }

      if (value > DARK) {
        all[row * columns + column] = value
        if (column < firstColumn) firstColumn = column
        if (column > lastColumn) lastColumn = column
        if (row < firstRow) firstRow = row
        lastRow = row
      } else all[row * columns + column] = 0
    }
  }

  // Only the part that is lit is kept, to add up faster.
  if (lastRow < 0)
    return { left: 0, top: 0, columns: 0, rows: 0, levels: new Float32Array(0) }
  const size = {
    left: firstColumn,
    top: firstRow,
    columns: lastColumn - firstColumn + 1,
    rows: lastRow - firstRow + 1,
  }
  const levels = new Float32Array(size.columns * size.rows)
  for (let row = 0; row < size.rows; row++) {
    const start = (size.top + row) * columns + size.left
    levels.set(all.subarray(start, start + size.columns), row * size.columns)
  }
  return { ...size, levels }
}

/** Kept between calls: a moving head is worked out again at each frame. */
let buffer = new Float32Array(0)
const workspace = (size: number) => {
  if (buffer.length < size) buffer = new Float32Array(size)
  return buffer
}

/**
 * Across a beam, the light is half as strong at its edge (1), and goes down
 * faster with a high `edge`. Or the pattern of a gobo in it.
 */
function spotLevel(
  x: number,
  y: number,
  edge: number,
  goboTurn: number | null,
): number {
  const distance = Math.hypot(x, y)
  const level = Math.exp(-Math.LN2 * distance ** edge)
  if (goboTurn === null) return level
  // The real pattern is not known: rays show that there is one.
  const ray = Math.cos(6 * (Math.atan2(y, x) - goboTurn))
  return (
    level *
    Math.max(smoothstep(-0.1, 0.5, ray), 1 - smoothstep(0.1, 0.25, distance))
  )
}

/** Adds the light of a lamp to that of the others, as on a stage. */
export function addLight(
  field: Float32Array,
  fieldColumns: number,
  { left, top, columns, rows, levels }: Footprint,
  light: Light,
) {
  const [red, green, blue] = light
  for (let row = 0; row < rows; row++) {
    let source = row * columns
    let target = ((top + row) * fieldColumns + left) * 3
    for (let column = 0; column < columns; column++) {
      const level = levels[source++]
      field[target++] += red * level
      field[target++] += green * level
      field[target++] += blue * level
    }
  }
}

/** Screen values for light from 0 to 1, with more steps in the dark. */
const SCREEN_STEPS = 2048
const SCREEN = Uint8ClampedArray.from({ length: SCREEN_STEPS + 1 }, (_, i) =>
  toScreen((i / SCREEN_STEPS) ** 2),
)

/**
 * Turns the light into the pixels of a screen. Where lamps add up to more than
 * a screen can show, the level is held back but the colour stays: two red
 * lights are a stronger red, not a white.
 */
export function develop(field: Float32Array, pixels: Uint8ClampedArray) {
  for (let i = 0, p = 0; i < field.length; i += 3, p += 4) {
    const max = Math.max(field[i], field[i + 1], field[i + 2])
    if (max <= DARK) {
      pixels[p] = pixels[p + 1] = pixels[p + 2] = 0
    } else {
      const scale = (1 - Math.exp(-1.6 * max)) / max
      for (let c = 0; c < 3; c++) {
        const value = Math.sqrt(field[i + c] * scale)
        pixels[p + c] = SCREEN[Math.round(value * SCREEN_STEPS)]
      }
    }
    pixels[p + 3] = 255
  }
}

/** Light has no sharp detail: it is worked out on cells of a few pixels. */
const CELL = 3
const MAX_COLUMNS = 320

/** Draws the light of the lamps, keeping what has not moved between frames. */
export class StageRenderer {
  private readonly small = document.createElement("canvas")
  private field = new Float32Array(0)
  private image: ImageData | null = null
  private footprints: { key: string; footprint: Footprint }[] = []

  /** @param scale pixels per metre */
  draw(
    ctx: CanvasRenderingContext2D,
    lamps: DrawnLamp[],
    outlines: DrawnOutline[],
    { width, height, frame, scale, plane }: View,
  ) {
    const cell = Math.max(CELL, width / MAX_COLUMNS)
    const columns = Math.ceil(width / cell)
    const rows = Math.ceil(height / cell)
    const smallCtx = this.small.getContext("2d")
    if (!smallCtx) return
    if (this.image?.width !== columns || this.image.height !== rows) {
      this.small.width = columns
      this.small.height = rows
      this.image = smallCtx.createImageData(columns, rows)
      this.field = new Float32Array(columns * rows * 3)
    }

    this.field.fill(0)
    this.footprints.length = lamps.length
    const grid = { columns, rows, cell: cell / scale, x: frame.x, y: frame.y }
    lamps.forEach(({ light, radius: _, ...lamp }, i) => {
      if (Math.max(...light) <= DARK) return
      const key = JSON.stringify([lamp, grid, plane])
      if (this.footprints[i]?.key !== key) {
        this.footprints[i] = { key, footprint: footprintOf(lamp, grid, plane) }
      }
      addLight(this.field, columns, this.footprints[i].footprint, light)
    })
    develop(this.field, this.image.data)
    smallCtx.putImageData(this.image, 0, 0)

    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(this.small, 0, 0, columns * cell, rows * cell)

    const toView = ({ x, y }: Point) => ({
      x: (x - frame.x) * scale,
      y: (y - frame.y) * scale,
    })
    for (const outline of outlines) {
      drawOutline(ctx, outline, planeHeight(plane), toView)
    }
    for (const { beam, radius, light } of lamps) {
      if (Math.max(...light) > DARK)
        drawLens(ctx, toView(beam.from), radius, light)
    }
  }
}

interface View {
  width: number
  height: number
  frame: StageFrame
  /** Pixels per metre. */
  scale: number
  plane: LightPlane
}

/** Thin, to tell where a soft light lands. The selected one is always seen. */
function drawOutline(
  ctx: CanvasRenderingContext2D,
  { beam, light, isSelected }: DrawnOutline,
  height: number,
  toView: (point: Point) => Point,
) {
  const max = Math.max(...light)
  if (!isSelected && max <= DARK) return
  ctx.strokeStyle = isSelected
    ? "rgba(255,255,255,0.75)"
    : css(light, 0.15 + 0.3 * Math.sqrt(Math.min(1, max)))
  ctx.lineWidth = isSelected ? 1.5 : 1
  for (const line of outlineOf(beam, height)) {
    ctx.beginPath()
    line.map(toView).forEach(({ x, y }, i) => {
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    })
    ctx.stroke()
  }
}

const css = (light: Light, alpha = 1) =>
  `rgba(${light.map(toScreen).join(",")},${alpha})`

/** Sharp, and over the pools: the colour of a lens is its own. */
function drawLens(
  ctx: CanvasRenderingContext2D,
  { x, y }: Point,
  radius: number,
  light: Light,
) {
  ctx.save()
  ctx.globalCompositeOperation = "lighter"
  const halo = ctx.createRadialGradient(x, y, radius * 0.8, x, y, radius * 2)
  halo.addColorStop(0, css(light, 0.35))
  halo.addColorStop(1, css(light, 0))
  ctx.fillStyle = halo
  ctx.beginPath()
  ctx.arc(x, y, radius * 2, 0, TURN)
  ctx.fill()

  ctx.globalCompositeOperation = "source-over"
  ctx.fillStyle = css(light)
  ctx.beginPath()
  ctx.arc(x, y, radius * 0.8, 0, TURN)
  ctx.fill()
  ctx.restore()
}
