import { Events } from "@/lib/constants"
import type {
  PreloadProjectionRequest,
  ProjectionPreloaded,
} from "@/lib/live-media"
import { mediaSrc as convertUrl } from "@/lib/media-src"
import {
  addLayer,
  clearLayers,
  coverLayers,
  cssEasing,
  ease,
  removeLayer,
  type Layer,
} from "@/lib/projection-layers"
import {
  describeVideoError,
  NO_PICTURE,
  probeVideo,
} from "@/lib/projection-media"
import type { MediaAsset, Transition } from "@/lib/types"
import { emit, listen } from "@tauri-apps/api/event"
import { useCallback, useEffect, useRef, useState } from "react"

export type ProjectionItem = MediaAsset | { type: "color"; value: string }

export interface ShowMediaEvent {
  asset: ProjectionItem
  /** A cut without it. */
  fadeIn?: Transition | null
  loop?: boolean
  volume?: number
  /** Identifies the cue; sent back in `media-ended`. */
  timestamp?: number
}

export interface MediaEndedEvent {
  playId: number
}

/** A media that cannot be shown: the operator must know, the public sees black. */
export interface MediaFailedEvent {
  playId: number
  name: string
  reason: string
  /** Its sound goes on: only the picture is missing. */
  stillPlaying: boolean
}

/** Where the video is, sent twice a second while it plays. */
export interface MediaProgressEvent {
  playId: number
  positionMs: number
  durationMs: number | null
  paused: boolean
}

/** Payload of `stop-media`; the emergency stop sends none. */
export interface StopMediaEvent {
  /** Fade to black; a cut without it. */
  fadeOut?: Transition | null
  /** What already fades to black goes on (start of a scene). */
  keepFades?: boolean
}

/**
 * Payload of `pause-media` and `play-media`. `byCue`: a cue or the operator on
 * this video. Without it, the whole show: its end leaves alone the videos
 * paused by a cue.
 */
