import { Events } from "@/lib/constants"
import type { ImagesPreloaded, PreloadImagesRequest } from "@/lib/live-media"
import { MediaAsset } from "@/lib/types"
import { mediaSrc } from "@/lib/media-src"
import { emit, listen } from "@tauri-apps/api/event"
import { AnimatePresence, motion, Variants } from "framer-motion"
import { Ref, useEffect, useRef, useState } from "react"

export type ProjectionItem = MediaAsset | { type: "color"; value: string }

export interface ShowMediaEvent {
  asset: ProjectionItem
  fadeIn?: number
  loop?: boolean
  volume?: number
  /** Identifies the cue; sent back in `media-ended`. */
  timestamp?: number
}

export interface MediaEndedEvent {
  playId: number
}

/** Where the video is, sent twice a second while it plays. */
export interface MediaProgressEvent {
  playId: number
  positionMs: number
  durationMs: number | null
  paused: boolean
}

/** Payload of `stop-media`; Rust and older calls send none. */
export interface StopMediaEvent {
  /** Seconds of fade to black; a cut without it. */
  fadeOut?: number
}

interface FadeTimes {
  fadeIn?: number
  fadeOut?: number
}

// Images decoded in advance, kept for as long as the window lives (the live).
const readyImages = new Map<string, HTMLImageElement>()
const IMAGE_WAIT_LIMIT_MS = 10_000

const prepareImage = async (src: string) => {
  if (readyImages.has(src)) return
  const image = new Image()
  image.src = src
  await image.decode()
  readyImages.set(src, image)
}

