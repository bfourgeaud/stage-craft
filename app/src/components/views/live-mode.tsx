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
 * what happens and what to do (top), the show and its media (left), what is
 * on stage and the levels (right). The page itself never scrolls on a wide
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
        <div className="flex min-h-0 flex-col gap-4 max-lg:min-h-[44rem]">
          <ShowPanel info={info} />
          <MediaBrowser info={info} />
        </div>
        <div className="flex min-h-0 flex-col gap-4 max-lg:min-h-[32rem]">
          <NowPlaying />
          <MasterControls />
        </div>
      </div>

      <SceneJumpDialog />
    </div>
  )
}

/** Changing scene in the middle of one is never done by accident. */
function SceneJumpDialog() {
  const request = usePlaybackStore((s) => s.sceneJumpRequest)
  const currentSceneId = usePlaybackStore((s) => s.currentSceneId)
  const scenes = useProjectStore((s) => s.project?.scenes)
  const { confirmSceneJump, cancelSceneJump } = usePlaybackStore.getState()

  const target = scenes?.find((s) => s.id === request)
  const current = scenes?.find((s) => s.id === currentSceneId)

  return (
    <AlertDialog
      open={!!request}
      onOpenChange={(open) => !open && cancelSceneJump()}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Jump to “{target?.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            “{current?.name}” is still running: its next cues will not play.
            Sounds and projection keep going until the new scene changes them.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Stay on “{current?.name}”</AlertDialogCancel>
          <AlertDialogAction onClick={confirmSceneJump}>
            Jump to “{target?.name}”
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
