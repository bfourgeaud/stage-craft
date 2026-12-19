import type { Place, SetPiece, SetPieceKind } from "@/lib/types"

type Model = Pick<SetPiece, "shape" | "width" | "depth" | "height"> & {
  label: string
}

/** Usual sizes, to adjust to the real piece. Seats: height of the seat. */
export const SET_PIECE_MODELS: Record<SetPieceKind, Model> = {
  table: box("Table", 1.6, 0.8, 0.75),
  chair: box("Chair", 0.45, 0.5, 0.45),
  stool: { ...box("Stool", 0.35, 0.35, 0.45), shape: "round" },
  sofa: box("Sofa", 2, 0.9, 0.45),
  platform: box("Platform", 2, 1, 0.4),
  flat: box("Flat (scenery)", 1.2, 0.1, 2.5),
  other: box("Other", 1, 1, 1),
}

function box(
  label: string,
  width: number,
  depth: number,
  height: number,
): Model {
  return { label, shape: "rectangle", width, depth, height }
}

export function newSetPiece(
  kind: SetPieceKind,
  place: Place,
  existing: Pick<SetPiece, "name">[],
): Omit<SetPiece, "id"> {
  const { label, ...size } = SET_PIECE_MODELS[kind]
  const names = new Set(existing.map(({ name }) => name))
  const base = kind === "flat" ? "Flat" : label
  let name = base
  for (let i = 2; names.has(name); i++) name = `${base} ${i}`
  return {
    name,
    kind,
    ...size,
    x: place.x,
    y: place.y,
    rotation: 0,
    locked: false,
  }
}

/** Whether a point is over the piece, seen from above. */
export function isOver(piece: SetPiece, point: Place): boolean {
  const angle = (-piece.rotation * Math.PI) / 180
  const [dx, dy] = [point.x - piece.x, point.y - piece.y]
  const x = (dx * Math.cos(angle) - dy * Math.sin(angle)) / (piece.width / 2)
  const y = (dx * Math.sin(angle) + dy * Math.cos(angle)) / (piece.depth / 2)
  return piece.shape === "round"
    ? Math.hypot(x, y) <= 1
    : Math.abs(x) <= 1 && Math.abs(y) <= 1
}

/** The highest top under a point, `null` over the bare floor. */
export const topAt = (pieces: SetPiece[], point: Place): number | null =>
  pieces.reduce<number | null>(
    (top, piece) =>
      isOver(piece, point) ? Math.max(top ?? 0, piece.height) : top,
    null,
  )

/**
 * Height of a target dragged from one place to another: the top of the piece
 * it is dropped on, otherwise the height it had before, unless that was the
 * top of the piece it leaves.
 */
export function aimHeightAt(
  pieces: SetPiece[],
  from: Place,
  to: Place,
): number {
  const z = from.z ?? 0
  return topAt(pieces, to) ?? (z === topAt(pieces, from) ? 0 : z)
}
