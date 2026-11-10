// In memory, media paths are always absolute: playback and display never have
// to know where the project is. They are converted only when the `.theatre`
// file is read or written, by the two functions below.

const SEPARATORS = /[\\/]/

export const isAbsolutePath = (path: string) =>
  /^[a-zA-Z]:[\\/]/.test(path) || /^[\\/]/.test(path)

const isWindowsPath = (path: string) =>
  path.includes("\\") || /^[a-zA-Z]:/.test(path)

/** Segments forming the root once split: `C:`, `/`, or `\\server\share`. */
const rootLength = (path: string) => (/^[\\/]{2}/.test(path) ? 4 : 1)

/**
 * The path to store in the file, with `/` so it works on any system. A file on
 * another drive or share cannot be expressed relatively and stays absolute.
 */
export function toRelativeMediaPath(projectPath: string, mediaPath: string) {
  if (!isAbsolutePath(mediaPath)) return mediaPath

  const same = isWindowsPath(projectPath)
    ? (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
    : (a: string, b: string) => a === b

  const folder = projectPath.split(SEPARATORS).slice(0, -1)
  const target = mediaPath.split(SEPARATORS)
  const root = rootLength(projectPath)

  const sameRoot =
    rootLength(mediaPath) === root &&
    folder.length >= root &&
    target.length > root &&
    folder.slice(0, root).every((segment, i) => same(segment, target[i]))
  if (!sameRoot) return mediaPath

  let common = root
  while (
    common < folder.length &&
    common < target.length - 1 &&
    same(folder[common], target[common])
  ) {
    common++
  }

  return [
    ...Array<string>(folder.length - common).fill(".."),
    ...target.slice(common),
  ].join("/")
}

/** The absolute path of a media stored as `url` in the given project file. */
export function toAbsoluteMediaPath(projectPath: string, url: string) {
  if (!url || isAbsolutePath(url)) return url

  const separator = projectPath.includes("\\") ? "\\" : "/"
  const root = rootLength(projectPath)
  const segments = projectPath.split(SEPARATORS).slice(0, -1)

  for (const segment of url.split(SEPARATORS)) {
    if (segment === "" || segment === ".") continue
    if (segment !== "..") segments.push(segment)
    else if (segments.length > root) segments.pop()
  }
  return segments.join(separator)
}
