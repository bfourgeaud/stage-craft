// DMX Types
export interface DMXChannel {
  channel: number
  value: number
  label?: string
}

export type FixtureLayoutType = "line" | "grid" | "circle"
export const LAYOUT_TYPES: FixtureLayoutType[] = ["line", "grid", "circle"]

export type RenderPoint = {
  id: string
  sourceId: string
  label: string
}

export interface FixtureLayout {
  type: FixtureLayoutType
  spacing: number
}

export interface DMXFixture {
  id: string
  name: string
  startChannel: number
  channelCount: number
  layout: FixtureLayout
  channels: (FixtureChannel | FixtureChannelGroup)[]
  // Stage position (0-100 for percentage-based positioning)
  stagePosition?: {
    x: number
    y: number
  }
}

export type FixtureDefinition = Omit<
  DMXFixture,
  "id" | "startChannel" | "stagePosition"
> & {
  isBuiltIn?: boolean
  manufacturer?: string
}

export enum ChannelType {
  INTENSITY = "intensity",
  RED = "red",
  GREEN = "green",
  BLUE = "blue",
  WHITE = "white",
  PAN = "pan",
  TILT = "tilt",
  STROBE = "strobe",
  MODE = "mode",
  CUSTOM = "custom",
  EMPTY = "empty",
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
    | "empty"
}

export interface FixtureChannelGroup {
  id: string
  label: string
  type: "group"
  instances: number
  channels: FixtureChannel[]
}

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
  | "audio"
  | "video"
  | "delay"
  | "trigger"
  | "start"

export type NodeData =
  | LightPresetData
  | AudioData
  | VideoData
  | DelayData
  | TriggerData
  | StartData

export type EasingType = "linear" | "ease-in" | "ease-out" | "ease-in-out"
export interface Transition {
  duration: number
  easing: EasingType
}
export interface WithTransition {
  transition?: Transition
}

export interface LightPresetData extends WithTransition {
  type: "light-preset"
  label: string
  presetId?: string
}

export interface AudioData extends WithTransition {
  type: "audio"
  label: string
  assetId?: string
  volume: number
  loop: boolean
  action: "play" | "pause" | "stop"
}

export type ProjectionMode = "video" | "image" | "color"

export interface VideoData extends WithTransition {
  type: "video"
  label: string
  mode?: ProjectionMode
  assetId?: string
  color?: string
  volume: number
  loop: boolean
  action: "play" | "pause" | "stop"
}

export type ProjectionData = VideoData

export interface DelayData {
  type: "delay"
  label: string
  duration: number
}

export interface TriggerData {
  type: "trigger"
  label: string
  helpText?: string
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

export interface ActiveProcess {
  nodeId: string
  mediaId?: string
  /**
   * This playback of the media: the id returned by `play_audio`, or the
   * `timestamp` of the projection cue. Matched by the end events.
   */
  playId?: number
  type: "audio" | "video" | "light-preset"
  label: string
  startTime: number
  isPaused?: boolean
  volume?: number
  /** A fade-out runs; the process ends with it. */
  fadingOut?: boolean
}

export type MonitorDescriptor = {
  name: String
  width: number
  height: number
  is_primary: boolean
}
