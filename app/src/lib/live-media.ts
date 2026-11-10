import { Events } from "@/lib/constants"
import type { MediaAsset } from "@/lib/types"
import { emit, listen } from "@tauri-apps/api/event"

// Files prepared for the show (local copies), by asset id. Filled when going
// live, emptied when leaving: outside the live, the project paths are used.
let playbackPaths: Record<string, string> = {}

export const setPlaybackPaths = (paths: Record<string, string>) => {
  playbackPaths = paths
}

export const clearPlaybackPaths = () => {
  playbackPaths = {}
}

/** The asset as it must be played: from its local copy if it has one. */
export const forPlayback = (asset: MediaAsset): MediaAsset => {
  const url = playbackPaths[asset.id]
  return url ? { ...asset, url } : asset
}

export interface PreloadImagesRequest {
  requestId: string
  paths: string[]
}

export interface ImagesPreloaded {
  requestId: string
  failed: string[]
}

const IMAGE_PRELOAD_BASE_TIMEOUT_MS = 10_000
const IMAGE_PRELOAD_TIMEOUT_PER_IMAGE_MS = 3_000

/**
 * Asks the projection window to load and decode the images, so that showing
 * one is instant. Resolves with the paths that failed, or null on timeout.
 */
export async function preloadProjectionImages(paths: string[]) {
  if (paths.length === 0) return []

  const requestId = crypto.randomUUID()
  let unlisten: (() => void) | undefined
  const reply = new Promise<string[]>((resolve) => {
    listen<ImagesPreloaded>(Events.IMAGES_PRELOADED, ({ payload }) => {
      if (payload.requestId === requestId) resolve(payload.failed)
    }).then((stop) => (unlisten = stop))
  })
  const timeout = new Promise<null>((resolve) =>
    setTimeout(
      () => resolve(null),
      IMAGE_PRELOAD_BASE_TIMEOUT_MS +
        paths.length * IMAGE_PRELOAD_TIMEOUT_PER_IMAGE_MS,
    ),
  )

  try {
    await emit(Events.PRELOAD_IMAGES, {
      requestId,
      paths,
    } satisfies PreloadImagesRequest)
    return await Promise.race([reply, timeout])
  } finally {
    unlisten?.()
  }
}
