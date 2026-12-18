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

// Show: one list of cues, played in order from one scene to the next. A scene
// is a heading in it: the trigger of its first cue says how it starts.
export interface Scene {
  id: string
  name: string
  /** Stops the sounds and the projection when its first cue plays. */
  stopMedia: boolean
  /** Shown to the operator while the scene plays. */
  instructions?: string
  cues: Cue[]
}

export interface Cue {
  id: string
  label?: string
  trigger: CueTrigger
  /** All started together. A cue without action only waits. */
  actions: CueAction[]
}

/** What starts a cue. */
export type CueTrigger =
  /** The operator presses GO, on `line` if any. */
  | { type: "go"; line?: string }
  /**
   * On its own, `delay` seconds after the cue before it, in the same scene or
   * not. The first cue of the show always waits for GO.
   */
  | { type: "follow"; delay: number }

export type CueAction = LightAction | AudioAction | ProjectionAction

export type EasingType = "linear" | "ease-in" | "ease-out" | "ease-in-out"
export interface Transition {
  duration: number
  easing: EasingType
}

interface ActionBase {
  id: string
  label?: string
  transition?: Transition
}

export interface LightAction extends ActionBase {
  type: "light-preset"
  presetId?: string
}

/** "resume" plays again what "pause" paused. */
export type MediaAction = "play" | "pause" | "resume" | "stop"

export interface AudioAction extends ActionBase {
  type: "audio"
  /** Without a sound, "pause" and "stop" apply to every sound. */
  assetId?: string
  volume: number
  loop: boolean
  action: MediaAction
}

export type ProjectionMode = "video" | "image" | "color"

export interface ProjectionAction extends ActionBase {
  type: "video"
  mode?: ProjectionMode
  assetId?: string
  color?: string
  volume: number
  loop: boolean
  action: MediaAction
}

// Playback Types
export interface ActiveProcess {
  /** The cue action that started it, or `live-<asset>` when played by hand. */
  actionId: string
  mediaId?: string
  /**
   * This playback of the media: the id returned by `play_audio`, or the
   * `timestamp` of the projection cue. Matched by the end events.
   */
  playId?: number
  presetId?: string
  type: "audio" | "video" | "light-preset"
  label: string
  startTime: number
  isPaused?: boolean
  /** Paused by a cue or by hand: not played again with the whole show. */
  isHeld?: boolean
  volume?: number
  /** A fade-out runs; the process ends with it. */
  fadingOut?: boolean
}

export type MonitorDescriptor = {
  name: string
  width: number
  height: number
  is_primary: boolean
}
