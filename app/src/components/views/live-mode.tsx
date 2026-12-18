import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { cueNumber } from "@/lib/cue-nav"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import { GoLiveScreen } from "./live/go-live-screen"
import { MasterControls } from "./live/master-controls"
import { MediaBrowser } from "./live/media-browser"
import { NowNextBanner } from "./live/now-next-banner"
import { NowPlaying } from "./live/now-playing"
import { ShowPanel } from "./live/show-panel"
import { TransportBar } from "./live/transport-bar"
import { useLiveStatus } from "./live/use-live-status"

/**
 * The show screen. Before the live: only the GO LIVE button. During the live:
 * what happens and what to do (top), the show and what is on stage (left),
 * the media to play by hand and the levels (right). The page itself never scrolls on a wide
 * screen: each card scrolls inside.
 */
export function LiveMode() {
  const isLive = usePlaybackStore((s) => s.isLive)
  return isLive ? <LiveConsole /> : <GoLiveScreen />
}

function LiveConsole() {
  const info = useLiveStatus()

  return (
    <div className="flex h-full flex-col">
      <TransportBar info={info} />
      <NowNextBanner info={info} />

      <div className="grid min-h-0 flex-1 auto-rows-[minmax(20rem,auto)] gap-4 overflow-auto p-4 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)] lg:grid-rows-1 lg:overflow-hidden">
        {/* What happens: the show (2/5) and what is on stage (3/5). */}
        <div className="flex min-h-0 flex-col gap-4 max-lg:min-h-[44rem]">
          <ShowPanel info={info} />
          <NowPlaying />
        </div>
        {/* By hand: media to play and levels. */}
        <div className="flex min-h-0 flex-col gap-4 max-lg:min-h-[32rem]">
          <MediaBrowser info={info} />
          <MasterControls />
        </div>
      </div>

      <JumpDialog />
    </div>
  )
}

/** Leaving the course of the show is never done by accident. */
function JumpDialog() {
  const request = usePlaybackStore((s) => s.jumpRequest)
  const currentSceneId = usePlaybackStore((s) => s.currentSceneId)
  const scenes = useProjectStore((s) => s.project?.scenes)
  const { confirmJump, cancelJump } = usePlaybackStore.getState()

  const targetIndex = scenes?.findIndex((s) => s.id === request?.sceneId) ?? -1
  const target = scenes?.[targetIndex]
  const current = scenes?.find((s) => s.id === currentSceneId)
  const cue = request?.cueIndex
  const name =
    cue === undefined
      ? `“${target?.name}”`
      : `cue ${cueNumber(targetIndex, cue)}`

  return (
    <AlertDialog
      open={!!request}
      onOpenChange={(open) => !open && cancelJump()}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {cue === undefined
              ? `Jump to ${name}?`
              : `Go to ${name} of “${target?.name}”?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {cue === undefined
              ? `Its first cue plays now, and the cues left before it do not play.${
                  target?.stopMedia
                    ? ""
                    : " Sounds and projection keep going until a cue changes them."
                }`
              : "The lights, the looping sounds and the projection go to what they are just before this cue, which then waits for GO. A sound or a video that plays once does not start again."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            {cue === undefined && current
              ? `Stay on “${current.name}”`
              : "Stay here"}
          </AlertDialogCancel>
          <AlertDialogAction onClick={confirmJump}>
            {cue === undefined ? "Jump" : "Go"} to {name}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
