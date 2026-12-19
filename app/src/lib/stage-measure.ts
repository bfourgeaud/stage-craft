import type { Place, StageArea } from "@/lib/types"

/** The stage of a new project, in metres. */
export const DEFAULT_STAGE: StageArea = {
  width: 10,
  depth: 6,
  wings: 1.5,
  house: 3,
}

/** Height of the target to light a standing actor. */
export const FACE_HEIGHT = 1.5

/** How the files up to version 5 drew the stage: always the same. */
export const MEASURED_FROM = {
  stage: { ...DEFAULT_STAGE, depth: 5.6 },
  width: 10,
  depth: (10 * 9) / 16,
  height: 4,
}

const round = (metres: number) => Math.round(metres * 100) / 100

const isPoint = (value: unknown): value is { x: number; y: number } =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Place).x === "number" &&
  typeof (value as Place).y === "number"

/** From % of the old drawing to metres. Anything else is left to the schema. */
const toPlace = (value: unknown, z?: number) =>
  isPoint(value)
    ? {
        x: round((value.x / 100 - 0.5) * MEASURED_FROM.width),
        y: round((value.y / 100 - 1) * MEASURED_FROM.depth),
        ...(z !== undefined && { z }),
      }
    : value

const CENTER = { x: 50, y: 50 }

/** Version 5 → 6: the same light at the same place, in metres. */
export function measureFixture(fixture: unknown): unknown {
  if (typeof fixture !== "object" || fixture === null) return fixture
  const { stagePosition, aim, lampAims } = fixture as Record<string, unknown>
  return {
    ...fixture,
    stagePosition: toPlace(stagePosition ?? CENTER, MEASURED_FROM.height),
    aim: toPlace(aim ?? CENTER),
    ...(Array.isArray(lampAims) && {
      lampAims: lampAims.map((point) => toPlace(point)),
    }),
  }
}

/** "1.2 m": at most two decimals, none when it is round. */
export const metres = (value: number) => `${round(value)} m`

/** As one measures on a stage: "1.2 m left, 3 m upstage". */
export function describePlace({ x, y }: Place) {
  const [side, depth] = [round(Math.abs(x)), round(Math.abs(y))]
  return [
    side === 0 ? "On centre" : `${side} m ${x < 0 ? "left" : "right"}`,
    depth === 0
      ? "at the edge"
      : `${depth} m ${y < 0 ? "upstage" : "in the house"}`,
  ].join(", ")
}
