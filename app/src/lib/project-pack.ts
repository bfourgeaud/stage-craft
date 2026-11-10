import type { MediaAssetType, Project } from "@/lib/types"

const MEDIA_FOLDERS: Record<MediaAssetType, string> = {
  audio: "Media/Audio",
  video: "Media/Videos",
  image: "Media/Images",
}

export interface PackFile {
  source: string
  archivePath: string
}

export interface ProjectPack {
  /** Same project, with media paths relative to the root of the pack. */
  project: Project
  projectFileName: string
  files: PackFile[]
}

/** Keeps a name valid on every system the pack may be opened on. */
const safeFileName = (name: string) =>
  name
    // Control characters are not allowed in Windows file names.
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/[. ]+$/, "")
    .trim()

const fileNameOf = (path: string) => path.split(/[\\/]/).pop() ?? ""

/** `intro.mp3`, then `intro (2).mp3`: two folders can hold the same name. */
const uniquePath = (folder: string, name: string, taken: Set<string>) => {
  const dot = name.lastIndexOf(".")
  const stem = dot > 0 ? name.slice(0, dot) : name
  const extension = dot > 0 ? name.slice(dot) : ""

  let path = `${folder}/${name}`
  for (let n = 2; taken.has(path.toLowerCase()); n++) {
    path = `${folder}/${stem} (${n})${extension}`
  }
  taken.add(path.toLowerCase())
  return path
}

/**
 * Decides where each media goes in the pack. `missingAssetIds` keep their place
 * in the project but have no file: the receiver is asked to relink them, and
 * their original location on this computer does not leak into the pack.
 */
export function planProjectPack(
  project: Project,
  missingAssetIds: ReadonlySet<string> = new Set(),
): ProjectPack {
  const taken = new Set<string>()
  const archivePaths = new Map<string, string>()
  const files: PackFile[] = []

  const mediaAssets = project.mediaAssets.map((asset) => {
    if (asset.source !== "local") return asset

    let archivePath = archivePaths.get(asset.url)
    if (!archivePath) {
      const name = safeFileName(fileNameOf(asset.url)) || asset.id
      archivePath = uniquePath(MEDIA_FOLDERS[asset.type], name, taken)
      archivePaths.set(asset.url, archivePath)
      if (!missingAssetIds.has(asset.id)) {
        files.push({ source: asset.url, archivePath })
      }
    }
    return { ...asset, url: archivePath }
  })

  return {
    project: { ...project, mediaAssets },
    projectFileName: `${safeFileName(project.name) || "Project"}.theatre`,
    files,
  }
}
