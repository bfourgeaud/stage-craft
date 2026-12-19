import { positionOf, targetsOf } from "@/lib/stage-light"
import type { DMXFixture } from "@/lib/types"

/** A square of the stage, in % of its width and height (so still 16:9). */
export interface StageFrame {
  x: number
  y: number
  size: number
}

export const FULL_STAGE: StageFrame = { x: 0, y: 0, size: 100 }
/** Room around the fixtures for their icons, light and names, in % of the stage. */
const FRAME_MARGIN = 12
/** Never closer than this: one fixture alone must not fill the view. */
const MIN_FRAME_SIZE = 40

/** The part of the stage where the fixtures and their light are, with a margin. */
export function contentFrame(fixtures: DMXFixture[]): StageFrame {
  if (fixtures.length === 0) return FULL_STAGE
  const points = fixtures.flatMap((f) => [positionOf(f), ...targetsOf(f)])
  const xs = points.map(({ x }) => x)
  const ys = points.map(({ y }) => y)
  const [minX, maxX] = [Math.min(...xs), Math.max(...xs)]
  const [minY, maxY] = [Math.min(...ys), Math.max(...ys)]
  const size = Math.min(
    100,
    Math.max(
      MIN_FRAME_SIZE,
      maxX - minX + 2 * FRAME_MARGIN,
      maxY - minY + 2 * FRAME_MARGIN,
    ),
  )
  // Centred on the fixtures, without leaving the stage.
  const place = (center: number) =>
    Math.min(100 - size, Math.max(0, center - size / 2))
  return { x: place((minX + maxX) / 2), y: place((minY + maxY) / 2), size }
}
