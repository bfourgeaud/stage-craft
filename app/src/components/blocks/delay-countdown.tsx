import { Progress } from "@/components/ui/progress"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useEffect, useState } from "react"

/** Between two refreshes of the countdown. */
const COUNTDOWN_TICK_MS = 100

/**
 * Rust says once how long is left, and again at a pause or a resume: the
 * seconds in between are counted here. Only this component re-renders.
 */
export function DelayCountdown() {
  const waiting = usePlaybackStore((s) => s.waiting)
  const since = usePlaybackStore((s) => s.waitingSince)
  const [now, setNow] = useState(() => performance.now())
  const isCounting = waiting?.type === "time"

  useEffect(() => {
    if (!isCounting) return
    const timer = setInterval(
      () => setNow(performance.now()),
      COUNTDOWN_TICK_MS,
    )
    return () => clearInterval(timer)
  }, [isCounting])

  if (waiting?.type !== "time") return null
  const { totalMs } = waiting
  const remainingMs = Math.max(
    0,
    waiting.remainingMs - Math.max(0, now - since),
  )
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
