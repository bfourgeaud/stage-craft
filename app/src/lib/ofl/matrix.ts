import type { OflMatrix } from "./schema"

type Position = [x: number, y: number, z: number]

export interface Matrix {
  /** Sorted like "Pixel 2" before "Pixel 10". */
  pixels: string[]
  positions: Map<string, Position>
  groups: Map<string, string[]>
}

/** `axes`: "XYZ" goes along a row, then down the rows, then in depth. */
const byPosition = (
  positions: Matrix["positions"],
  keys: string[],
  axes: string,
) => {
  const order = [...axes].map((axis) => "XYZ".indexOf(axis)).reverse()
  return keys.toSorted((a, b) => {
    const first = positions.get(a) ?? [0, 0, 0]
    const second = positions.get(b) ?? [0, 0, 0]
    const axis = order.find((i) => first[i] !== second[i])
    return axis === undefined ? 0 : first[axis] - second[axis]
  })
}

export function readMatrix(json: OflMatrix): Matrix {
  const positions: Matrix["positions"] = new Map()
  const structure = json.pixelKeys ?? defaultKeys(json.pixelCount ?? [1, 1, 1])
  structure.forEach((rows, z) =>
    rows.forEach((row, y) =>
      row.forEach((key, x) => {
        if (key !== null) positions.set(key, [x + 1, y + 1, z + 1])
      }),
    ),
  )
  const pixels = [...positions.keys()].toSorted((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  )

  const groups: Matrix["groups"] = new Map()
  for (const [name, group] of Object.entries(json.pixelGroups ?? {})) {
    if (group === "all") {
      groups.set(name, pixels)
    } else if (Array.isArray(group)) {
      groups.set(
        name,
        group.filter((key) => positions.has(key)),
      )
    } else {
      const keys = group.name ? pixels : byPosition(positions, pixels, "XYZ")
      const names = (group.name ?? []).map((pattern) => new RegExp(pattern))
      const axes = [group.x, group.y, group.z]
      groups.set(
        name,
        keys.filter((key) => {
          const position = positions.get(key) ?? [0, 0, 0]
          return (
            names.every((pattern) => pattern.test(key)) &&
            axes.every((rules, axis) =>
              (rules ?? []).every((rule) => fulfils(rule, position[axis])),
            )
          )
        }),
      )
    }
  }
  return { pixels, positions, groups }
}

/** The pixels or groups a set of channels is repeated for, in DMX order. */
export function repeatedKeys(
  matrix: Matrix | null,
  repeatFor: string | string[],
): string[] {
  if (Array.isArray(repeatFor)) return repeatFor
  if (!matrix) return []
  if (repeatFor === "eachPixelGroup") return [...matrix.groups.keys()]
  if (repeatFor === "eachPixelABC") return matrix.pixels
  return byPosition(
    matrix.positions,
    matrix.pixels,
    repeatFor.replace("eachPixel", ""),
  )
}

function defaultKeys(count: Position): string[][][] {
  const keyOf = (position: Position) => {
    const parts = position.filter((_, axis) => count[axis] > 1)
    if (parts.length === 0) return "1"
    return parts.length === 1 ? String(parts[0]) : `(${parts.join(", ")})`
  }
  return Array.from({ length: count[2] }, (_, z) =>
    Array.from({ length: count[1] }, (_, y) =>
      Array.from({ length: count[0] }, (_, x) => keyOf([x + 1, y + 1, z + 1])),
    ),
  )
}

/** "=3", ">=2", "<=4", "even", "odd", "3n" or "3n+1" */
function fulfils(rule: string, position: number): boolean {
  const compared = /^(=|>=|<=)(\d+)$/.exec(rule)
  if (compared) {
    const value = Number(compared[2])
    if (compared[1] === "=") return position === value
    return compared[1] === ">=" ? position >= value : position <= value
  }
  const pattern = rule === "even" ? "2n" : rule === "odd" ? "2n+1" : rule
  const repeated = /^(\d+)n(?:\+(\d+))?$/.exec(pattern)
  return (
    repeated !== null &&
    position % Number(repeated[1]) === Number(repeated[2] ?? 0)
  )
}
