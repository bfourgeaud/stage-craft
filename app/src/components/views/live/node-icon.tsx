import type {
  AudioData,
  LightPresetData,
  Project,
  SceneNode,
  VideoData,
} from "@/lib/types"
import {
  Clock,
  Hand,
  Image as ImageIcon,
  Lightbulb,
  Music,
  Palette,
  Play,
  Video,
} from "lucide-react"

export function nodeIcon(node: SceneNode | undefined) {
  if (!node) return null
  switch (node.type) {
    case "light-preset":
      return <Lightbulb className="size-4 shrink-0 text-node-light" />
    case "trigger":
      return <Hand className="size-4 shrink-0 text-node-trigger" />
    case "audio":
      return <Music className="size-4 shrink-0 text-node-audio" />
    case "video": {
      const mode = (node.data as VideoData).mode
      if (mode === "image")
        return <ImageIcon className="size-4 shrink-0 text-node-video" />
      if (mode === "color")
        return <Palette className="size-4 shrink-0 text-node-video" />
      return <Video className="size-4 shrink-0 text-node-video" />
    }
    case "delay":
      return <Clock className="size-4 shrink-0 text-node-delay" />
    default:
      return <Play className="size-4 shrink-0 text-node-start" />
  }
}

const ACTIONS = { play: "", pause: "Pause ", stop: "Stop " } as const

/**
 * What a node does, in words: the generic labels ("Audio Cue") say little,
 * the preset or the media it plays says what will happen on stage.
 */
export function describeNode(node: SceneNode, project: Project | null) {
  const asset = (id?: string) =>
    project?.mediaAssets.find((a) => a.id === id)?.name
  switch (node.type) {
    case "light-preset": {
      const data = node.data as LightPresetData
      const preset = project?.presets.find((p) => p.id === data.presetId)
      return `Light: ${preset?.label ?? data.label}`
    }
    case "audio": {
      const data = node.data as AudioData
      return `${ACTIONS[data.action]}Sound: ${asset(data.assetId) ?? (data.action === "play" ? data.label : "all sounds")}`
    }
    case "video": {
      const data = node.data as VideoData
      if (data.action !== "play") return `${ACTIONS[data.action]}projection`
      if (data.mode === "color") return `Screen colour ${data.color ?? ""}`
      return `Projection: ${asset(data.assetId) ?? data.label}`
    }
    case "delay":
      return `Wait ${node.data.type === "delay" ? node.data.duration : ""} s`
    case "trigger":
      return "Your cue (GO)"
    default:
      return node.data.label
  }
}
