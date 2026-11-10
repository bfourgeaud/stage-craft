import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardHeader, CardTitle } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Slider } from "@/components/ui/slider"
import {
  formatTime,
  useAudioProgress,
  useVideoProgressStore,
  type AudioProgress,
} from "@/hooks/use-audio-progress"
import { forPlayback } from "@/lib/live-media"
import { mediaSrc } from "@/lib/media-src"
import {
  DEFAULT_FADE_OUT_S,
  usePlaybackStore,
} from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type {
  ActiveProcess,
  LightPresetData,
  MediaAsset,
  VideoData,
} from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  Activity,
  Image as ImageIcon,
  Lightbulb,
  Music,
  Palette,
  Pause,
  Play,
  Square,
  TrendingDown,
  Video,
  Volume2,
} from "lucide-react"
import { useState, type ReactNode } from "react"
import { StageOverview } from "../stage-overview"
import { FillScrollArea } from "./fill-scroll-area"
import { PreviewBox } from "./preview-box"

/** A projection without a media: a solid colour. */
const COLOUR_ASSET: MediaAsset = {
  id: "",
  name: "Colour",
  type: "image",
  source: "local",
  url: "",
}

/** What is on stage now (light, sounds, projection), with its controls. */
export function NowPlaying() {
  const processes = usePlaybackStore((s) => s.activeProcesses)
  const hasSound = processes.some((p) => p.type === "audio")
  const progress = useAudioProgress(hasSound)

  const light = processes.find((p) => p.type === "light-preset")
  const sounds = processes.filter((p) => p.type === "audio")
  const projection = processes.find((p) => p.type === "video")

  return (
    <Card className="min-h-0 flex-[3] gap-0 py-0">
      <CardHeader className="border-b py-2.5">
        <CardTitle className="flex items-center gap-2">
          <Activity className="size-5" />
          Now playing
        </CardTitle>
      </CardHeader>
      <div className="relative min-h-0 flex-1">
        <FillScrollArea>
          {/* Light, projection and sound side by side when the card is wide
              enough, so everything shows without scrolling. */}
          <div className="@container">
            <div className="grid gap-4 p-3 @xl:grid-cols-3">
              <Section icon={<Lightbulb />} title="Light">
                <PreviewBox title="Stage">
                  <StageOverview readOnly className="rounded-md border" />
                </PreviewBox>
                {light ? (
                  <LightRow process={light} />
                ) : (
                  <Empty>No preset played yet</Empty>
                )}
              </Section>

              <Section icon={<Video />} title="Projection">
                <PreviewBox title="Projection">
                  <ProjectionPreview process={projection} />
                </PreviewBox>
                {projection ? (
                  <ProjectionRow process={projection} />
                ) : (
                  <Empty>Black screen</Empty>
                )}
              </Section>

              <Section icon={<Music />} title="Sound">
                {sounds.length > 0 ? (
                  sounds.map((p) => (
                    <SoundRow
                      key={p.playId ?? p.nodeId}
                      process={p}
                      progress={
                        p.playId !== undefined
                          ? progress.get(p.playId)
                          : undefined
                      }
                    />
                  ))
                ) : (
                  <Empty>Silence</Empty>
                )}
              </Section>
            </div>
          </div>
        </FillScrollArea>
      </div>
    </Card>
  )
}

function Section({
  icon,
  title,
  children,
}: {
  icon: ReactNode
  title: string
  children: ReactNode
}) {
  return (
    <section className="min-w-0 space-y-2">
      <h3 className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase [&_svg]:size-3.5">
        {icon}
        {title}
      </h3>
      {children}
    </section>
  )
}

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-muted-foreground">{children}</p>
)

function useAsset(id: string | undefined) {
  return useProjectStore((s) =>
    id ? s.project?.mediaAssets.find((a) => a.id === id) : undefined,
  )
}

function LightRow({ process }: { process: ActiveProcess }) {
  const label = useProjectStore((s) => {
    const node = s.project?.scenes
      .flatMap((scene) => scene.nodes)
      .find((n) => n.id === process.nodeId)
    const presetId = (node?.data as LightPresetData | undefined)?.presetId
    return s.project?.presets.find((p) => p.id === presetId)?.label
  })
  return (
    <p className="rounded-md bg-muted/40 px-3 py-2 text-sm font-medium">
      {label ?? process.label}
    </p>
  )
}

function SoundRow({
  process,
  progress,
}: {
  process: ActiveProcess
  progress?: AudioProgress
}) {
  const asset = useAsset(process.mediaId)
  if (!asset) return null
  const duration = progress?.durationMs ?? null
  const position = progress?.positionMs ?? 0

  return (
    <MediaCard
      icon={<Music />}
      name={asset.name}
      process={process}
      asset={asset}
      canPause
      canSetVolume
    >
      <ProgressLine positionMs={position} durationMs={duration} />
    </MediaCard>
  )
}

/** Elapsed time, bar, and time left (when the length is known). */
function ProgressLine({
  positionMs,
  durationMs,
}: {
  positionMs: number
  durationMs: number | null
}) {
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
      <span>{formatTime(positionMs)}</span>
      <Progress
        value={durationMs ? Math.min(100, (positionMs / durationMs) * 100) : 0}
        className="h-1.5 flex-1"
      />
      <span>
        {durationMs ? `-${formatTime(durationMs - positionMs)}` : "--:--"}
      </span>
    </div>
  )
}

