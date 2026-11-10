import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { ActiveProcess, Scene, StartData } from "@/lib/types"
import { cn } from "@/lib/utils"
import { format } from "date-fns"
import {
  FastForward,
  LayoutGrid,
  ListOrdered,
  Square,
  Theater,
} from "lucide-react"
import { BaseNode } from "../../nodes/base-node"
import { StageOverview } from "../stage-overview"
import type { LiveInfo } from "./use-live-status"

type SceneState = "playing" | "next" | "done" | "upcoming"

function useSceneStates(info: LiveInfo) {
  const scenes = useProjectStore((s) => s.project?.scenes) ?? []
  const currentSceneId = usePlaybackStore((s) => s.currentSceneId)
  const sceneEnded = usePlaybackStore((s) => s.sceneEnded)
  const nextId = info.go.kind === "scene" ? info.go.sceneId : null
  const currentIndex = scenes.findIndex((s) => s.id === currentSceneId)

  return (scene: Scene, index: number): SceneState => {
    if (scene.id === currentSceneId && !sceneEnded) return "playing"
    if (scene.id === nextId) return "next"
    if (currentIndex >= 0 && index <= currentIndex) return "done"
    return "upcoming"
  }
}

/** The scenes of the show: running order, quick access, graph, stage. */
export function ShowPanel({ info }: { info: LiveInfo }) {
  const scenes = useProjectStore((s) => s.project?.scenes) ?? []
  const activeProcesses = usePlaybackStore((s) => s.activeProcesses)
  const requestScene = usePlaybackStore((s) => s.requestScene)
  const stateOf = useSceneStates(info)

  return (
    <Card className="min-h-0 flex-1 gap-0 py-0">
      <Tabs defaultValue="order" className="min-h-0 flex-1 gap-0">
        <div className="border-b px-3 py-2">
          <TabsList>
            <TabsTrigger value="order">
              <ListOrdered />
              Running order
            </TabsTrigger>
            <TabsTrigger value="quick">
              <LayoutGrid />
              Quick scenes
            </TabsTrigger>
            <TabsTrigger value="nodes">
              <Square />
              Cues playing
            </TabsTrigger>
            <TabsTrigger value="stage">
              <Theater />
              Stage
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="order" className="relative min-h-0">
          <ScrollArea className="absolute inset-0">
            <ol className="divide-y">
              {scenes.map((scene, index) => (
                <RunningOrderRow
                  key={scene.id}
                  scene={scene}
                  index={index}
                  state={stateOf(scene, index)}
                  onPlay={() => requestScene(scene.id)}
                />
              ))}
            </ol>
            {scenes.length === 0 && <NoScene />}
          </ScrollArea>
        </TabsContent>

        <TabsContent value="quick" className="relative min-h-0">
          <ScrollArea className="absolute inset-0">
            {/* Columns follow the width of the card, not of the window. */}
            <div className="@container p-3">
              <div className="grid grid-cols-2 gap-3 @md:grid-cols-3 @2xl:grid-cols-4 @4xl:grid-cols-6">
                {scenes.map((scene, index) => {
                  const state = stateOf(scene, index)
                  return (
                    <Button
                      key={scene.id}
                      variant={state === "playing" ? "default" : "outline"}
                      className={cn(
                        "h-auto min-h-20 flex-col gap-1 p-2 whitespace-normal",
                        state === "next" && "ring-2 ring-emerald-500",
                        state === "done" && "opacity-60",
                      )}
                      onClick={() => requestScene(scene.id)}
                    >
                      <span className="text-2xl font-bold">{index + 1}</span>
                      <span className="line-clamp-2 text-xs leading-tight">
                        {scene.name}
                      </span>
                    </Button>
                  )
                })}
              </div>
              {scenes.length === 0 && <NoScene />}
            </div>
          </ScrollArea>
        </TabsContent>

        <TabsContent value="nodes" className="relative min-h-0">
          <ScrollArea className="absolute inset-0">
            <div className="p-3">
              <CuesPlaying processes={activeProcesses} />
            </div>
          </ScrollArea>
        </TabsContent>

        <TabsContent value="stage" className="relative min-h-0">
          <ScrollArea className="absolute inset-0">
            <div className="p-3">
              <StageOverview readOnly />
            </div>
          </ScrollArea>
        </TabsContent>
      </Tabs>
    </Card>
  )
}

const STATE_BADGES: Record<
  SceneState,
  { label: string; className: string } | null
> = {
  playing: {
    label: "Playing",
    className: "bg-primary text-primary-foreground",
  },
  next: {
    label: "Next",
    className: "bg-emerald-500/20 text-emerald-600 dark:text-emerald-400",
  },
  done: { label: "Done", className: "bg-muted text-muted-foreground" },
  upcoming: null,
}

function RunningOrderRow({
  scene,
  index,
  state,
  onPlay,
}: {
  scene: Scene
  index: number
  state: SceneState
  onPlay: () => void
}) {
  const start = scene.nodes.find((n) => n.type === "start")?.data as
    | StartData
    | undefined
  const badge = STATE_BADGES[state]

  return (
    <li
      className={cn(
        "flex items-center gap-3 px-3 py-2",
        state === "playing" && "bg-primary/10",
        state === "next" && "bg-emerald-500/5",
        state === "done" && "opacity-60",
      )}
    >
      <span className="w-8 text-right font-mono text-lg font-semibold tabular-nums">
        {index + 1}
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 font-medium">
          <span className="truncate">{scene.name}</span>
          {start?.autoFollow && (
            <Badge variant="outline" className="shrink-0 gap-1 text-xs">
              <FastForward className="size-3" />
              Starts on its own
            </Badge>
          )}
        </p>
        {start?.instructions?.trim() && (
          <p className="truncate text-xs text-muted-foreground">
            {start.instructions}
          </p>
        )}
      </div>
      {badge && (
        <Badge className={cn("shrink-0", badge.className)}>{badge.label}</Badge>
      )}
      <Button
        size="sm"
        variant="ghost"
        onClick={onPlay}
        title="Play this scene now"
      >
        Play
      </Button>
    </li>
  )
}

function NoScene() {
  return (
    <p className="py-6 text-center text-sm text-muted-foreground">
      No scenes in this project yet.
    </p>
  )
}

/** The cues whose effect is on stage now, as nodes. */
function CuesPlaying({ processes }: { processes: ActiveProcess[] }) {
  const scenes = useProjectStore((s) => s.project?.scenes)
  const nodes = scenes?.flatMap((s) => s.nodes)
  if (processes.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        No cue on stage.
      </p>
    )
  }
  return (
    <div className="flex flex-wrap items-start gap-4">
      {processes.map((p) => {
        const node = nodes?.find((n) => n.id === p.nodeId)
        if (!node) return null
        return (
          <BaseNode
            key={`${p.nodeId}-${p.playId ?? p.startTime}`}
            data={node.data}
            subLabel={format(p.startTime, "HH:mm:ss")}
            selected
            readOnly
          />
        )
      })}
    </div>
  )
}
