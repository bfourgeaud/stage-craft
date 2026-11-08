import { Events } from "@/lib/constants"
import { MediaAsset } from "@/lib/types"
import { convertFileSrc } from "@tauri-apps/api/core"
import { emit, listen } from "@tauri-apps/api/event"
import { AnimatePresence, motion, Variants } from "framer-motion"
import { Ref, useEffect, useRef, useState } from "react"

export type ProjectionItem = MediaAsset | { type: "color"; value: string }

export interface ShowMediaEvent {
  asset: ProjectionItem
  fadeIn?: number
  loop?: boolean
  volume?: number
  timestamp?: number
}

export const Projection = () => {
  const [currentMedia, setCurrentMedia] = useState<ShowMediaEvent | null>({
    asset: { type: "color", value: "black" },
  })

  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const setupListeners = async () => {
      // 1. SHOW / CHANGE MEDIA
      const unlistenShow = await listen(Events.SHOW_MEDIA, (event: any) => {
        setCurrentMedia(event.payload as ShowMediaEvent)
      })

      // 2. PAUSE
      const unlistenPause = await listen(Events.PAUSE_MEDIA, () => {
        videoRef.current?.pause()
      })

      // 3. RESUME / START
      const unlistenResume = await listen(Events.PLAY_MEDIA, () => {
        videoRef.current?.play()
      })

      // 4. STOP
      const unlistenStop = await listen(Events.STOP_MEDIA, () => {
        setCurrentMedia(null)
      })

      // 5. SET VOLUME
      const unlistenVolume = await listen(Events.SET_MEDIA_VOLUME, (event: any) => {
        if (videoRef.current && typeof event.payload?.volume === "number") {
          videoRef.current.volume = Math.max(0, Math.min(1, event.payload.volume))
        }
      })

      // Nettoyage de tous les listeners
      return () => {
        unlistenShow()
        unlistenPause()
        unlistenResume()
        unlistenStop()
        unlistenVolume()
      }
    }

    const cleanup = setupListeners()

    // Signalement au main que tout est prêt
    emit(Events.PROJECTION_READY)

    return () => {
      cleanup.then((f) => f?.())
    }
  }, [])

  const variants: Variants = {
    enter: (fadeIn: number) => ({
      opacity: 1,
      transition: { duration: fadeIn, ease: "linear" },
    }),
    exit: {
      opacity: 0,
      transition: { duration: 0 }, // Stop net
    },
  }

  return (
    <div className="h-svh w-full relative bg-black overflow-hidden">
      <AnimatePresence>
        {currentMedia && (
          <motion.div
            key={
              currentMedia.timestamp
                ? `${currentMedia.asset.type === "color" ? currentMedia.asset.value : currentMedia.asset.id}-${currentMedia.timestamp}`
                : currentMedia.asset.type === "color"
                  ? currentMedia.asset.value
                  : currentMedia.asset.id
            }
            custom={currentMedia.fadeIn}
            initial={{ opacity: 0 }}
            animate="enter"
            exit="exit"
            variants={variants}
            className="absolute inset-0 size-full"
          >
            <MediaItem
              currentMedia={currentMedia}
              ref={videoRef}
              onEnded={() => setCurrentMedia(null)}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function MediaItem({
  currentMedia: { asset: media, loop = false, volume = 0 },
  onEnded,
  ref,
}: {
  currentMedia: ShowMediaEvent
  onEnded?: () => void
  ref: Ref<HTMLVideoElement | null>
}) {
  useEffect(() => {
    if (ref && typeof ref === "object" && "current" in ref && ref.current) {
      // Le volume doit être compris entre 0.0 et 1.0
      ref.current.volume = volume
    }
  }, [volume])

  switch (media.type) {
    case "image":
      return (
        <img
          src={convertUrl(media.url)}
          className="w-full h-full object-contain"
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
          className="w-full h-full object-contain"
        />
      )
    case "color":
      return (
        <div
          className="w-full h-full"
          style={{ backgroundColor: media.value || "black" }}
        />
      )
    default:
      return null
  }
}

const convertUrl = (url: string) => {
  return url.startsWith("http") || url.startsWith("data")
    ? url
    : convertFileSrc(url)
}
