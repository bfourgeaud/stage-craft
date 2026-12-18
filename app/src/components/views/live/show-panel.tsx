import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { Scene } from "@/lib/types"
import { cn } from "@/lib/utils"
import { FastForward, ListChecks, ListOrdered } from "lucide-react"
import { CueList } from "./cue-list"
import { FillScrollArea } from "./fill-scroll-area"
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

/** The scenes of the show: running order, and the cues of the scene. */
export function ShowPanel({ info }: { info: LiveInfo }) {
  const scenes = useProjectStore((s) => s.project?.scenes) ?? []
  const requestScene = usePlaybackStore((s) => s.requestScene)
  const stateOf = useSceneStates(info)
  const currentSceneId = usePlaybackStore((s) => s.currentSceneId)
  const sceneEnded = usePlaybackStore((s) => s.sceneEnded)
  const nextId = info.go.kind === "scene" ? info.go.sceneId : null
  // The scene playing, or the one GO starts when none plays.
  const focusId = (!sceneEnded && currentSceneId) || nextId || currentSceneId
  // The cues shown are those of the scene playing, or else the one GO will start.
  const cueScene =
    (!sceneEnded && info.scene) ||
    scenes.find((s) => s.id === nextId) ||
    info.scene

  return (
    <Card className="min-h-0 flex-[2] gap-0 py-0">
      <Tabs defaultValue="order" className="min-h-0 flex-1 gap-0">
        <div className="border-b px-3 py-2">
          <TabsList>
            <TabsTrigger value="order">
              <ListOrdered />
              Running order
            </TabsTrigger>
            <TabsTrigger value="cues">
              <ListChecks />
              Cues
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="order" className="relative min-h-0">
          {/* The scene playing (or the next one) stays in the middle. */}
          <FillScrollArea centerOn={focusId && `[data-scene-id="${focusId}"]`}>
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
          </FillScrollArea>
        </TabsContent>

        <TabsContent value="cues" className="relative min-h-0">
          {/* A new scene starts from the top of its list. */}
          <CueList key={cueScene?.id} scene={cueScene} />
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
  const badge = STATE_BADGES[state]

  return (
    <li
      data-scene-id={scene.id}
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
          {scene.autoFollow && (
            <Badge variant="outline" className="shrink-0 gap-1 text-xs">
              <FastForward className="size-3" />
              Starts on its own
            </Badge>
          )}
        </p>
        {scene.instructions?.trim() && (
          <p className="truncate text-xs text-muted-foreground">
            {scene.instructions}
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
