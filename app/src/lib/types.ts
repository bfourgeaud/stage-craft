// DMX Types
export interface DMXChannel {
  channel: number
  value: number
  label?: string
}

export type FixtureLayoutType = "line" | "grid" | "circle"
export const LAYOUT_TYPES: FixtureLayoutType[] = ["line", "grid", "circle"]

export interface FixtureLayout {
  type: FixtureLayoutType
  spacing: number
  /** Lamps per row of a grid, 3 without it. */
  columns?: number
}

/**
 * A place in the theatre, in metres, as measured on the stage: from the middle
 * of its front edge.
 */
export interface Place {
  /** From the centre line, towards the right as seen by the audience. */
  x: number
  /** From the edge of the stage, towards the audience: negative on the stage. */
  y: number
  /** Above the floor of the stage (not that of the house), 0 without it. */
  z?: number
}

/** Sizes of the stage and of what is shown around it, in metres. */
export interface StageArea {
  width: number
  depth: number
  /** Room on both sides of the stage and behind it. */
  wings: number
  /** Room in front of the stage, for the lights in the house. */
  house: number
}

export const SET_PIECE_KINDS = [
  "table",
  "chair",
  "stool",
  "sofa",
  "platform",
  "flat",
  "other",
] as const
export type SetPieceKind = (typeof SET_PIECE_KINDS)[number]

/** Something on the stage that is not a light. Sizes are in metres. */
export interface SetPiece {
  id: string
  name: string
  kind: SetPieceKind
  shape: "rectangle" | "round"
  /** Its centre. */
  x: number
  y: number
  width: number
  depth: number
  /** Its top, above the floor of the stage. */
  height: number
  /** In degrees, clockwise seen from above. */
  rotation: number
  /** Cannot be moved with the mouse. */
  locked: boolean
}

export interface DMXFixture {
  id: string
  name: string
  startChannel: number
  channelCount: number
  layout: FixtureLayout
  channels: (FixtureChannel | FixtureChannelGroup)[]
  /** Where the fixture is. Its height is that of its lamps, 4 m without it. */
  stagePosition?: Place
  /**
   * Where the fixture points. For a moving head: the direction it faces with
   * pan and tilt centred. The centre of the stage without it.
   */
  aim?: Place
  /**
   * For a moving head: it stands on its base, its head up. Otherwise it hangs,
   * its head down.
   */
  standing?: boolean
  /**
   * With `physical.separateLamps`: where each lamp points, in the order of the
   * lamps. `null` for one that has not been aimed, which follows `aim`.
   */
  lampAims?: (Place | null)[]
  /**
   * With `physical.separateLamps`: how the bar that holds the lamps is turned,
   * in degrees, clockwise. 0 has the first lamp on the left. Without it, the
   * bar lies across its light.
   */
  rotation?: number
  physical?: FixturePhysical
  /** Where the definition comes from. Without it, made by hand. */
  source?: FixtureSource
}

export interface FixturePhysical {
  /** Opening of the beam in degrees, when no channel controls it. */
  beamAngle?: number
  /** Colour temperature of a lamp without colour channels, in kelvin. */
  lampKelvin?: number
  /** Each lamp has its own bracket, and is aimed on its own. */
  separateLamps?: boolean
}

export interface FixtureSource {
  library: "open-fixture-library"
  /** "manufacturer/fixture" */
  key: string
  mode: string
}

export type FixtureDefinition = Omit<
  DMXFixture,
  | "id"
  | "startChannel"
  | "stagePosition"
  | "aim"
  | "standing"
  | "lampAims"
  | "rotation"
> & {
  isBuiltIn?: boolean
  manufacturer?: string
}

/** Colours a lamp can mix, each with its own channel. */
export const EMITTER_COLORS = [
  "red",
  "green",
  "blue",
  "white",
  "warm-white",
  "cold-white",
  "amber",
  "uv",
  "lime",
  "indigo",
  "cyan",
  "magenta",
  "yellow",
] as const
export type EmitterColor = (typeof EMITTER_COLORS)[number]

/** What a channel is mostly for. What each value does is in its `ranges`. */
export const CHANNEL_TYPE_VALUES = [
  "intensity",
  ...EMITTER_COLORS,
  "color",
  "color-temperature",
  "strobe",
  "pan",
  "pan-fine",
  "tilt",
  "tilt-fine",
  "zoom",
  "iris",
  "frost",
  "focus",
  "gobo",
  "gobo-rotation",
  "prism",
  "speed",
  "fog",
  "fine",
  "mode",
  "custom",
  "empty",
] as const
export type ChannelType = (typeof CHANNEL_TYPE_VALUES)[number]

export type StrobeShape =
  "strobe" | "pulse" | "ramp-up" | "ramp-down" | "ramp" | "random"

/** Values at the start and at the end of a range; in between, it is linear. */
export type Span = [from: number, to: number]

/** What a range of DMX values does to the light. */
export type ChannelEffect =
  /** 0 to 1 */
  | { kind: "dimmer"; level: Span }
  | { kind: "emitter"; color: EmitterColor; level: Span }
  | { kind: "shutter"; open: boolean }
  /** Without `hz`, another channel sets the speed. */
  | { kind: "strobe"; shape: StrobeShape; hz?: Span }
  | { kind: "strobe-speed"; hz: Span }
  /**
   * Hex colours shown together. `filter`: a colour wheel in front of the lamp;
   * otherwise it replaces the mix of the colour channels.
   */
  | { kind: "color"; colors: string[]; colorsEnd?: string[]; filter?: boolean }
  | { kind: "color-cycle"; colors: string[]; rpm: Span }
  | { kind: "color-temperature"; kelvin: Span }
  /** Degrees */
  | { kind: "pan" | "tilt"; angle: Span }
  /** Turns without end. Negative is counter-clockwise. */
  | { kind: "pan-spin" | "tilt-spin"; rpm: Span }
  /** Opening of the beam in degrees */
  | { kind: "zoom"; angle: Span }
  | { kind: "iris"; open: Span }
  | { kind: "frost"; amount: Span }
  | { kind: "gobo"; rpm?: Span }
  | { kind: "gobo-spin"; rpm: Span }
  | { kind: "prism" }
  /** The fixture plays on its own: what it shows cannot be known. */
  | { kind: "program" }

/** True while another channel of the fixture is between two values. */
export interface ChannelCondition {
  offset: number
  from: number
  to: number
}

export interface ChannelRange {
  /** DMX values, both included. */
  from: number
  to: number
  label: string
  effect?: ChannelEffect
  /** For a channel whose use depends on others: all of them must be true. */
  when?: ChannelCondition[]
}

export interface FixtureChannel {
  offset: number
  label: string
  type: ChannelType
  /** Without it, the usual behaviour of the type (see `fixture-channels.ts`). */
  ranges?: ChannelRange[]
  /** Value for normal use, when it is not 0. */
  defaultValue?: number
}

export interface FixtureChannelGroup {
  id: string
  label: string
  type: "group"
  instances: number
  channels: FixtureChannel[]
  /** Place of each lamp in a matrix of lamps, instead of the layout. */
  positions?: { x: number; y: number }[]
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
  stage: StageArea
  setPieces: SetPiece[]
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
