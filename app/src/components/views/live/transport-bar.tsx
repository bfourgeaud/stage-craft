import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { LIVE_KEYS } from "@/hooks/use-keyboard-shortcuts"
import { isShowStart } from "@/lib/cue-nav"
import { useDMXStore } from "@/lib/stores/dmx-store"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import { cn } from "@/lib/utils"
import {
  CircleStop,
  OctagonX,
  Pause,
  Play,
  SkipForward,
  Square,
  Undo2,
  Zap,
} from "lucide-react"
import type { LiveInfo } from "./use-live-status"

/** What the GO button says, so the operator knows what it will do. */
function goLabel({ status, next }: LiveInfo) {
  switch (status) {
    case "ready":
    case "cue":
      return {
        title: "GO",
        detail: next?.startsScene ? `Start "${next.scene.name}"` : "Next cue",
      }
    case "ended":
      return { title: "End of show" }
    case "paused":
      return { title: "Paused", detail: `Resume first (${LIVE_KEYS.pause})` }
    case "auto":
      return { title: "Running", detail: "Nothing to do" }
  }
}

export function TransportBar({ info }: { info: LiveInfo }) {
  const isPaused = usePlaybackStore((s) => s.isPaused)
  const isPlaying = usePlaybackStore((s) => s.isPlaying)
  const isBlackout = useDMXStore((s) => s.isBlackout)
  const scenes = useProjectStore((s) => s.project?.scenes)
  // Something has already played.
  const canGoBack = usePlaybackStore(
    (s) => s.isPlaying && !(s.next && isShowStart(scenes ?? [], s.next)),
  )
  const { goNext, requestBack, pause, resume, stop, emergencyStop, quit } =
    usePlaybackStore.getState()

  const canGo = info.go.kind !== "none"
  const label = goLabel(info)

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border bg-card px-4 py-3">
      <Button
        size="lg"
        onClick={goNext}
        disabled={!canGo}
        className={cn(
          "h-auto min-w-48 justify-start gap-3 px-5 py-3 text-left",
          canGo && info.status === "cue" && "animate-pulse",
        )}
        title={`GO (${LIVE_KEYS.go} or ${LIVE_KEYS.goAlt})`}
      >
        <SkipForward className="size-7" />
        <span className="flex min-w-0 flex-col">
          <span className="text-2xl leading-tight font-bold">
            {label.title}
          </span>
          {label.detail && (
            <span className="max-w-72 truncate text-xs font-normal opacity-90">
              {label.detail}
            </span>
          )}
        </span>
        {canGo && (
          <Kbd className="ml-auto bg-primary-foreground/20 text-primary-foreground">
            {LIVE_KEYS.go}
          </Kbd>
        )}
      </Button>

      <Button
        size="lg"
        variant="outline"
        onClick={requestBack}
        disabled={!canGoBack}
        title="Undo the last GO: the stage as before it, and its cue waits for GO"
      >
        <Undo2 />
        Back
        <Kbd>{LIVE_KEYS.back}</Kbd>
      </Button>

      <Button
        size="lg"
        variant={isPaused ? "default" : "outline"}
        onClick={isPaused ? resume : pause}
        disabled={!isPlaying}
      >
        {isPaused ? <Play /> : <Pause />}
        {isPaused ? "Resume" : "Pause"}
        <Kbd>{LIVE_KEYS.pause}</Kbd>
      </Button>

      <Button
        size="lg"
        variant="outline"
        onClick={() => void stop()}
        disabled={!isPlaying}
        title="Stops the scene, the sounds and the projection; lights go out"
      >
        <Square />
        Stop
      </Button>

      <div className="ml-auto flex flex-wrap items-center gap-2">
        <Button
          size="lg"
          variant={isBlackout ? "destructive" : "outline"}
          onClick={() => void useDMXStore.getState().blackout()}
          className="font-bold"
          title="Lights out at once; press again to bring them back"
        >
          <Zap />
          {isBlackout ? "BLACKOUT ON" : "BLACKOUT"}
          <Kbd>{LIVE_KEYS.blackout}</Kbd>
        </Button>

        <Button
          size="lg"
          variant="destructive"
          onClick={emergencyStop}
          className="font-bold"
          title="Lights out, every sound and the projection stopped"
        >
          <OctagonX />
          EMERGENCY STOP
          <Kbd>{LIVE_KEYS.emergencyStop}</Kbd>
        </Button>

        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button size="lg" variant="ghost">
              <CircleStop />
              End live
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>End the live?</AlertDialogTitle>
              <AlertDialogDescription>
                The scene, the sounds and the projection stop, and the
                projection window closes.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep the show running</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={quit}>
                End live
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  )
}
