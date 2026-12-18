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

export interface PreloadProjectionRequest {
  requestId: string
  images: string[]
  videos: string[]
}

export interface ProjectionPreloaded {
  requestId: string
  failed: { path: string; reason: string }[]
}

const PRELOAD_BASE_TIMEOUT_MS = 10_000
const PRELOAD_TIMEOUT_PER_IMAGE_MS = 3_000
/** Longer than `PROBE_LIMIT_MS` in `projection-media.ts`. */
const PRELOAD_TIMEOUT_PER_VIDEO_MS = 6_000

/**
 * Asks the projection window to load and decode the images, so that showing
 * one is instant, and to try the videos. Resolves with those that failed, or
 * null on timeout.
 */
export async function preloadProjection(images: string[], videos: string[]) {
  if (images.length + videos.length === 0) return []

  const requestId = crypto.randomUUID()
  let unlisten: (() => void) | undefined
  const reply = new Promise<ProjectionPreloaded["failed"]>((resolve) => {
    listen<ProjectionPreloaded>(Events.PROJECTION_PRELOADED, ({ payload }) => {
      if (payload.requestId === requestId) resolve(payload.failed)
    }).then((stop) => (unlisten = stop))
  })
  const timeout = new Promise<null>((resolve) =>
    setTimeout(
      () => resolve(null),
      PRELOAD_BASE_TIMEOUT_MS +
        images.length * PRELOAD_TIMEOUT_PER_IMAGE_MS +
        videos.length * PRELOAD_TIMEOUT_PER_VIDEO_MS,
    ),
  )

  try {
    await emit(Events.PRELOAD_PROJECTION, {
      requestId,
      images,
      videos,
    } satisfies PreloadProjectionRequest)
    return await Promise.race([reply, timeout])
  } finally {
    unlisten?.()
  }
}
