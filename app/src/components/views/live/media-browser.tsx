import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type {
  AudioData,
  MediaAsset,
  MediaAssetType,
  Scene,
  VideoData,
} from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  Clapperboard,
  Image as ImageIcon,
  Music,
  Play,
  Search,
  Square,
  Video,
} from "lucide-react"
import { useMemo, useState } from "react"
import { FillScrollArea } from "./fill-scroll-area"
import type { LiveInfo } from "./use-live-status"

type MediaTab = "scene" | MediaAssetType

const TYPE_ICONS: Record<MediaAssetType, typeof Music> = {
  audio: Music,
  video: Video,
  image: ImageIcon,
}

/** Media used by the cues of a scene, in the order of the scene. */
function mediaOfScene(scene: Scene | undefined, assets: MediaAsset[]) {
  const ids = new Set(
    (scene?.nodes ?? [])
      .filter((n) => n.type === "audio" || n.type === "video")
      .map((n) => (n.data as AudioData | VideoData).assetId)
      .filter((id): id is string => !!id),
  )
  return assets.filter((a) => ids.has(a.id))
}

/**
 * Every media of the show, to play one by hand when something went wrong.
 * "In this scene" shows the media of the scene playing (or about to).
 */
// Same empty list at every render, so the lists below are not rebuilt for nothing.
const NO_ASSETS: MediaAsset[] = []
const NO_SCENES: Scene[] = []

export function MediaBrowser({ info }: { info: LiveInfo }) {
  const assets = useProjectStore((s) => s.project?.mediaAssets) ?? NO_ASSETS
  const scenes = useProjectStore((s) => s.project?.scenes) ?? NO_SCENES
  const [query, setQuery] = useState("")

  const { go } = info
  const sceneOfInterest =
    info.scene ??
    (go.kind === "scene" ? scenes.find((s) => s.id === go.sceneId) : undefined)

  const lists = useMemo(() => {
    const words = query.trim().toLowerCase()
    const matches = (a: MediaAsset) =>
      !words || a.name.toLowerCase().includes(words)
    const byType = (type: MediaAssetType) =>
      assets.filter((a) => a.type === type && matches(a))
    return {
      scene: mediaOfScene(sceneOfInterest, assets).filter(matches),
      audio: byType("audio"),
      video: byType("video"),
      image: byType("image"),
    } satisfies Record<MediaTab, MediaAsset[]>
  }, [assets, query, sceneOfInterest])

  const tabs: { value: MediaTab; label: string; icon: typeof Music }[] = [
    { value: "scene", label: "This scene", icon: Clapperboard },
    { value: "audio", label: "Sounds", icon: Music },
    { value: "video", label: "Videos", icon: Video },
    { value: "image", label: "Images", icon: ImageIcon },
  ]

  return (
    <Card className="min-h-0 flex-1 gap-0 py-0">
      <Tabs defaultValue="scene" className="min-h-0 flex-1 gap-0">
        <div className="@container/media flex flex-wrap items-center gap-2 border-b px-3 py-2">
          <TabsList>
            {tabs.map(({ value, label, icon: Icon }) => (
              <TabsTrigger key={value} value={value} title={label}>
                <Icon />
                {/* Icons and counts only in a narrow card. */}
                <span className="@max-[40rem]/media:sr-only">{label}</span>
                <Badge
                  variant="secondary"
                  className="ml-1 h-4 px-1 text-[10px]"
                >
                  {lists[value].length}
                </Badge>
              </TabsTrigger>
            ))}
          </TabsList>
          {/* Shrinks before wrapping: a second header line costs list space. */}
          <div className="relative ml-auto min-w-32 flex-1 basis-32 sm:max-w-56">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a media"
              className="h-8 pl-8"
            />
          </div>
        </div>

        {tabs.map(({ value }) => (
          <TabsContent key={value} value={value} className="relative min-h-0">
            <FillScrollArea>
              <div className="@container grid gap-1.5 p-3">
                {lists[value].map((asset) => (
                  <MediaRow key={asset.id} asset={asset} />
                ))}
                {lists[value].length === 0 && (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    {query
                      ? "No media matches this search."
                      : value === "scene"
                        ? "This scene plays no media."
                        : "No media of this kind in the project."}
                  </p>
                )}
              </div>
            </FillScrollArea>
          </TabsContent>
        ))}
      </Tabs>
    </Card>
  )
}

/** One media: play it by hand, or stop it. The rest is in Now playing. */
function MediaRow({ asset }: { asset: MediaAsset }) {
  const process = usePlaybackStore((s) =>
    s.activeProcesses.find((p) => p.mediaId === asset.id),
  )
  const { playMedia, stopMedia } = usePlaybackStore.getState()
  const Icon = TYPE_ICONS[asset.type]
  const isActive = !!process

  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-md border px-3 py-1.5",
        isActive
          ? "border-accent/40 bg-accent/10"
          : "border-transparent bg-muted/30",
      )}
    >
      <Icon
        className={cn(
          "size-4 shrink-0",
          isActive ? "text-accent" : "text-muted-foreground",
        )}
      />
      <span className="min-w-0 flex-1 truncate text-sm font-medium">
        {asset.name}
      </span>
      {isActive && (
        <Badge variant="secondary" className="bg-accent/20 text-accent">
          {process.isPaused
            ? "Paused"
            : asset.type === "image"
              ? "On screen"
              : "Playing"}
        </Badge>
      )}
      {isActive ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => void stopMedia(asset)}
          title="Stop now"
        >
          <Square />
          Stop
        </Button>
      ) : (
        <Button
          size="sm"
          variant="outline"
          onClick={() => void playMedia(asset)}
          title={asset.type === "image" ? "Show on the screen" : "Play now"}
        >
          <Play />
          {asset.type === "image" ? "Show" : "Play"}
        </Button>
      )}
    </div>
  )
}