export const Projection = () => {
  const [currentMedia, setCurrentMedia] = useState<ShowMediaEvent | null>({
    asset: { type: "color", value: "black" },
  })

  const [exitFade, setExitFade] = useState(0)
  const videoRef = useRef<HTMLVideoElement>(null)
  // A newer cue wins over an image that is still being decoded.
  const showRequest = useRef(0)

  useEffect(() => {
    const setupListeners = async () => {
      // 1. SHOW / CHANGE MEDIA
      const unlistenShow = await listen<ShowMediaEvent>(
        Events.SHOW_MEDIA,
        async (event) => {
          const payload = event.payload
          const request = ++showRequest.current
          if (payload.asset.type === "image") {
            // The previous picture stays on screen until this one can be drawn:
            // no black frame while a file loads, and the fade starts on time.
            await Promise.race([
              prepareImage(convertUrl(payload.asset.url)).catch(() => {}),
              new Promise((resolve) =>
                setTimeout(resolve, IMAGE_WAIT_LIMIT_MS),
              ),
            ])
            if (request !== showRequest.current) return
          }
          // A new cue replaces the previous one at once.
          setExitFade(0)
          setCurrentMedia(payload)
        },
      )

      const unlistenPreload = await listen<PreloadImagesRequest>(
        Events.PRELOAD_IMAGES,
        async ({ payload: { requestId, paths } }) => {
          const failed: string[] = []
          // One at a time: decoding them all at once would spike the memory.
          for (const path of paths) {
            await prepareImage(convertUrl(path)).catch(() => failed.push(path))
          }
          emit(Events.IMAGES_PRELOADED, {
            requestId,
            failed,
          } satisfies ImagesPreloaded)
        },
      )

      // 2. PAUSE
      const unlistenPause = await listen(Events.PAUSE_MEDIA, () => {
        videoRef.current?.pause()
      })

      // 3. RESUME / START
      const unlistenResume = await listen(Events.PLAY_MEDIA, () => {
        videoRef.current?.play()
      })

      // 4. STOP
      const unlistenStop = await listen<StopMediaEvent | null>(
        Events.STOP_MEDIA,
        ({ payload }) => {
          showRequest.current++
          // Fade to black when asked (Fade out button), cut otherwise.
          setExitFade(Math.max(0, Number(payload?.fadeOut) || 0))
          setCurrentMedia(null)
        },
      )

      // 5. SET VOLUME
      const unlistenVolume = await listen<{ volume?: unknown } | null>(
        Events.SET_MEDIA_VOLUME,
        (event) => {
          if (videoRef.current && typeof event.payload?.volume === "number") {
            videoRef.current.volume = Math.max(
              0,
              Math.min(1, event.payload.volume),
            )
          }
        },
      )

      // Only now can the main window talk to us: an event sent earlier is lost.
      emit(Events.PROJECTION_READY)

      // Nettoyage de tous les listeners
      return () => {
        unlistenShow()
        unlistenPreload()
        unlistenPause()
        unlistenResume()
        unlistenStop()
        unlistenVolume()
      }
    }

    const cleanup = setupListeners()

    return () => {
      cleanup.then((f) => f?.())
    }
  }, [])

  const variants: Variants = {
    enter: ({ fadeIn }: FadeTimes) => ({
      opacity: 1,
      transition: { duration: fadeIn ?? 0, ease: "linear" },
    }),
    exit: ({ fadeOut }: FadeTimes) => ({
      opacity: 0,
      transition: { duration: fadeOut ?? 0, ease: "linear" },
    }),
  }

  return (
    <div className="relative h-svh w-full overflow-hidden bg-black">
      {/* `custom` reaches the media leaving, which no longer gets props. */}
      <AnimatePresence custom={{ fadeOut: exitFade } satisfies FadeTimes}>
        {currentMedia && (
          <motion.div
            key={
              currentMedia.timestamp
                ? `${currentMedia.asset.type === "color" ? currentMedia.asset.value : currentMedia.asset.id}-${currentMedia.timestamp}`
                : currentMedia.asset.type === "color"
                  ? currentMedia.asset.value
                  : currentMedia.asset.id
            }
            custom={{ fadeIn: currentMedia.fadeIn } satisfies FadeTimes}
            initial={{ opacity: 0 }}
            animate="enter"
            exit="exit"
            variants={variants}
            className="absolute inset-0 size-full"
          >
            <MediaItem
              currentMedia={currentMedia}
              ref={videoRef}
              onEnded={() => {
                setCurrentMedia(null)
                // The main window lists the video as playing until told.
                if (currentMedia.timestamp !== undefined) {
                  emit(Events.MEDIA_ENDED, {
                    playId: currentMedia.timestamp,
                  } satisfies MediaEndedEvent)
                }
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function MediaItem({
  currentMedia: { asset: media, loop = false, volume = 0, timestamp },
  onEnded,
  ref,
}: {
  currentMedia: ShowMediaEvent
  onEnded?: () => void
  ref: Ref<HTMLVideoElement | null>
}) {
  const lastProgress = useRef(0)
  /** Tells the main window where the video is (progress bar of Now playing). */
  const reportProgress = (video: HTMLVideoElement, now: boolean) => {
    if (timestamp === undefined) return
    const time = Date.now()
    if (!now && time - lastProgress.current < PROGRESS_INTERVAL_MS) return
    lastProgress.current = time
    emit(Events.MEDIA_PROGRESS, {
      playId: timestamp,
      positionMs: Math.round(video.currentTime * 1000),
      durationMs: Number.isFinite(video.duration)
        ? Math.round(video.duration * 1000)
        : null,
      paused: video.paused,
    } satisfies MediaProgressEvent)
  }

  useEffect(() => {
    if (ref && typeof ref === "object" && "current" in ref && ref.current) {
      // Le volume doit être compris entre 0.0 et 1.0
      ref.current.volume = volume
    }
  }, [ref, volume])

  switch (media.type) {
    case "image":
      return (
        <img
          src={convertUrl(media.url)}
          className="h-full w-full object-contain"
          alt=""
        />
      )
    case "video":
      return (
        <video
          ref={ref}
          src={convertUrl(media.url)}
          autoPlay
          muted={volume === 0}
          loop={loop}
          onEnded={() => !loop && onEnded?.()}
          onTimeUpdate={(e) => reportProgress(e.currentTarget, false)}
          onPause={(e) => reportProgress(e.currentTarget, true)}
          onPlay={(e) => reportProgress(e.currentTarget, true)}
          className="h-full w-full object-contain"
        />
      )
    case "color":
      return (
        <div
          className="h-full w-full"
          style={{ backgroundColor: media.value || "black" }}
        />
      )
    default:
      return null
  }
}

const convertUrl = mediaSrc

/** Between two `media-progress` events of a video playing. */
const PROGRESS_INTERVAL_MS = 500
