import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { useDMXStore } from "@/lib/stores/dmx-store"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { MediaAsset, SceneNode } from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  ChevronRight,
  Clock,
  Hand,
  Lightbulb,
  Music,
  Pause,
  Play,
  SkipForward,
  Square,
  Theater,
  Video,
  Volume2,
  Zap,
} from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { StageOverview } from "./stage-overview"

export function LiveMode() {
  const project = useProjectStore((s) => s.project)
  const { universe, blackout, isBlackout, setChannel } = useDMXStore()
  const {
    isPlaying,
    isPaused,
    currentSceneId,
    currentNodeId,
    executionStack,
    waitingFor,
    play,
    pause,
    resume,
    stop,
    triggerNext,
    registerAudioElement,
    registerVideoElement,
    unregisterAudioElement,
    unregisterVideoElement,
  } = usePlaybackStore()

  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null)
  const [masterIntensity, setMasterIntensity] = useState(100)

  const audioRefs = useRef<Map<string, HTMLAudioElement>>(new Map())
  const videoRefs = useRef<Map<string, HTMLVideoElement>>(new Map())

  // Register media elements with playback store
  useEffect(() => {
    project?.mediaAssets.forEach((asset) => {
      if (asset.type === "audio" && audioRefs.current.has(asset.id)) {
        registerAudioElement(asset.id, audioRefs.current.get(asset.id)!)
      } else if (asset.type === "video" && videoRefs.current.has(asset.id)) {
        registerVideoElement(asset.id, videoRefs.current.get(asset.id)!)
      }
    })

    return () => {
      project?.mediaAssets.forEach((asset) => {
        if (asset.type === "audio") {
          unregisterAudioElement(asset.id)
        } else {
          unregisterVideoElement(asset.id)
        }
      })
    }
  }, [
    project?.mediaAssets,
    registerAudioElement,
    registerVideoElement,
    unregisterAudioElement,
    unregisterVideoElement,
  ])

  const handlePlayScene = () => {
    if (selectedSceneId) {
      play(selectedSceneId)
    }
  }

  const handleMasterIntensityChange = (value: number) => {
    setMasterIntensity(value)
    if (project) {
      project.fixtures.forEach((fixture) => {
        const intensityChannel = fixture.channels.find(
          (ch) => ch.type === "intensity",
        )
        if (intensityChannel) {
          const currentValue =
            universe[fixture.startChannel + intensityChannel.offset - 1]
          const scaledValue = Math.round(
            (currentValue / 255) * (value / 100) * 255,
          )
          setChannel(
            fixture.startChannel + intensityChannel.offset,
            scaledValue,
          )
        }
      })
    }
  }

  const currentScene = project?.scenes.find((s) => s.id === currentSceneId)
  const currentNode = currentScene?.nodes.find((n) => n.id === currentNodeId)

  const nextNodes = useMemo(
    () =>
      currentScene
        ? executionStack
            .map((nodeId) =>
              currentScene.nodes.find((node) => node.id === nodeId),
            )
            .filter(Boolean)
        : [],
    [currentScene, executionStack],
  )

  const getNodeIcon = (node: SceneNode | undefined) => {
    if (!node) return null
    switch (node.type) {
      case "light-preset":
        return <Lightbulb className="h-4 w-4 text-node-light" />
      case "trigger":
        return <Hand className="h-4 w-4 text-node-transition" />
      case "audio":
        return <Music className="h-4 w-4 text-node-audio" />
      case "video":
        return <Video className="h-4 w-4 text-node-video" />
      case "delay":
        return <Clock className="h-4 w-4 text-node-delay" />
      default:
        return <Play className="h-4 w-4 text-node-start" />
    }
  }

  return (
    <div className="h-full flex flex-col">
      {/* Transport Controls */}
      <div className="border-b border-border bg-card p-4">
        <div className="flex items-center justify-between max-w-6xl mx-auto">
          <div className="flex items-center gap-4">
            <Select
              value={selectedSceneId || ""}
              onValueChange={setSelectedSceneId}
            >
              <SelectTrigger className="w-64">
                <SelectValue placeholder="Select scene..." />
              </SelectTrigger>
              <SelectContent>
                {project?.scenes.map((scene) => (
                  <SelectItem key={scene.id} value={scene.id}>
                    {scene.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <div className="flex items-center gap-2">
              {!isPlaying ? (
                <Button
                  size="lg"
                  onClick={handlePlayScene}
                  disabled={!selectedSceneId}
                  className="bg-accent hover:bg-accent/90"
                >
                  <Play className="h-5 w-5 mr-2" />
                  Play
                </Button>
              ) : (
                <>
                  <Button
                    size="lg"
                    variant="secondary"
                    onClick={isPaused ? resume : pause}
                  >
                    {isPaused ? (
                      <>
                        <Play className="h-5 w-5 mr-2" />
                        Resume
                      </>
                    ) : (
                      <>
                        <Pause className="h-5 w-5 mr-2" />
                        Pause
                      </>
                    )}
                  </Button>
                  <Button size="lg" variant="destructive" onClick={stop}>
                    <Square className="h-5 w-5 mr-2" />
                    Stop
                  </Button>
                </>
              )}

              {/* Manual trigger button */}
              {waitingFor.type === "manual" && (
                <Button
                  size="lg"
                  onClick={triggerNext}
                  className="bg-node-condition hover:bg-node-condition/90 animate-pulse"
                >
                  <SkipForward className="h-5 w-5 mr-2" />
                  Next
                </Button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-4">
            {/* Blackout Button */}
            <Button
              variant={isBlackout ? "destructive" : "outline"}
              size="lg"
              onClick={blackout}
              className="font-bold"
            >
              <Zap className="h-5 w-5 mr-2" />
              BLACKOUT
            </Button>
          </div>
        </div>
      </div>

      {/* Playback Status Bar - only when playing */}
      {isPlaying && (
        <div className="border-b border-border bg-muted/30 px-4 py-3">
          <div className="max-w-6xl mx-auto flex items-center gap-6">
            {/* Current Scene */}
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground uppercase tracking-wider">
                Scene
              </span>
              <Badge
                variant="secondary"
                className="bg-primary/20 text-primary font-medium"
              >
                {currentScene?.name || "—"}
              </Badge>
            </div>

            {/* Current Node */}
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground uppercase tracking-wider">
                Current
              </span>
              <div className="flex items-center gap-2 bg-card px-3 py-1.5 rounded-md border">
                {getNodeIcon(currentNode)}
                <span className="text-sm font-medium">
                  {currentNode?.data.label || "—"}
                </span>
              </div>
            </div>

            {/* Next Node */}
            <div className="flex items-center gap-2">
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
              <span className="text-xs text-muted-foreground uppercase tracking-wider">
                Next
              </span>
              <div className="grid gap-2">
                {nextNodes.map((nextNode) => (
                  <div
                    key={nextNode?.id}
                    className="flex items-center gap-2 bg-card/50 px-3 py-1.5 rounded-md border border-dashed"
                  >
                    {getNodeIcon(nextNode)}
                    <span className="text-sm text-muted-foreground">
                      {nextNode?.data.label || "End"}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Waiting Status */}
            {waitingFor.type && (
              <div className="flex items-center gap-3 ml-auto">
                {waitingFor.type === "manual" ? (
                  <div className="flex items-center gap-2 bg-node-condition/20 text-node-condition px-4 py-2 rounded-md animate-pulse">
                    <Hand className="h-4 w-4" />
                    <span className="font-medium">
                      Press &gt; or click Next
                    </span>
                    <kbd className="ml-2 px-2 py-0.5 bg-background/50 rounded text-xs">
                      Space
                    </kbd>
                  </div>
                ) : waitingFor.type === "time" ? (
                  <div className="flex items-center gap-3 bg-node-delay/20 px-4 py-2 rounded-md min-w-[200px]">
                    <Clock className="h-4 w-4 text-node-delay" />
                    <div className="flex-1">
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-muted-foreground">
                          {waitingFor.label}
                        </span>
                        <span className="text-node-delay font-mono">
                          {((waitingFor.remainingMs || 0) / 1000).toFixed(1)}s
                        </span>
                      </div>
                      <Progress
                        value={
                          100 - ((waitingFor.remainingMs || 0) / 10000) * 100
                        }
                        className="h-1"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 bg-muted px-4 py-2 rounded-md">
                    {waitingFor.type === "audio-end" && (
                      <Music className="h-4 w-4" />
                    )}
                    {waitingFor.type === "video-end" && (
                      <Video className="h-4 w-4" />
                    )}
                    <span className="text-sm">{waitingFor.label}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="flex-1 overflow-auto p-6">
        <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Master Controls */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Lightbulb className="h-5 w-5" />
                Master Controls
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              {/* Master Intensity */}
              <div className="space-y-2">
                <div className="flex justify-between">
                  <Label>Master Intensity</Label>
                  <span className="text-sm text-muted-foreground">
                    {masterIntensity}%
                  </span>
                </div>
                <Slider
                  value={[masterIntensity]}
                  onValueChange={([v]) => handleMasterIntensityChange(v)}
                  max={100}
                  step={1}
                />
              </div>

              {/* Quick Fixture Controls */}
              <div className="space-y-3">
                <Label>Quick Fixture Controls</Label>
                {project?.fixtures.map((fixture) => {
                  const intensityChannel = fixture.channels.find(
                    (ch) => ch.type === "intensity",
                  )
                  const value = intensityChannel
                    ? universe[
                        fixture.startChannel + intensityChannel.offset - 1
                      ]
                    : 0

                  return (
                    <div key={fixture.id} className="flex items-center gap-3">
                      <span className="text-sm w-32 truncate">
                        {fixture.name}
                      </span>
                      <Slider
                        value={[value]}
                        onValueChange={([v]) => {
                          if (intensityChannel) {
                            setChannel(
                              fixture.startChannel + intensityChannel.offset,
                              v,
                            )
                          }
                        }}
                        max={255}
                        step={1}
                        className="flex-1"
                      />
                      <span className="text-xs text-muted-foreground w-8">
                        {value}
                      </span>
                    </div>
                  )
                })}
                {project?.fixtures.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    No fixtures configured
                  </p>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Media Playback (read-only preview) */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Volume2 className="h-5 w-5" />
                Media Playback
              </CardTitle>
            </CardHeader>
            <CardContent>
              {project?.mediaAssets.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-4">
                  No media assets. Add them in the Media page.
                </p>
              ) : (
                <div className="space-y-2">
                  {project?.mediaAssets.map((asset) => (
                    <MediaPreviewItem
                      key={asset.id}
                      asset={asset}
                      audioRef={(el) => {
                        if (el) audioRefs.current.set(asset.id, el)
                      }}
                      videoRef={(el) => {
                        if (el) videoRefs.current.set(asset.id, el)
                      }}
                    />
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Stage Overview - Read Only */}
          <Card className="lg:col-span-2">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2">
                <Theater className="h-5 w-5" />
                Stage View
              </CardTitle>
            </CardHeader>
            <CardContent>
              <StageOverview readOnly />
            </CardContent>
          </Card>

          {/* Scene Quick Access */}
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Scene Quick Access</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                {project?.scenes.map((scene, index) => (
                  <Button
                    key={scene.id}
                    variant={
                      currentSceneId === scene.id ? "default" : "outline"
                    }
                    className={cn(
                      "h-20 flex flex-col gap-1",
                      currentSceneId === scene.id && "ring-2 ring-accent",
                    )}
                    onClick={() => {
                      setSelectedSceneId(scene.id)
                      if (!isPlaying) {
                        play(scene.id)
                      }
                    }}
                  >
                    <span className="text-2xl font-bold">{index + 1}</span>
                    <span className="text-xs truncate max-w-full">
                      {scene.name}
                    </span>
                  </Button>
                ))}
                {project?.scenes.length === 0 && (
                  <p className="col-span-full text-sm text-muted-foreground text-center py-4">
                    No scenes created yet
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}

interface MediaPreviewItemProps {
  asset: MediaAsset
  audioRef: (el: HTMLAudioElement | null) => void
  videoRef: (el: HTMLVideoElement | null) => void
}

function MediaPreviewItem({
  asset,
  audioRef,
  videoRef,
}: MediaPreviewItemProps) {
  const [isPlaying, setIsPlaying] = useState(false)
  const localAudioRef = useRef<HTMLAudioElement>(null)
  const localVideoRef = useRef<HTMLVideoElement>(null)

  // Track if media is playing
  useEffect(() => {
    const el =
      asset.type === "audio" ? localAudioRef.current : localVideoRef.current
    if (!el) return

    const handlePlay = () => setIsPlaying(true)
    const handlePause = () => setIsPlaying(false)
    const handleEnded = () => setIsPlaying(false)

    el.addEventListener("play", handlePlay)
    el.addEventListener("pause", handlePause)
    el.addEventListener("ended", handleEnded)

    return () => {
      el.removeEventListener("play", handlePlay)
      el.removeEventListener("pause", handlePause)
      el.removeEventListener("ended", handleEnded)
    }
  }, [asset.type])

  return (
    <div
      className={cn(
        "flex items-center gap-3 p-2 rounded-md transition-colors",
        isPlaying ? "bg-accent/10 border border-accent/30" : "bg-muted/30",
      )}
    >
      <div
        className={cn(
          "w-8 h-8 rounded-full flex items-center justify-center",
          isPlaying ? "bg-accent/20" : "bg-muted",
        )}
      >
        {asset.type === "audio" ? (
          <Music
            className={cn(
              "h-4 w-4",
              isPlaying ? "text-accent" : "text-muted-foreground",
            )}
          />
        ) : (
          <Video
            className={cn(
              "h-4 w-4",
              isPlaying ? "text-accent" : "text-muted-foreground",
            )}
          />
        )}
      </div>

      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium truncate">{asset.name}</p>
      </div>

      {isPlaying && (
        <Badge variant="secondary" className="bg-accent/20 text-accent text-xs">
          Playing
        </Badge>
      )}

      {/* Hidden media elements */}
      {asset.type === "audio" ? (
        <audio
          ref={(el) => {
            localAudioRef.current = el
            audioRef(el)
          }}
          src={asset.url}
        />
      ) : (
        <video
          ref={(el) => {
            localVideoRef.current = el
            videoRef(el)
          }}
          src={asset.url}
          className="hidden"
        />
      )}
    </div>
  )
}
