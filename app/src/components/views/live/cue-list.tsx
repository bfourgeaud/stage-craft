import {
  actionIcon,
  describeAction,
  describeEmptyCue,
  isEmptyCue,
} from "@/components/blocks/cue-info"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cueNumber, cuesBefore, triggerOf } from "@/lib/cue-nav"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import { cn } from "@/lib/utils"
import { Clock, Hand } from "lucide-react"
import { FillScrollArea } from "./fill-scroll-area"
import type { LiveInfo } from "./use-live-status"

/** The name of the scene stays above its cues, in pixels. */
const SCENE_NAME_HEIGHT = 34

/**
 * Every cue of the show, under the name of its scene: the one on stage and the
 * next one stand out, the ones played are faint, and the list follows the show.
 * Each one can be played now, forward or back.
 */
export function CueList({
  info: { status, current, next },
}: {
  info: LiveInfo
}) {
  const project = useProjectStore((s) => s.project)
  const isPlaying = usePlaybackStore((s) => s.isPlaying)
  const requestCue = usePlaybackStore((s) => s.requestCue)
  const isWaitingForGo = status === "cue"

  const scenes = project?.scenes ?? []
  const played = new Set(
    isPlaying
      ? cuesBefore(
          scenes,
          next ? { sceneId: next.scene.id, cueIndex: next.index } : null,
        ).map((at) => `${at.sceneId}:${at.cueIndex}`)
      : [],
  )

  // The next cue is just below it.
  const shown = current ?? next

  return (
    <FillScrollArea
      centerOn={shown ? `[data-cue-id="${shown.cue.id}"]` : null}
      keepAtTop={SCENE_NAME_HEIGHT}
    >
      {scenes.map((scene, sceneIndex) => (
        <section key={scene.id} aria-label={scene.name}>
          <h3 className="sticky top-0 z-10 flex items-baseline gap-3 border-y bg-muted px-3 py-1.5 text-sm font-semibold">
            <span className="w-8 text-right tabular-nums">
              {sceneIndex + 1}
            </span>
            <span className="truncate">{scene.name}</span>
          </h3>
          <ol className="divide-y">
            {scene.cues.map((cue, index) => {
              const isCurrent = cue.id === current?.cue.id
              const isNext = cue.id === next?.cue.id
              const trigger = triggerOf(scenes, {
                sceneId: scene.id,
                cueIndex: index,
              })
              return (
                <li
                  key={cue.id}
                  data-cue-id={cue.id}
                  aria-current={isCurrent ? "step" : undefined}
                  className={cn(
                    "flex items-start gap-3 border-l-4 border-l-transparent px-3 py-2",
                    isCurrent
                      ? "border-l-emerald-500 bg-emerald-500/15"
                      : played.has(`${scene.id}:${index}`) && "opacity-50",
                    isNext &&
                      (isWaitingForGo
                        ? "border-l-amber-500 bg-amber-500/10"
                        : "border-l-sky-500 bg-sky-500/10"),
                  )}
                >
                  <span className="w-8 shrink-0 text-right leading-5 font-semibold tabular-nums">
                    {cueNumber(sceneIndex, index)}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="flex items-center gap-1.5 text-sm font-medium">
                      {trigger.type === "go" ? (
                        <>
                          <Hand className="size-4 shrink-0 text-node-trigger" />
                          GO{trigger.line && ` on “${trigger.line}”`}
                        </>
                      ) : (
                        <>
                          <Clock className="size-4 shrink-0 text-node-delay" />
                          {trigger.delay > 0
                            ? `After ${trigger.delay} s`
                            : "At once"}
                        </>
                      )}
                      {cue.label && (
                        <span className="truncate text-muted-foreground">
                          {cue.label}
                        </span>
                      )}
                    </p>
                    {cue.actions.map((action) => (
                      <p
                        key={action.id}
                        className="flex items-center gap-2 text-sm"
                      >
                        {actionIcon(action)}
                        <span className="truncate">
                          {describeAction(action, project)}
                        </span>
                      </p>
                    ))}
                    {isEmptyCue(cue) && (
                      <p className="text-sm text-muted-foreground">
                        {describeEmptyCue(scene, index)}
                      </p>
                    )}
                  </div>
                  {isCurrent && (
                    <Badge className="shrink-0 bg-emerald-500 text-black">
                      On stage
                    </Badge>
                  )}
                  {isNext && (
                    <Badge
                      className={cn(
                        "shrink-0",
                        isWaitingForGo
                          ? "bg-amber-500 text-black"
                          : "bg-sky-500 text-black",
                      )}
                    >
                      {isWaitingForGo ? "Next, on GO" : "Next"}
                    </Badge>
                  )}
                  {!(isNext && isWaitingForGo) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => requestCue(scene.id, index)}
                      title="Play this cue now"
                    >
                      Go to
                    </Button>
                  )}
                </li>
              )
            })}
          </ol>
          {scene.cues.length === 0 && (
            <p className="px-3 py-2 text-sm text-muted-foreground">
              This scene has no cue.
            </p>
          )}
        </section>
      ))}
      {scenes.length === 0 && (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No scenes in this project yet.
        </p>
      )}
    </FillScrollArea>
  )
}
