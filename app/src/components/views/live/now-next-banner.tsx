import {
  actionIcon,
  describeAction,
  describeEmptyCue,
  isEmptyCue,
  STOPS_MEDIA,
} from "@/components/blocks/cue-info"
import { DelayCountdown } from "@/components/blocks/delay-countdown"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { LIVE_KEYS } from "@/hooks/use-keyboard-shortcuts"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { Project } from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  Clock,
  FastForward,
  Flag,
  Hand,
  Info,
  Layers,
  PauseCircle,
  PlayCircle,
  Square,
} from "lucide-react"
import type { ReactNode } from "react"
import type { LiveCue, LiveInfo } from "./use-live-status"

const TONES = {
  action: "border-amber-500/60 bg-amber-500/15",
  auto: "border-sky-500/50 bg-sky-500/10",
  ready: "border-emerald-500/50 bg-emerald-500/10",
  paused: "border-orange-500/60 bg-orange-500/15",
  done: "border-border bg-muted/40",
} as const

/**
 * Tells the operator, in plain words, what happens and what is expected: act
 * now, wait or resume; and what the next cue does, whatever its scene.
 */
export function NowNextBanner({ info }: { info: LiveInfo }) {
  const { status, scene, current, next } = info
  const project = useProjectStore((s) => s.project)
  const isCounting = usePlaybackStore((s) => s.waiting?.type === "time")
  const skipWait = usePlaybackStore((s) => s.skipWait)

  let tone: keyof typeof TONES
  let icon: ReactNode
  let title: ReactNode
  let detail: ReactNode = null

  const line = next?.line && (
    <p className="text-3xl leading-tight font-semibold">“{next.line}”</p>
  )

  switch (status) {
    case "ready":
      tone = "ready"
      icon = <PlayCircle className="text-emerald-500" />
      title = (
        <>
          Ready. Press GO <Kbd>{LIVE_KEYS.go}</Kbd> to start “{next?.scene.name}
          ”{line && " on the line"}
        </>
      )
      detail = line
      break
    case "cue":
      tone = "action"
      icon = <Hand className="text-amber-500" />
      title = (
        <>
          YOUR CUE: press GO <Kbd>{LIVE_KEYS.go}</Kbd>
          {line ? " on the line" : " when it is time"}
        </>
      )
      detail = line
      break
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
      tone = "done"
      icon = <Flag />
      title = scene
        ? "End of the show: the last cue has played"
        : "Nothing left to play in this show"
      break
  }

  const instructions = (
    status === "ready" ? next?.scene : scene
  )?.instructions?.trim()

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
          {instructions && (
            <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
              <Info className="mt-0.5 size-4 shrink-0" />
              {instructions}
            </p>
          )}
        </div>
      </div>

      {current && status !== "ready" && (
        <CueSummary
          title={`On stage: cue ${current.number}`}
          className="border-emerald-500"
          cue={current}
          project={project}
        />
      )}
      {next && (
        <CueSummary
          title={`${status === "cue" || status === "ready" ? "GO plays" : "Next"}: cue ${next.number}`}
          className={
            status === "cue" || status === "ready"
              ? "border-amber-500"
              : "border-sky-500"
          }
          cue={next}
          project={project}
        >
          {next.startsScene && status !== "ready" && (
            <p className="flex items-center gap-2 text-sm font-semibold">
              <Layers className="size-4 shrink-0" />
              <span className="truncate">New scene: {next.scene.name}</span>
            </p>
          )}
          {next.startsScene &&
            next.scene.stopMedia &&
            status !== "ready" &&
            !isEmptyCue(next.cue) && (
              <p className="flex items-center gap-2 text-sm">
                <Square className="size-4 shrink-0" />
                {STOPS_MEDIA}
              </p>
            )}
        </CueSummary>
      )}
    </div>
  )
}

/** A cue and what it does. `children`: what comes with it. */
function CueSummary({
  title,
  className,
  cue: { scene, cue, index },
  project,
  children,
}: {
  title: string
  className: string
  cue: LiveCue
  project: Project | null
  children?: ReactNode
}) {
  return (
    <div
      className={cn("max-w-sm min-w-44 space-y-1 border-l-4 pl-3", className)}
    >
      <p className="text-xs font-semibold tracking-wide uppercase">{title}</p>
      {children}
      {cue.actions.map((action) => (
        <p key={action.id} className="flex items-center gap-2 text-sm">
          {actionIcon(action)}
          <span className="truncate">{describeAction(action, project)}</span>
        </p>
      ))}
      {isEmptyCue(cue) && (
        <p className="text-sm text-muted-foreground">
          {describeEmptyCue(scene, index)}
        </p>
      )}
    </div>
  )
}
