import { toScreen, type Light } from "@/lib/light-color"
import type { Beam, Point } from "@/lib/stage-light"

/** One lamp to draw. Positions and sizes are in pixels. */
export interface DrawnLamp {
  position: Point
  /** Radius of the lens. */
  radius: number
  light: Light
  beam: Beam
  frost: number
  /** Turns of the pattern in the beam, `null` without a gobo. */
  gobo: number | null
  prism: boolean
}

const TURN = 2 * Math.PI
/** Light on the floor under one lamp at full: leaves room for the others. */
const POOL_LEVEL = 0.75
/** The beam is only seen in the air because of dust: far less than its pool. */
const AIR_LEVEL = 0.16
/** Half-width of a pool, in % of the stage, that is drawn at full level. */
const FULL_LEVEL_WIDTH = 9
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

/**
 * `cell`: size of a cell in pixels. `unit`: 1 % of the width of the stage, in
 * pixels.
 */
export function footprintOf(
  { position, radius, beam, frost, gobo, prism }: Omit<DrawnLamp, "light">,
  grid: { columns: number; rows: number; cell: number; unit: number },
): Footprint {
  const { cell, unit } = grid
  const { direction, pool } = beam
  const reach = beam.reach * unit
  const spread = Math.max(radius, beam.spread * unit)
  // A frost filter leaves no clear edge.
  const softness = 0.3 + 0.5 * frost
  const grow = 1 + 0.35 * frost

  const poolSize = pool
    ? Math.max(pool.length, pool.width) * unit * grow * (1 + softness)
    : 0
  const far = (pool?.distance ?? 0) * unit
  const bounds = (from: number, along: number, count: number) => {
    const first = Math.min(from - radius, from + along * far - poolSize)
    const last = Math.max(from + radius, from + along * far + poolSize)
    // The cone in the air stays between the lens and its end.
    const end = from + along * reach
    const low = Math.floor(Math.min(first, end - spread) / cell)
    const high = Math.ceil(Math.max(last, end + spread) / cell)
    const start = Math.min(count, Math.max(0, low))
    return [start, Math.min(count, Math.max(start, high)) - start]
  }
  const [left, columns] = bounds(position.x, direction.x, grid.columns)
  const [top, rows] = bounds(position.y, direction.y, grid.rows)
  const levels = new Float32Array(columns * rows)

  // The same light on a wider pool is dimmer, less than in reality so that a
  // wide wash is still seen.
  const poolLevel = pool
    ? POOL_LEVEL * Math.min(1, Math.sqrt(FULL_LEVEL_WIDTH / pool.width))
    : 0
  const turn = (gobo ?? 0) * TURN
  const copies = prism
    ? [0, 1, 2].map((i) => {
        const angle = turn + (i * TURN) / 3
        return { x: 0.5 * Math.cos(angle), y: 0.5 * Math.sin(angle), size: 0.6 }
      })
    : [{ x: 0, y: 0, size: 1 }]

  for (let row = 0; row < rows; row++) {
    const dy = (top + row + 0.5) * cell - position.y
    for (let column = 0; column < columns; column++) {
      const dx = (left + column + 0.5) * cell - position.x
      const along = dx * direction.x + dy * direction.y
      const across = dy * direction.x - dx * direction.y

      let level = 0
      if (pool) {
        const u = (along - far) / (pool.length * unit * grow)
        const v = across / (pool.width * unit * grow)
        for (const copy of copies) {
          level += spotLevel(
            (u - copy.x) / copy.size,
            (v - copy.y) / copy.size,
            softness,
            gobo === null ? null : turn,
          )
        }
        level *= poolLevel
      }
      if (along > 0 && along < reach) {
        const progress = along / reach
        const halfWidth = radius + (spread - radius) * progress
        // Spreads with the distance, and melts into the pool at its end.
        level +=
          AIR_LEVEL *
          (1 - smoothstep(0, 1, Math.abs(across) / halfWidth)) *
          Math.sqrt(radius / halfWidth) *
          2 *
          (1 - smoothstep(pool ? 0.55 : 0.2, 1, progress))
      }
      levels[row * columns + column] = level
    }
  }
  return { left, top, columns, rows, levels }
}

/** A disc of light, or the pattern of a gobo in it. `x`, `y`: 1 is its edge. */
function spotLevel(
  x: number,
  y: number,
  softness: number,
  goboTurn: number | null,
): number {
  const distance = Math.hypot(x, y)
  if (distance > 1 + softness) return 0
  const disc = 1 - smoothstep(1 - softness, 1 + softness, distance)
  if (goboTurn === null) return disc
  // The real pattern is not known: rays show that there is one.
  const ray = Math.cos(6 * (Math.atan2(y, x) - goboTurn))
  return (
    disc *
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

  /** `stageWidth`: width of the whole stage, which may be wider than the view. */
  draw(
    ctx: CanvasRenderingContext2D,
    lamps: DrawnLamp[],
    width: number,
    height: number,
    stageWidth: number,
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
    const grid = { columns, rows, cell, unit: stageWidth / 100 }
    lamps.forEach(({ light, ...lamp }, i) => {
      if (Math.max(...light) <= DARK) return
      const key = JSON.stringify([lamp, grid])
      if (this.footprints[i]?.key !== key) {
        this.footprints[i] = { key, footprint: footprintOf(lamp, grid) }
      }
      addLight(this.field, columns, this.footprints[i].footprint, light)
    })
    develop(this.field, this.image.data)
    smallCtx.putImageData(this.image, 0, 0)

    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(this.small, 0, 0, columns * cell, rows * cell)
    for (const lamp of lamps) {
      if (Math.max(...lamp.light) > DARK) drawLens(ctx, lamp)
    }
  }
}

const css = (light: Light, alpha = 1) =>
  `rgba(${light.map(toScreen).join(",")},${alpha})`

/** Sharp, and over the pools: the colour of a lens is its own. */
function drawLens(
  ctx: CanvasRenderingContext2D,
  { position: { x, y }, radius, light }: DrawnLamp,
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
