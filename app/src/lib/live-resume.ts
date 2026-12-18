// Resuming a show after a crash or a power cut.
//
// During a live, Rust keeps on disk where the show is (`live_resume.rs`). If
// StageCraft did not close normally, the file is still there at the next
// launch: the show is offered back, at the cue it had reached.

import { findPosition, type SavedPosition } from "@/lib/cue-nav"
import { alertDialog, showDialog } from "@/lib/stores/dialog-store"
import { useDMXStore, type DMXConnectMode } from "@/lib/stores/dmx-store"
import { useLivePrepStore } from "@/lib/stores/live-prep-store"
import { usePlaybackStore, type Masters } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import { invoke } from "@tauri-apps/api/core"
import { format } from "date-fns"

/** `LivePosition` in `live_resume.rs`. */
interface LivePosition extends SavedPosition {
  session: {
    projectPath: string | null
    projectId: string
    projectName: string
    dmxPort: string | null
    dmxMode: DMXConnectMode | null
  }
  sceneName: string
  masters: Masters | null
  savedAt: number
}

const forget = () => invoke("clear_live_position").catch(() => {})

let offered = false

/**
 * Offers to resume the show interrupted by a crash. Call it once the recovery
 * of the unsaved changes is settled: they belong to the same show.
 * `showLive` is called before the preparation starts.
 */
export async function offerLiveResume(showLive: () => void) {
  // Once per launch, even if React mounts the app twice in development.
  if (offered) return
  offered = true

  let position: LivePosition | null
  try {
    position = await invoke<LivePosition | null>("read_live_position")
  } catch (error) {
    console.warn("[Live resume] Could not read the position:", error)
    return
  }
  if (!position) return

  const { session, sceneName, cueIndex, cueId, savedAt } = position
  const where = cueId === null ? "at its end" : `before cue ${cueIndex + 1}`
  const choice = await showDialog({
    title: "Resume the show?",
    description: `StageCraft stopped during the live of "${session.projectName}", in the scene "${sceneName}", ${where} (${format(savedAt, "d MMM yyyy 'at' HH:mm:ss")}). Resuming brings back the lights, the looping sounds and the projection, then waits for GO.`,
    severity: "warning",
    actions: [
      { id: "drop", label: "Do not resume", variant: "outline" },
      { id: "resume", label: "Resume the show" },
    ],
  })
  // Closed without choosing: offered again at the next launch.
  if (choice === null) return
  if (choice === "drop") {
    await forget()
    return
  }

  const isOpen = () =>
    useProjectStore.getState().project?.id === session.projectId
  if (!isOpen() && session.projectPath) {
    const { openPath } = useProjectStore.getState()
    // Says by itself why a project could not be opened.
    if (!(await openPath(session.projectPath))) return
  }
  const { project } = useProjectStore.getState()
  const target =
    project && isOpen() ? findPosition(project.scenes, position) : null
  if (!target) {
    await alertDialog({
      title: "The show cannot be resumed",
      description: `The scene "${sceneName}" was not found. Open the project, go live, and choose the scene in the running order.`,
    })
    return
  }

  const dmx = useDMXStore.getState()
  if (session.dmxPort && !dmx.isConnected) {
    // It worked a moment ago, whatever its firmware. A failure is reported,
    // and the preparation says it again before the live.
    await dmx.connect(session.dmxPort, {
      mode: session.dmxMode ?? "auto",
      allowOutdated: true,
    })
  }

  usePlaybackStore.setState({
    resumePoint: target,
    resumeMasters: position.masters,
  })
  showLive()
  await useLivePrepStore.getState().start()
}
