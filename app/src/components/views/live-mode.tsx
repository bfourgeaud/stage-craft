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
import { usePlaybackStore, type JumpRequest } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { Scene } from "@/lib/types"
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

      <JumpDialog currentScene={info.scene} />
    </div>
  )
}

/** What each jump does, in words. */
function describeJump(
  request: JumpRequest,
  scenes: Scene[],
  currentScene?: Scene,
) {
  const index = scenes.findIndex((s) => s.id === request.sceneId)
  const scene = scenes[index]
  if (request.kind === "scene") {
    return {
      title: `Jump to “${scene?.name}”?`,
      text: `Its first cue plays now, and the cues left before it do not play.${
        scene?.stopMedia
          ? ""
          : " Sounds and projection keep going until a cue changes them."
      }`,
      stay: currentScene ? `Stay on “${currentScene.name}”` : "Stay here",
      confirm: `Jump to “${scene?.name}”`,
    }
  }
  const number = cueNumber(index, request.cueIndex)
  if (request.kind === "back") {
    return {
      title: "Undo the last GO?",
      text: `The lights, the looping sounds and the projection go back to what they are just before cue ${number} of “${scene?.name}”, which waits for GO again. A sound or a video that plays once does not start again.`,
      stay: "Stay here",
      confirm: "Undo the last GO",
    }
  }
  return {
    title: `Play cue ${number} of “${scene?.name}” now?`,
    text: "The stage is as if the show had been played up to this cue: the lights, the looping sounds and the projection of the cues before it are there too. A sound or a video they play only once does not start again.",
    stay: "Stay here",
    confirm: `Play cue ${number}`,
  }
}

/** Leaving the course of the show is never done by accident. */
function JumpDialog({ currentScene }: { currentScene?: Scene }) {
  const request = usePlaybackStore((s) => s.jumpRequest)
  const scenes = useProjectStore((s) => s.project?.scenes)
  const { confirmJump, cancelJump } = usePlaybackStore.getState()
  const jump = request && describeJump(request, scenes ?? [], currentScene)

  return (
    <AlertDialog open={!!jump} onOpenChange={(open) => !open && cancelJump()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{jump?.title}</AlertDialogTitle>
          <AlertDialogDescription>{jump?.text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{jump?.stay}</AlertDialogCancel>
          <AlertDialogAction onClick={confirmJump}>
            {jump?.confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