export interface PauseMediaEvent {
  byCue?: boolean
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

/** A video that does not load must not hold back the cue for ever. */
const VIDEO_WAIT_LIMIT_MS = 3_000
/** Between two steps of the volume of a video during a fade. */
const VOLUME_STEP_MS = 30
/** Between two `media-progress` events of a video playing. */
const PROGRESS_INTERVAL_MS = 500

export const Projection = () => {
  const [layers, setLayers] = useState<Layer<ShowMediaEvent>[]>([])
  const lastLayerId = useRef(0)
  // A newer cue wins over an image that is still being decoded.
  const showRequest = useRef(0)

  useEffect(() => {
    const setupListeners = async () => {
      const unlistenShow = await listen<ShowMediaEvent>(
        Events.SHOW_MEDIA,
        async ({ payload }) => {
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
          const id = ++lastLayerId.current
          setLayers((all) => addLayer(all, { id, content: payload }))
        },
      )

      const unlistenPreload = await listen<PreloadProjectionRequest>(
        Events.PRELOAD_PROJECTION,
        async ({ payload: { requestId, images, videos } }) => {
          const failed: ProjectionPreloaded["failed"] = []
          // One at a time: decoding them all at once would spike the memory.
          for (const path of images) {
            await prepareImage(convertUrl(path)).catch(() =>
              failed.push({ path, reason: "the image cannot be read" }),
            )
          }
          for (const path of videos) {
            const reason = await probeVideo(convertUrl(path))
            if (reason) failed.push({ path, reason })
          }
          emit(Events.PROJECTION_PRELOADED, {
            requestId,
            failed,
          } satisfies ProjectionPreloaded)
        },
      )

      const unlistenStop = await listen<StopMediaEvent | null>(
        Events.STOP_MEDIA,
        ({ payload }) => {
          showRequest.current++
          setLayers((all) =>
            clearLayers(all, payload?.fadeOut, payload?.keepFades),
          )
        },
      )

      // Only now can the main window talk to us: an event sent earlier is lost.
      emit(Events.PROJECTION_READY)

      return () => {
        unlistenShow()
        unlistenPreload()
        unlistenStop()
      }
    }

    const cleanup = setupListeners()

    return () => {
      cleanup.then((f) => f?.())
    }
  }, [])

  const onReady = useCallback(
    (id: number, fade: ShowMediaEvent["fadeIn"]) =>
      setLayers((all) => coverLayers(all, id, fade)),
    [],
  )
  const onGone = useCallback(
    (id: number) => setLayers((all) => removeLayer(all, id)),
    [],
  )

  return (
    <div className="relative h-svh w-full overflow-hidden bg-black">
      {layers.map((layer) => (
        <ProjectionLayer
          key={layer.id}
          layer={layer}
          onReady={onReady}
          onGone={onGone}
        />
      ))}
    </div>
  )
}

/** The show goes on, on black: only the operator is told. */
const reportFailure = (
  { asset, timestamp }: ShowMediaEvent,
  reason: string,
  stillPlaying = false,
) => {
  if (timestamp === undefined || asset.type === "color") return
  emit(Events.MEDIA_FAILED, {
    playId: timestamp,
    name: asset.name,
    reason,
    stillPlaying,
  } satisfies MediaFailedEvent)
}

/** One media on the whole screen: it appears, then leaves as it is told. */
function ProjectionLayer({
  layer: { id, content: cue, leaving },
  onReady,
  onGone,
}: {
  layer: Layer<ShowMediaEvent>
  onReady: (id: number, fade: ShowMediaEvent["fadeIn"]) => void
  onGone: (id: number) => void
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const isVideo = cue.asset.type === "video"
  const [isReady, setIsReady] = useState(!isVideo)

  useEffect(() => {
    if (isReady) return
    const timer = setTimeout(() => setIsReady(true), VIDEO_WAIT_LIMIT_MS)
    return () => clearTimeout(timer)
  }, [isReady])

  useEffect(() => {
    if (!isReady) return
    fadeOpacity(boxRef.current, 1, cue.fadeIn)
    onReady(id, cue.fadeIn)
  }, [isReady, cue, id, onReady])

  useEffect(() => {
    if (!leaving) return
    if (leaving.kind === "fading") fadeOpacity(boxRef.current, 0, leaving.fade)
    const timer = setTimeout(() => onGone(id), leaving.fade.duration * 1000)
    return () => clearTimeout(timer)
  }, [leaving, id, onGone])

  return (
    // The black background hides the layer under an image that does not fill
    // the screen.
    <div
      ref={boxRef}
      className="absolute inset-0 size-full bg-black"
      style={{ opacity: 0 }}
    >
      {cue.asset.type === "video" ? (
        <ProjectionVideo
          src={convertUrl(cue.asset.url)}
          cue={cue}
          fadeOut={leaving?.fade}
          isReady={isReady}
          onReady={() => setIsReady(true)}
          onEnded={() => onGone(id)}
        />
      ) : cue.asset.type === "image" ? (
        <img
          src={convertUrl(cue.asset.url)}
          className="h-full w-full object-contain"
          alt=""
          onError={() => reportFailure(cue, "the image cannot be read")}
        />
      ) : cue.asset.type === "color" ? (
        <div
          className="h-full w-full"
          style={{ backgroundColor: cue.asset.value || "black" }}
        />
      ) : null}
    </div>
  )
}

/** From the current opacity, so that a fade interrupted by another is smooth. */
const fadeOpacity = (
  box: HTMLDivElement | null,
  to: number,
  fade: Transition | null | undefined,
) => {
  if (!box) return
  const from = getComputedStyle(box).opacity
  box.getAnimations().forEach((animation) => animation.cancel())
  box.style.opacity = String(to)
  if (!fade || fade.duration <= 0) return
  box.animate([{ opacity: from }, { opacity: String(to) }], {
    duration: fade.duration * 1000,
    easing: cssEasing(fade.easing),
  })
}

/** Plays a video. Its sound fades with the picture. */
function ProjectionVideo({
  src,
  cue,
  fadeOut,
  isReady,
  onReady,
  onEnded,
}: {
  src: string
  cue: ShowMediaEvent
  fadeOut: Transition | undefined
  isReady: boolean
  onReady: () => void
  onEnded: () => void
}) {
  const { loop = false, volume = 0, fadeIn, timestamp } = cue
  const ref = useRef<HTMLVideoElement>(null)
  const lastProgress = useRef(0)
  const isHeld = useRef(false)
  /** Volume asked by the cue, then by the sliders of the live view. */
  const asked = useRef(volume)
  /** Part of it left by the fades. */
  const gain = useRef(0)

  const applyVolume = () => {
    const video = ref.current
    if (!video) return
    const level = Math.max(0, Math.min(1, asked.current * gain.current))
    video.volume = level
    video.muted = level === 0
  }

  // Before the first frame: never heard louder than asked.
  useEffect(applyVolume, [])

  const isLeaving = !!fadeOut
  const fade = fadeOut ?? fadeIn
  useEffect(() => {
    if (!isReady) return
    const from = gain.current
    const to = isLeaving ? 0 : 1
    const start = performance.now()
    const length = (fade?.duration ?? 0) * 1000
    const step = () => {
      const t = length > 0 ? (performance.now() - start) / length : 1
      gain.current =
        t >= 1 ? to : from + (to - from) * ease(t, fade?.easing ?? "linear")
      applyVolume()
      if (t >= 1) clearInterval(timer)
    }
    const timer = setInterval(step, VOLUME_STEP_MS)
    step()
    return () => clearInterval(timer)
  }, [isReady, isLeaving, fade])

  useEffect(() => {
    const cleanups = [
      listen<PauseMediaEvent | null>(Events.PAUSE_MEDIA, ({ payload }) => {
        if (payload?.byCue) isHeld.current = true
        ref.current?.pause()
      }),
      listen<PauseMediaEvent | null>(Events.PLAY_MEDIA, ({ payload }) => {
        if (isHeld.current && !payload?.byCue) return
        isHeld.current = false
        void ref.current?.play().catch(() => {})
      }),
    ]
    return () => cleanups.forEach((cleanup) => void cleanup.then((f) => f()))
  }, [])

  useEffect(() => {
    // The sliders move the media of "Now playing", not the one leaving.
    if (isLeaving) return
    const cleanup = listen<{ volume?: unknown } | null>(
      Events.SET_MEDIA_VOLUME,
      ({ payload }) => {
        if (typeof payload?.volume !== "number") return
        asked.current = payload.volume
        applyVolume()
      },
    )
    return () => void cleanup.then((f) => f())
  }, [isLeaving])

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

  return (
    <video
      ref={ref}
      src={src}
      autoPlay
      loop={loop}
      onLoadedData={(e) => {
        if (e.currentTarget.videoWidth === 0) {
          reportFailure(cue, NO_PICTURE, true)
        }
        onReady()
      }}
      onError={(e) => {
        reportFailure(cue, describeVideoError(e.currentTarget.error?.code))
        onReady()
      }}
      onEnded={() => {
        // The main window lists the video as playing until told.
        if (timestamp !== undefined) {
          emit(Events.MEDIA_ENDED, {
            playId: timestamp,
          } satisfies MediaEndedEvent)
        }
        onEnded()
      }}
      onTimeUpdate={(e) => reportProgress(e.currentTarget, false)}
      onPause={(e) => reportProgress(e.currentTarget, true)}
      onPlay={(e) => reportProgress(e.currentTarget, true)}
      className="h-full w-full object-contain"
    />
  )
}
