import {
  actionIcon,
  describeAction,
  isEmptyCue,
} from "@/components/blocks/cue-info"
import { DelayCountdown } from "@/components/blocks/delay-countdown"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { LIVE_KEYS } from "@/hooks/use-keyboard-shortcuts"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import { cn } from "@/lib/utils"
import {
  CheckCircle2,
  Clock,
  FastForward,
  Flag,
  Hand,
  Info,
  PauseCircle,
  PlayCircle,
} from "lucide-react"
import type { ReactNode } from "react"
import type { LiveInfo } from "./use-live-status"

const TONES = {
  action: "border-amber-500/60 bg-amber-500/15",
  auto: "border-sky-500/50 bg-sky-500/10",
  ready: "border-emerald-500/50 bg-emerald-500/10",
  paused: "border-orange-500/60 bg-orange-500/15",
  done: "border-border bg-muted/40",
} as const

/**
 * Tells the operator, in plain words, what happens and what is expected:
 * act now, wait, resume, or start the next scene.
 */
export function NowNextBanner({ info }: { info: LiveInfo }) {
  const { status, instructions } = info
  const followingScene = useProjectStore((s) => {
    const scenes = s.project?.scenes ?? []
    const index = scenes.findIndex((scene) => scene.id === info.scene?.id)
    return index >= 0 ? scenes[index + 1] : undefined
  })
  const project = useProjectStore((s) => s.project)
  const isCounting = usePlaybackStore((s) => s.waiting?.type === "time")
  const skipWait = usePlaybackStore((s) => s.skipWait)

  let tone: keyof typeof TONES
  let icon: ReactNode
  let title: ReactNode
  let detail: ReactNode = null

  switch (status.kind) {
    case "cue": {
      const { trigger } = status.cue
      const line = trigger.type === "go" ? trigger.line?.trim() : undefined
      tone = "action"
      icon = <Hand className="text-amber-500" />
      title = (
        <>
          YOUR CUE: press GO <Kbd>{LIVE_KEYS.go}</Kbd>
          {line && " on the line"}
        </>
      )
      detail = line && (
        <p className="text-3xl leading-tight font-semibold">“{line}”</p>
      )
      break
    }
    case "auto":
      tone = "auto"
      icon = <Clock className="text-sky-500" />
      title = "Running on its own: nothing to do"
      detail = isCounting && (
        <div className="flex flex-wrap items-center gap-4">
          <div className="max-w-md min-w-56 flex-1">
            <DelayCountdown />
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void skipWait()}
            title="Play the next cue without waiting"
          >
            <FastForward />
            Skip the wait
            <Kbd>{LIVE_KEYS.skipWait}</Kbd>
          </Button>
        </div>
      )
      break
    case "paused":
      tone = "paused"
      icon = <PauseCircle className="text-orange-500" />
      title = (
        <>
          Paused: press Resume <Kbd>{LIVE_KEYS.pause}</Kbd> to go on
        </>
      )
      break
    case "ended":
      tone = status.next ? "ready" : "done"
      icon = status.next ? (
        <CheckCircle2 className="text-emerald-500" />
      ) : (
        <Flag />
      )
      title = status.next ? (
        <>
          Scene over. Next: “{status.next.name}”. Press GO{" "}
          <Kbd>{LIVE_KEYS.go}</Kbd> when it is time
        </>
      ) : (
        "End of the show: the last scene is over"
      )
      break
    case "ready":
      tone = status.next ? "ready" : "done"
      icon = <PlayCircle className="text-emerald-500" />
      title = status.next ? (
        <>
          Ready. Press GO <Kbd>{LIVE_KEYS.go}</Kbd> to start “{status.next.name}
          ”
        </>
      ) : (
        "This show has no scene"
      )
      break
  }

  const scene = status.kind === "ready" ? undefined : info.scene
  const cue =
    status.kind === "cue" || status.kind === "auto" ? status.cue : undefined
  // The last GO of a scene often only ends it: say what it leads to.
  const endsScene = !!cue && isEmptyCue(cue) && scene?.cues.at(-1) === cue

  return (
    <div
      className={cn(
        "mx-4 mt-3 flex flex-wrap items-start gap-x-6 gap-y-3 rounded-xl border-2 px-5 py-3",
        TONES[tone],
      )}
      role="status"
      aria-live="polite"
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="mt-0.5 [&_svg]:size-7">{icon}</span>
        <div className="min-w-0 space-y-1">
          {scene && (
            <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Scene: {scene.name}
            </p>
          )}
          <p className="flex flex-wrap items-center gap-1.5 text-lg font-semibold">
            {title}
          </p>
          {detail}
          {instructions && status.kind !== "ready" && (
            <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
              <Info className="mt-0.5 size-4 shrink-0" />
              {instructions}
            </p>
          )}
        </div>
      </div>

      {cue && (endsScene || !isEmptyCue(cue)) && (
        <div className="min-w-48 space-y-1">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Then
          </p>
          {cue.actions.map((action) => (
            <p key={action.id} className="flex items-center gap-2 text-sm">
              {actionIcon(action)}
              <span className="truncate">
                {describeAction(action, project)}
              </span>
            </p>
          ))}
          {endsScene && (
            <p className="flex items-center gap-2 text-sm">
              <Flag className="size-4 shrink-0" />
              <span className="truncate">
                {followingScene?.autoFollow
                  ? `Next scene: ${followingScene.name}`
                  : "End of the scene"}
              </span>
            </p>
          )}
        </div>
      )}
    </div>
  )
}
