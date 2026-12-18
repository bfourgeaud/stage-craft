import type { Cue, CueAction, Project, Scene } from "@/lib/types"
import {
  Image as ImageIcon,
  Lightbulb,
  Music,
  Palette,
  Video,
} from "lucide-react"

export function actionIcon(action: CueAction) {
  switch (action.type) {
    case "light-preset":
      return <Lightbulb className="size-4 shrink-0 text-node-light" />
    case "audio":
      return <Music className="size-4 shrink-0 text-node-audio" />
    case "video":
      if (action.mode === "image")
        return <ImageIcon className="size-4 shrink-0 text-node-video" />
      if (action.mode === "color")
        return <Palette className="size-4 shrink-0 text-node-video" />
      return <Video className="size-4 shrink-0 text-node-video" />
  }
}

const VERBS = {
  play: "",
  pause: "Pause ",
  resume: "Resume ",
  stop: "Stop ",
} as const

/** What an action does, in words: what will happen on stage. */
export function describeAction(action: CueAction, project: Project | null) {
  switch (action.type) {
    case "light-preset": {
      const preset = project?.presets.find((p) => p.id === action.presetId)
      return `Light: ${preset?.label ?? action.label ?? "no preset"}`
    }
    case "audio":
    case "video": {
      const asset = project?.mediaAssets.find((a) => a.id === action.assetId)
      if (action.type === "audio") {
        const all = action.action !== "play" && !action.assetId
        return `${VERBS[action.action]}Sound: ${all ? "all sounds" : (asset?.name ?? action.label ?? "none selected")}`
      }
      if (action.action !== "play") return `${VERBS[action.action]}projection`
      if (action.mode === "color") return `Screen colour ${action.color ?? ""}`
      return `Projection: ${asset?.name ?? action.label ?? "none selected"}`
    }
  }
}

/** True when the cue does nothing on stage: it only marks a moment. */
export const isEmptyCue = (cue: Cue) => cue.actions.length === 0

/** What a cue without action is for. */
export function describeEmptyCue(scene: Scene, index: number) {
  if (index === 0 && scene.stopMedia) return STOPS_MEDIA
  return scene.cues[index].trigger.type === "go"
    ? "Only waits for GO: nothing changes on stage"
    : "Only waits: nothing changes on stage"
}

/** What the first cue of a scene does when the scene has `stopMedia`. */
export const STOPS_MEDIA = "Stops the sounds and the projection"
