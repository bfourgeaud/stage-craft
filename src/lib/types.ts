// DMX Types
export interface DMXChannel {
  channel: number
  value: number
  label?: string
}

export interface DMXFixture {
  id: string
  name: string
  type: FixtureType
  startChannel: number
  channelCount: number
  channels: FixtureChannel[]
  // Stage position (0-100 for percentage-based positioning)
  stagePosition?: {
    x: number
    y: number
  }
}

export interface FixtureChannel {
  offset: number
  label: string
  type:
    | "intensity"
    | "red"
    | "green"
    | "blue"
    | "white"
    | "pan"
    | "tilt"
    | "strobe"
    | "mode"
    | "custom"
  defaultValue: number
}

export type FixtureType =
  | "dimmer"
  | "rgb"
  | "rgbw"
  | "moving-head"
  | "par"
  | "custom"

export interface DMXUniversePreset {
  id: string
  label: string
  universe: Record<number, number>
}

// Project Types
export interface Project {
  id: string
  name: string
  description: string
  createdAt: string
  updatedAt: string
  fixtures: DMXFixture[]
  presets: DMXUniversePreset[]
  scenes: Scene[]
  mediaAssets: MediaAsset[]
}

export type MediaAssetType = "audio" | "video" | "image"

export interface MediaAsset {
  id: string
  name: string
  type: MediaAssetType
  source: "local" | "url"
  url: string
  duration?: number
}

// Scene Editor Types
export interface Scene {
  id: string
  name: string
  nodes: SceneNode[]
  edges: SceneEdge[]
}

export interface SceneNode {
  id: string
  type: NodeType
  position: { x: number; y: number }
  data: NodeData
}

export type NodeType =
  | "light-preset"
  | "transition"
  | "audio"
  | "video"
  | "delay"
  | "condition"
  | "start"

export type NodeData =
  | LightPresetData
  | TransitionData
  | AudioData
  | VideoData
  | DelayData
  | ConditionData
  | StartData

export interface LightPresetData {
  type: "light-preset"
  label: string
  fixtures: {
    fixtureId: string
    channels: { offset: number; value: number }[]
  }[]
}

export interface TransitionData {
  type: "transition"
  label: string
  duration: number
  easing: "linear" | "ease-in" | "ease-out" | "ease-in-out"
  targetPresetId?: string
}

export interface AudioData {
  type: "audio"
  label: string
  assetId?: string
  volume: number
  loop: boolean
  action: "play" | "pause" | "stop"
}

export interface VideoData {
  type: "video"
  label: string
  assetId?: string
  volume: number
  loop: boolean
  action: "play" | "pause" | "stop"
}

export interface DelayData {
  type: "delay"
  label: string
  duration: number
}

export interface ConditionData {
  type: "condition"
  label: string
  conditionType: "manual" | "time" | "audio-end" | "video-end"
  value?: number
}

export interface StartData {
  type: "start"
  label: string
  autoFollow: boolean
  stopMedia: boolean
  instructions?: string
}

export interface SceneEdge {
  id: string
  source: string
  target: string
  sourceHandle?: string
  targetHandle?: string
}

// Playback Types
export interface PlaybackState {
  isPlaying: boolean
  currentSceneId: string | null
  currentNodeId: string | null
  startTime: number | null
  dmxOutput: number[]
}

// Fixture Templates
export const FIXTURE_TEMPLATES: Record<
  FixtureType,
  Omit<DMXFixture, "id" | "name" | "startChannel">
> = {
  dimmer: {
    type: "dimmer",
    channelCount: 1,
    channels: [
      { offset: 0, label: "Intensity", type: "intensity", defaultValue: 0 },
    ],
  },
  rgb: {
    type: "rgb",
    channelCount: 3,
    channels: [
      { offset: 0, label: "Red", type: "red", defaultValue: 0 },
      { offset: 1, label: "Green", type: "green", defaultValue: 0 },
      { offset: 2, label: "Blue", type: "blue", defaultValue: 0 },
    ],
  },
  rgbw: {
    type: "rgbw",
    channelCount: 4,
    channels: [
      { offset: 0, label: "Red", type: "red", defaultValue: 0 },
      { offset: 1, label: "Green", type: "green", defaultValue: 0 },
      { offset: 2, label: "Blue", type: "blue", defaultValue: 0 },
      { offset: 3, label: "White", type: "white", defaultValue: 0 },
    ],
  },
  par: {
    type: "par",
    channelCount: 7,
    channels: [
      { offset: 0, label: "Intensity", type: "intensity", defaultValue: 0 },
      { offset: 1, label: "Red", type: "red", defaultValue: 0 },
      { offset: 2, label: "Green", type: "green", defaultValue: 0 },
      { offset: 3, label: "Blue", type: "blue", defaultValue: 0 },
      { offset: 4, label: "White", type: "white", defaultValue: 0 },
      { offset: 5, label: "Strobe", type: "strobe", defaultValue: 0 },
      { offset: 6, label: "Mode", type: "mode", defaultValue: 0 },
    ],
  },
  "moving-head": {
    type: "moving-head",
    channelCount: 16,
    channels: [
      { offset: 0, label: "Pan", type: "pan", defaultValue: 128 },
      { offset: 1, label: "Pan Fine", type: "custom", defaultValue: 0 },
      { offset: 2, label: "Tilt", type: "tilt", defaultValue: 128 },
      { offset: 3, label: "Tilt Fine", type: "custom", defaultValue: 0 },
      { offset: 4, label: "Intensity", type: "intensity", defaultValue: 0 },
      { offset: 5, label: "Red", type: "red", defaultValue: 0 },
      { offset: 6, label: "Green", type: "green", defaultValue: 0 },
      { offset: 7, label: "Blue", type: "blue", defaultValue: 0 },
      { offset: 8, label: "White", type: "white", defaultValue: 0 },
      { offset: 9, label: "Strobe", type: "strobe", defaultValue: 0 },
      { offset: 10, label: "Gobo", type: "custom", defaultValue: 0 },
      { offset: 11, label: "Gobo Rotation", type: "custom", defaultValue: 0 },
      { offset: 12, label: "Prism", type: "custom", defaultValue: 0 },
      { offset: 13, label: "Focus", type: "custom", defaultValue: 128 },
      { offset: 14, label: "Speed", type: "custom", defaultValue: 0 },
      { offset: 15, label: "Mode", type: "mode", defaultValue: 0 },
    ],
  },
  custom: {
    type: "custom",
    channelCount: 1,
    channels: [
      { offset: 0, label: "Channel 1", type: "custom", defaultValue: 0 },
    ],
  },
}
