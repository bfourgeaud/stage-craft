import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { Slider } from "@/components/ui/slider"
import { getFixtureIntensityChannels } from "@/lib/dmx-utils"
import { useDMXStore } from "@/lib/stores/dmx-store"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { ActiveProcess, MediaAsset, SceneNode } from "@/lib/types"
import { cn } from "@/lib/utils"
import { invoke } from "@tauri-apps/api/core"
import { format } from "date-fns"
import {
  ChevronRight,
  Circle,
  Clock,
  Hand,
  Image as ImageIcon,
  Layers,
  Lightbulb,
  Music,
  Palette,
  Pause,
  Play,
  SkipForward,
  Square,
  Theater,
  Video,
  Volume2,
  Zap,
} from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { BaseNode } from "../nodes/base-node"
import { ButtonGroup } from "../ui/button-group"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs"
import { StageOverview } from "./stage-overview"

export function LiveMode() {
  const project = useProjectStore((s) => s.project)
  const { universe, blackout, isBlackout, setChannel } = useDMXStore()
  const {
    isLive,
    isPlaying,
    isPaused,
    currentSceneId,
    currentNodeId,
    executionStack,
    activeProcesses,
    waitingFor,
    awaitingTrigger,
    masterVolume,
    setMasterVolume,
    goLive,
    quit,
    play,
    pause,
    resume,
    stop,
    triggerNext,
  } = usePlaybackStore()

  const [masterIntensity, setMasterIntensity] = useState(100)

  const currentScene = project?.scenes.find((s) => s.id === currentSceneId)
  const currentNode = currentScene?.nodes.find((n) => n.id === currentNodeId)

  const playFirstScene = () => {
    const firstSceneId = project?.scenes.at(0)?.id
    firstSceneId && play(firstSceneId)
  }

  const masterChannels = useMemo(
    () =>
      project?.fixtures.flatMap((fixture) =>
        getFixtureIntensityChannels(fixture).map(
          (channel) => fixture.startChannel + channel.offset,
        ),
      ) ?? [],
    [project?.fixtures],
  )

  // The master is applied by the Rust output thread, as a last stage just
  // before sending: it never touches the universe or a running fade.
  useEffect(() => {
    invoke("set_dmx_master", {
      percent: masterIntensity,
      channels: masterChannels,
    })
  }, [masterIntensity, masterChannels])

  // The fader only exists in this view and starts at 100% when it comes back.
  useEffect(
    () => () => {
      invoke("set_dmx_master", { percent: 100, channels: [] })
    },
    [],
  )

  const handleMasterVolumeChange = (value: number) => {
    setMasterVolume(value)
  }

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
        return <Hand className="h-4 w-4 text-node-trigger" />
      case "audio":
        return <Music className="h-4 w-4 text-node-audio" />
      case "video": {
        const mode = (node.data as any)?.mode
        if (mode === "image")
          return <ImageIcon className="h-4 w-4 text-node-video" />
        if (mode === "color")
          return <Palette className="h-4 w-4 text-node-video" />
        return <Video className="h-4 w-4 text-node-video" />
      }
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
            <div className="flex items-center gap-2">
              <ButtonGroup>
                <ButtonGroup>
                  <Button
                    size="lg"
                    variant={"outline"}
                    onClick={isLive ? quit : goLive}
                  >
                    <Circle className={isLive ? "fill-destructive" : ""} />
                    Go Live
                  </Button>
                </ButtonGroup>

                <ButtonGroup>
                  <Button
                    size="lg"
                    variant="outline"
                    onClick={
                      !isPlaying ? playFirstScene : isPaused ? resume : pause
                    }
                    disabled={!isLive}
                  >
                    {isPaused || !isPlaying ? (
                      <>
                        <Play />
                        Play
                      </>
                    ) : (
                      <>
                        <Pause />
                        Pause
                      </>
                    )}
                  </Button>
                  <Button
                    size="lg"
                    variant={"outline"}
                    onClick={stop}
                    disabled={!isLive || !isPlaying}
                  >
                    <Square />
                    Stop
                  </Button>
                  <Button
                    size="lg"
                    variant={"outline"}
                    onClick={triggerNext}
                    className="animate-pulse"
                    disabled={!awaitingTrigger || isPaused}
                  >
                    <SkipForward className="h-5 w-5 mr-2" />
                    Next
                  </Button>
                </ButtonGroup>
              </ButtonGroup>
            </div>
          </div>

          <div className="flex items-center gap-4">
            {/* Blackout Button */}
            <Button
              variant={isBlackout ? "destructive" : "outline"}
              size="lg"
              onClick={() => blackout()}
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
          <div className="max-w-6xl mx-auto flex items-center gap-6 justify-between">
            {/* Current Scene */}
            <div className="flex flex-col items-start gap-2">
              <Badge
                variant="secondary"
                className="bg-primary/20 text-primary font-medium"
              >
                {currentScene?.name || "—"}
              </Badge>
              <div className="flex items-center gap-2 bg-card px-3 py-1.5 rounded-md border">
                {getNodeIcon(currentNode)}
                <span className="text-sm font-medium">
                  {currentNode?.data.label || "—"}
                </span>
              </div>
            </div>

            <div className="grow flex flex-col items-center justify-center">
              <div className="px-4 py-2">
                {currentNode?.data.type === "trigger" && (
                  <p className="text-2xl">{currentNode.data.helpText}</p>
                )}
              </div>
              {/* Waiting Status */}
              {waitingFor.type && (
                <div className="flex items-center gap-3">
                  {waitingFor.type === "manual" ? (
                    <div className="flex items-center gap-2 bg-node-condition/20 text-node-condition px-4 py-2 rounded-md animate-pulse">
                      <Hand className="h-4 w-4" />
                      <span className="font-medium">
                        Press &gt; or click Next
                      </span>
                    </div>
                  ) : waitingFor.type === "time" ? (
                    <div className="flex items-center gap-3 bg-node-delay/20 px-4 py-2 rounded-md min-w-50">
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
                            waitingFor.totalMs
                              ? 100 -
                                ((waitingFor.remainingMs ?? 0) /
                                  waitingFor.totalMs) *
                                  100
                              : 0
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
          </div>
        </div>
      )}

      <div className="flex-1 overflow-auto custom-scrollbar p-6">
        <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="grid gap-6 lg:order-last">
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
                    onValueChange={([v]) => setMasterIntensity(v)}
                    max={100}
                    step={1}
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex justify-between">
                    <Label>Master Volume</Label>
                    <span className="text-sm text-muted-foreground">
                      {masterVolume}%
                    </span>
                  </div>
                  <Slider
                    value={[masterVolume]}
                    onValueChange={([v]) => handleMasterVolumeChange(v)}
                    max={100}
                    step={1}
                  />
                </div>

                {/* Quick Fixture Controls */}
                <div className="space-y-3">
                  <Label>Quick Fixture Controls</Label>
                  {project?.fixtures.map((fixture) => {
                    const intensityChannels =
                      getFixtureIntensityChannels(fixture)
                    const intensityChannel = intensityChannels.find(
                      (c) => c.type === "intensity",
                    )

                    // Do not update individual channels if no intensity channel
                    if (!intensityChannel) return null

                    const value =
                      universe[
                        fixture.startChannel + intensityChannel.offset - 1
                      ]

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
                      <MediaPreviewItem key={asset.id} asset={asset} />
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Stage Overview - Read Only */}
          <Tabs defaultValue="scenes" className="lg:col-span-2">
            <Card>
              <CardHeader className="pb-3">
                <TabsList>
                  <TabsTrigger value="scenes">
                    <Layers className="h-5 w-5" />
                    Quick Scene
                  </TabsTrigger>
                  <TabsTrigger value="nodes">
                    <Square className="h-5 w-5" />
                    Node View
                  </TabsTrigger>
                  <TabsTrigger value="stage">
                    <Theater className="h-5 w-5" />
                    Stage View
                  </TabsTrigger>
                </TabsList>
              </CardHeader>
              <CardContent>
                <TabsContent value="stage">
                  <StageOverview readOnly />
                </TabsContent>
                <TabsContent value="nodes">
                  <NodeView processes={activeProcesses} readOnly />
                </TabsContent>
                <TabsContent value="scenes">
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
                          play(scene.id)
                        }}
                        disabled={!isLive}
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
                </TabsContent>
              </CardContent>
            </Card>
          </Tabs>
        </div>
      </div>
    </div>
  )
}

interface MediaPreviewItemProps {
  asset: MediaAsset
}

function MediaPreviewItem({ asset }: MediaPreviewItemProps) {
  const {
    activeProcesses,
    playMedia,
    pauseMedia,
    resumeMedia,
    stopMedia,
    setMediaVolume,
  } = usePlaybackStore()

  const activeProcess = useMemo(() => {
    return activeProcesses.find((p) => p.mediaId === asset.id)
  }, [activeProcesses, asset.id])

  const isActive = !!activeProcess
  const isPaused = activeProcess?.isPaused ?? false

  return (
    <div
      className={cn(
        "flex flex-col p-2 rounded-md transition-colors",
        isActive
          ? isPaused
            ? "bg-yellow-500/10 border border-yellow-500/30"
            : "bg-accent/10 border border-accent/30"
          : "bg-muted/30",
      )}
    >
      <div className="flex items-center gap-3">
        <div
          className={cn(
            "w-8 h-8 rounded-full flex items-center justify-center shrink-0",
            isActive
              ? isPaused
                ? "bg-yellow-500/20"
                : "bg-accent/20"
              : "bg-muted",
          )}
        >
          {asset.type === "audio" ? (
            <Music
              className={cn(
                "h-4 w-4",
                isActive
                  ? isPaused
                    ? "text-yellow-500"
                    : "text-accent"
                  : "text-muted-foreground",
              )}
            />
          ) : asset.type === "image" ? (
            <ImageIcon
              className={cn(
                "h-4 w-4",
                isActive ? "text-accent" : "text-muted-foreground",
              )}
            />
          ) : (
            <Video
              className={cn(
                "h-4 w-4",
                isActive
                  ? isPaused
                    ? "text-yellow-500"
                    : "text-accent"
                  : "text-muted-foreground",
              )}
            />
          )}
        </div>

        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium truncate">{asset.name}</p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {asset.type === "image" ? (
            <div className="flex items-center gap-2">
              {isActive && (
                <Badge
                  variant="secondary"
                  className="bg-accent/20 text-accent text-xs"
                >
                  Showing
                </Badge>
              )}
              <Button
                variant={isActive ? "secondary" : "ghost"}
                size="sm"
                className="h-7 px-2 text-xs gap-1"
                onClick={() => (isActive ? stopMedia(asset) : playMedia(asset))}
                title="Show image on screen"
              >
                {isActive ? (
                  <Square className="h-3 w-3" />
                ) : (
                  <Play className="h-3 w-3" />
                )}
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-1">
              {isActive && (
                <Badge
                  variant="secondary"
                  className={cn(
                    "text-xs mr-1",
                    isPaused
                      ? "bg-yellow-500/20 text-yellow-500"
                      : "bg-accent/20 text-accent",
                  )}
                >
                  {isPaused ? "Paused" : "Playing"}
                </Badge>
              )}

              {isActive ? (
                <>
                  {isPaused ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      onClick={() => resumeMedia(asset)}
                      title="Resume"
                    >
                      <Play className="h-3.5 w-3.5" />
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      onClick={() => pauseMedia(asset)}
                      title="Pause"
                    >
                      <Pause className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-destructive hover:text-destructive"
                    onClick={() => stopMedia(asset)}
                    title="Stop"
                  >
                    <Square className="h-3.5 w-3.5" />
                  </Button>
                </>
              ) : (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => playMedia(asset)}
                  title="Play on the fly"
                >
                  <Play className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Relative Volume Slider for Active Audio and Video */}
      {isActive && (asset.type === "audio" || asset.type === "video") && (
        <div className="w-full mt-2 pt-2 border-t border-border/40 flex items-center gap-2">
          <Volume2 className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          <Slider
            value={[Math.round((activeProcess?.volume ?? 1) * 100)]}
            onValueChange={([val]) => {
              setMediaVolume(asset.id, val / 100)
            }}
            max={100}
            step={1}
            className="flex-1"
          />
          <span className="text-xs font-mono text-muted-foreground w-8 text-right shrink-0">
            {Math.round((activeProcess?.volume ?? 1) * 100)}%
          </span>
        </div>
      )}
    </div>
  )
}

function NodeView({
  readOnly,
  processes,
}: {
  readOnly?: boolean
  processes?: ActiveProcess[]
}) {
  const allNodes = useProjectStore
    .getState()
    .project?.scenes.flatMap((s) => s.nodes)
  return (
    <div className="h-full flex items-start gap-4 flex-wrap">
      {processes?.map((p, idx) => {
        const nodeData = allNodes?.find((n) => n.id === p.nodeId)
        if (!nodeData) return null
        return (
          <BaseNode
            key={`${p.nodeId}-${idx}`}
            data={nodeData.data}
            subLabel={format(p.startTime, "HH:mm:ss")}
            selected={true}
            readOnly
          />
        )
      })}
    </div>
  )
}
