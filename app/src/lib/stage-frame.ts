import { positionOf, targetsOf, type Point } from "@/lib/stage-light"
import type { DMXFixture, StageArea } from "@/lib/types"

/** A part of the theatre seen from above, in metres. */
export interface StageFrame {
  x: number
  y: number
  width: number
  height: number
}

/** Room around the fixtures for their icons, light and names. */
const FRAME_MARGIN = 1.2
/** Never closer than this: one fixture alone must not fill the view. */
const MIN_FRAME_SIZE = 4

const pointsOf = (fixtures: DMXFixture[]): Point[] =>
  fixtures.flatMap((f) => [positionOf(f), ...targetsOf(f)])

/** The smallest frame that holds another one and some points. */
function around(frame: StageFrame | null, points: Point[]): StageFrame {
  const xs = points.map(({ x }) => x)
  const ys = points.map(({ y }) => y)
  if (frame) {
    xs.push(frame.x, frame.x + frame.width)
    ys.push(frame.y, frame.y + frame.height)
  }
  const [x, y] = [Math.min(...xs), Math.min(...ys)]
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

/** Room on every side. */
export const grown = (frame: StageFrame, margin: number): StageFrame => ({
  x: frame.x - margin,
  y: frame.y - margin,
  width: frame.width + 2 * margin,
  height: frame.height + 2 * margin,
})

/**
 * The stage and the room around it, and whatever is further: nothing can be
 * lost out of the view.
 */
export function wholeFrame(
  { width, depth, wings, house }: StageArea,
  fixtures: DMXFixture[],
  others: Point[] = [],
): StageFrame {
  const area = {
    x: -width / 2 - wings,
    y: -depth - wings,
    width: width + 2 * wings,
    height: depth + wings + house,
  }
  const isOutside = ({ x, y }: Point) =>
    x < area.x ||
    x > area.x + area.width ||
    y < area.y ||
    y > area.y + area.height
  const outside = [...pointsOf(fixtures), ...others].filter(isOutside)
  return outside.length === 0 ? area : around(area, grownPoints(outside))
}

const grownPoints = (points: Point[]) =>
  points.flatMap(({ x, y }) => [
    { x: x - 0.5, y: y - 0.5 },
    { x: x + 0.5, y: y + 0.5 },
  ])

/** The part where the fixtures and their light are, with a margin. */
export function contentFrame(
  stage: StageArea,
  fixtures: DMXFixture[],
): StageFrame {
  if (fixtures.length === 0) return wholeFrame(stage, [])
  return grown(around(null, pointsOf(fixtures)), FRAME_MARGIN)
}

/** The frame grown around its centre to the shape of the view. */
export function fitFrame(frame: StageFrame, ratio: number): StageFrame {
  const width = Math.max(
    frame.width,
    frame.height * ratio,
    MIN_FRAME_SIZE * ratio,
  )
  const height = width / ratio
  return {
    x: frame.x + (frame.width - width) / 2,
    y: frame.y + (frame.height - height) / 2,
    width,
    height,
  }
}
