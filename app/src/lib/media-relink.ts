const SEPARATORS = /[\\/]/

const sameSegment = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase()

/**
 * Once one missing file has been located, guesses where another one moved to.
 * The caller must check that each returned path exists; the most likely is first.
 *
 * - Same move: `\\nas\show\Music\a.mp3` found at `D:\show\Music\a.mp3` maps
 *   `\\nas\show\Images\b.jpg` to `D:\show\Images\b.jpg`.
 * - Same folder: every file was gathered next to the located one.
 */
export function relinkCandidates(
  oldPath: string,
  newPath: string,
  otherPath: string,
): string[] {
  const newSegments = newPath.split(SEPARATORS)
  const other = otherPath.split(SEPARATORS)
  const separator = newPath.includes("\\") ? "\\" : "/"

  // What is left once the folders common to both locations are removed is
  // what actually changed: the prefix to replace.
  const oldPrefix = oldPath.split(SEPARATORS).slice(0, -1)
  const newPrefix = newSegments.slice(0, -1)
  while (
    oldPrefix.length > 0 &&
    newPrefix.length > 0 &&
    sameSegment(
      oldPrefix[oldPrefix.length - 1],
      newPrefix[newPrefix.length - 1],
    )
  ) {
    oldPrefix.pop()
    newPrefix.pop()
  }

  const candidates: string[] = []
  if (oldPrefix.every((segment, i) => sameSegment(segment, other[i] ?? ""))) {
    candidates.push(
      [...newPrefix, ...other.slice(oldPrefix.length)].join(separator),
    )
  }
  candidates.push(
    [...newSegments.slice(0, -1), other[other.length - 1]].join(separator),
  )
  return [...new Set(candidates)]
}
