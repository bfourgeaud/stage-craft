import { Kbd } from "@/components/ui/kbd"
import { Progress } from "@/components/ui/progress"
import { LIVE_KEYS } from "@/hooks/use-keyboard-shortcuts"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { SceneNode } from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  CheckCircle2,
  Clock,
  Flag,
  Hand,
  Info,
  PauseCircle,
  PlayCircle,
} from "lucide-react"
import type { ReactNode } from "react"
import { describeNode, nodeIcon } from "./node-icon"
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
  const executionStack = usePlaybackStore((s) => s.executionStack)
  const project = useProjectStore((s) => s.project)

  let tone: keyof typeof TONES
  let icon: ReactNode
  let title: ReactNode
  let detail: ReactNode = null

  switch (status.kind) {
    case "cue":
      tone = "action"
      icon = <Hand className="text-amber-500" />
      title = (
        <>
          YOUR CUE: press GO <Kbd>{LIVE_KEYS.go}</Kbd>
          {status.lines.length > 0 && " on the line"}
        </>
      )
      detail = status.lines.map((line) => (
        <p key={line} className="text-3xl leading-tight font-semibold">
          “{line}”
        </p>
      ))
      break
    case "auto":
      tone = "auto"
      icon = <Clock className="text-sky-500" />
      title = "Running on its own: nothing to do"
      detail = <DelayCountdown />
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
  const upcoming =
    status.kind === "cue" || status.kind === "auto"
      ? executionStack
          .map((id) => scene?.nodes.find((n) => n.id === id))
          .filter((n): n is SceneNode => !!n)
      : []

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

      {upcoming.length > 0 && (
        <div className="min-w-48 space-y-1">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Then
          </p>
          {upcoming.map((node) => (
            <p key={node.id} className="flex items-center gap-2 text-sm">
              {nodeIcon(node)}
              <span className="truncate">{describeNode(node, project)}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  )
}

/** Reads the countdown itself: only it re-renders at every tick. */
function DelayCountdown() {
  const waitingFor = usePlaybackStore((s) => s.waitingFor)
  if (waitingFor.type !== "time") return null
  const remainingMs = waitingFor.remainingMs ?? 0
  const totalMs = waitingFor.totalMs ?? 0
  return (
    <div className="flex max-w-md items-center gap-3">
      <span className="font-mono text-2xl font-semibold tabular-nums">
        {(remainingMs / 1000).toFixed(1)} s
      </span>
      <Progress
        value={totalMs > 0 ? 100 - (remainingMs / totalMs) * 100 : 0}
        className="h-2 flex-1"
      />
    </div>
  )
}
