import {
  actionIcon,
  describeAction,
  describeEmptyCue,
  isEmptyCue,
} from "@/components/blocks/cue-info"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { Scene } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Clock, Hand } from "lucide-react"
import { FillScrollArea } from "./fill-scroll-area"

/**
 * The cues of the scene playing: the next one stands out, the ones played are
 * faint, and the list follows the scene. Each one can be gone to, forward or
 * back.
 */
export function CueList({ scene }: { scene?: Scene }) {
  const project = useProjectStore((s) => s.project)
  const isCurrent = usePlaybackStore((s) => s.currentSceneId === scene?.id)
  const cueIndex = usePlaybackStore((s) => s.cueIndex)
  const sceneEnded = usePlaybackStore((s) => s.sceneEnded)
  const requestCue = usePlaybackStore((s) => s.requestCue)
  const isWaitingForGo = usePlaybackStore((s) => s.waiting?.type === "go")

  if (!scene) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        No scene to show.
      </p>
    )
  }

  // Before the scene starts, nothing is done and nothing is next.
  const next = isCurrent ? (sceneEnded ? scene.cues.length : cueIndex) : null

  return (
    <FillScrollArea
      centerOn={next !== null ? `[data-cue-index="${next}"]` : null}
    >
      {!isCurrent && (
        <p className="px-3 py-2 text-xs text-muted-foreground">
          Next scene: {scene.name}
        </p>
      )}
      <ol className="divide-y">
        {scene.cues.map((cue, index) => {
          const isNext = index === next
          const isDone = next !== null && index < next
          return (
            <li
              key={cue.id}
              data-cue-index={index}
              aria-current={isNext ? "step" : undefined}
              className={cn(
                "flex items-start gap-3 px-3 py-2",
                isDone && "opacity-50",
                isNext &&
                  (isWaitingForGo ? "bg-amber-500/15" : "bg-sky-500/10"),
              )}
            >
              <span className="w-8 text-right text-lg leading-6 font-semibold tabular-nums">
                {index + 1}
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="flex items-center gap-1.5 text-sm font-medium">
                  {cue.trigger.type === "go" ? (
                    <>
                      <Hand className="size-4 shrink-0 text-node-trigger" />
                      GO{cue.trigger.line && ` on “${cue.trigger.line}”`}
                    </>
                  ) : (
                    <>
                      <Clock className="size-4 shrink-0 text-node-delay" />
                      {cue.trigger.delay > 0
                        ? `After ${cue.trigger.delay} s`
                        : index === 0
                          ? "When the scene starts"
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
                    {describeEmptyCue(scene.cues, index)}
                  </p>
                )}
              </div>
              {isNext && (
                <Badge
                  className={cn(
                    "shrink-0",
                    isWaitingForGo
                      ? "bg-amber-500/25 text-amber-700 dark:text-amber-400"
                      : "bg-sky-500/20 text-sky-700 dark:text-sky-400",
                  )}
                >
                  {isWaitingForGo ? "Your cue" : "Next"}
                </Badge>
              )}
              {!(isNext && isWaitingForGo) && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => requestCue(scene.id, index)}
                  title="Put the stage as it is just before this cue, and wait for GO"
                >
                  Go to
                </Button>
              )}
            </li>
          )
        })}
      </ol>
      {scene.cues.length === 0 && (
        <p className="py-6 text-center text-sm text-muted-foreground">
          This scene has no cue.
        </p>
      )}
    </FillScrollArea>
  )
}