/** What the audience sees, from the media and the cue (not a live capture). */
function ProjectionPreview({ process }: { process?: ActiveProcess }) {
  const asset = useAsset(process?.mediaId)
  const colour = useCueColour(process)
  const src = asset ? mediaSrc(forPlayback(asset).url) : undefined
  // The file may be unreadable here even when the projection shows it.
  const [failedSrc, setFailedSrc] = useState<string>()

  let content: ReactNode = null
  if (asset && src === failedSrc) {
    content = (
      <span className="absolute inset-0 flex items-center justify-center px-2 text-center text-xs text-white/60">
        {asset.name}: no preview
      </span>
    )
  } else if (asset?.type === "image") {
    content = (
      <img
        src={src}
        alt=""
        onError={() => setFailedSrc(src)}
        className="size-full object-contain"
      />
    )
  } else if (asset?.type === "video") {
    // The first frame: a second player kept in sync would cost decoding
    // power during the show for a thumbnail.
    content = (
      <>
        <video
          src={`${src}#t=0.5`}
          muted
          preload="metadata"
          onError={() => setFailedSrc(src)}
          className="size-full object-contain"
        />
        <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
          <Video className="size-3" />
          Video
        </span>
      </>
    )
  } else if (colour) {
    content = <div className="size-full" style={{ backgroundColor: colour }} />
  }

  return (
    <div className="relative size-full bg-black">
      {content ?? (
        <span className="absolute inset-0 flex items-center justify-center text-xs text-white/50">
          Black screen
        </span>
      )}
    </div>
  )
}

/** The colour of a projection cue in colour mode. */
function useCueColour(process?: ActiveProcess) {
  return useProjectStore((s) => {
    if (!process || process.mediaId) return undefined
    const node = s.project?.scenes
      .flatMap((scene) => scene.nodes)
      .find((n) => n.id === process.nodeId)
    return (node?.data as VideoData | undefined)?.color
  })
}

function ProjectionRow({ process }: { process: ActiveProcess }) {
  const asset = useAsset(process.mediaId)
  const colour = useCueColour(process)
  const isVideo = asset?.type === "video"
  const icon = asset ? isVideo ? <Video /> : <ImageIcon /> : <Palette />
  const video = useVideoProgressStore((s) =>
    s.progress?.playId === process.playId ? s.progress : null,
  )

  return (
    <MediaCard
      icon={icon}
      name={asset?.name ?? `Colour ${colour ?? ""}`}
      process={process}
      asset={asset ?? COLOUR_ASSET}
      canPause={isVideo}
      canSetVolume={isVideo}
    >
      {isVideo && (
        <ProgressLine
          positionMs={video?.positionMs ?? 0}
          durationMs={video?.durationMs ?? null}
        />
      )}
    </MediaCard>
  )
}

/** One media playing: pause, fade out, stop and volume. */
function MediaCard({
  icon,
  name,
  process,
  asset,
  canPause,
  canSetVolume,
  children,
}: {
  icon: ReactNode
  name: string
  process: ActiveProcess
  asset: MediaAsset
  canPause: boolean
  canSetVolume: boolean
  children?: ReactNode
}) {
  const { pauseMedia, resumeMedia, stopMedia, fadeOutMedia, setMediaVolume } =
    usePlaybackStore.getState()
  const volume = Math.round((process.volume ?? 1) * 100)

  return (
    <div
      className={cn(
        "space-y-2 rounded-md border px-3 py-2",
        process.isPaused
          ? "border-orange-500/40 bg-orange-500/10"
          : "border-accent/30 bg-accent/5",
      )}
    >
      <div className="flex items-center gap-2">
        <span className="text-accent [&_svg]:size-4">{icon}</span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {name}
        </span>
        {process.fadingOut ? (
          <Badge variant="secondary">Fading out…</Badge>
        ) : process.isPaused ? (
          <Badge variant="secondary">Paused</Badge>
        ) : null}
      </div>

      {children}

      <div className="flex flex-wrap items-center gap-1">
        {canPause && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void (process.isPaused ? resumeMedia(asset) : pauseMedia(asset))
            }
            disabled={process.fadingOut}
          >
            {process.isPaused ? <Play /> : <Pause />}
            {process.isPaused ? "Resume" : "Pause"}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void fadeOutMedia(asset)}
          disabled={process.fadingOut}
          title={`Lower to silence (or black) in ${DEFAULT_FADE_OUT_S} s, then stop`}
        >
          <TrendingDown />
          Fade out
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="text-destructive hover:text-destructive"
          onClick={() => void stopMedia(asset)}
        >
          <Square />
          Stop
        </Button>
      </div>

      {canSetVolume && (
        <div className="flex items-center gap-2">
          <Volume2 className="size-3.5 shrink-0 text-muted-foreground" />
          <Slider
            value={[volume]}
            onValueChange={([v]) => void setMediaVolume(asset.id, v / 100)}
            max={100}
            step={1}
            className="flex-1"
            disabled={process.fadingOut}
          />
          <span className="w-9 text-right font-mono text-xs text-muted-foreground">
            {volume}%
          </span>
        </div>
      )}
    </div>
  )
}
