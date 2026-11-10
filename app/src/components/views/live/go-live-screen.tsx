import { Button } from "@/components/ui/button"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { Circle } from "lucide-react"

/**
 * The live view before the show: only the button that starts it. Everything
 * else only shows once the live runs, so there is nothing to look for.
 */
export function GoLiveScreen() {
  const goLive = usePlaybackStore((s) => s.goLive)

  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 p-6">
      <Button
        size="lg"
        onClick={goLive}
        className="h-auto rounded-full px-16 py-10 text-4xl font-bold tracking-wide shadow-lg"
      >
        <Circle className="size-10 fill-destructive text-destructive" />
        GO LIVE
      </Button>
      <p className="max-w-md text-center text-sm text-muted-foreground">
        Checks the show and the media, then opens the projection screen.
      </p>
    </div>
  )
}
