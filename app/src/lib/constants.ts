import {
  ChannelType,
  FixtureDefinition,
  MediaAssetType,
  Project,
  Transition,
} from "./types"
import { DEFAULT_STAGE } from "./stage-measure"

export const MEDIA_EXTENSIONS: Record<MediaAssetType, string[]> = {
  audio: ["mp3", "wav", "ogg", "aac", "flac", "m4a"],
  video: ["mp4", "webm", "mkv", "mov", "avi"],
  image: ["png", "jpg", "jpeg", "webp", "gif", "svg", "avif"],
}

export const CHANNEL_TYPES: {
  value: ChannelType
  label: string
  color: string
  /** Only comes with a library definition: alone, it would not say enough. */
  libraryOnly?: boolean
}[] = [
  { value: "intensity", label: "Intensity", color: "bg-node-light" },
  { value: "red", label: "Red", color: "bg-red-500" },
  { value: "green", label: "Green", color: "bg-green-500" },
  { value: "blue", label: "Blue", color: "bg-blue-500" },
  { value: "white", label: "White", color: "bg-white border border-muted" },
  { value: "warm-white", label: "Warm white", color: "bg-orange-200" },
  { value: "cold-white", label: "Cold white", color: "bg-sky-100" },
  { value: "amber", label: "Amber", color: "bg-amber-500" },
  { value: "uv", label: "UV", color: "bg-violet-700" },
  { value: "lime", label: "Lime", color: "bg-lime-400" },
  { value: "indigo", label: "Indigo", color: "bg-indigo-600" },
  { value: "cyan", label: "Cyan", color: "bg-cyan-400" },
  { value: "magenta", label: "Magenta", color: "bg-fuchsia-500" },
  { value: "yellow", label: "Yellow", color: "bg-yellow-300" },
  {
    value: "color",
    label: "Colour presets",
    color: "bg-pink-400",
    libraryOnly: true,
  },
  {
    value: "color-temperature",
    label: "Colour temperature",
    color: "bg-orange-300",
    libraryOnly: true,
  },
  { value: "strobe", label: "Strobe", color: "bg-yellow-500" },
  { value: "pan", label: "Pan", color: "bg-purple-500" },
  { value: "pan-fine", label: "Pan fine", color: "bg-purple-300" },
  { value: "tilt", label: "Tilt", color: "bg-violet-500" },
  { value: "tilt-fine", label: "Tilt fine", color: "bg-violet-300" },
  { value: "zoom", label: "Zoom", color: "bg-teal-500" },
  { value: "iris", label: "Iris", color: "bg-teal-400" },
  { value: "frost", label: "Frost", color: "bg-teal-200" },
  { value: "focus", label: "Focus", color: "bg-slate-400" },
  { value: "gobo", label: "Gobo", color: "bg-emerald-500" },
  {
    value: "gobo-rotation",
    label: "Gobo rotation",
    color: "bg-emerald-300",
  },
  { value: "prism", label: "Prism", color: "bg-emerald-700" },
  { value: "speed", label: "Speed", color: "bg-slate-500" },
  { value: "fog", label: "Fog", color: "bg-slate-300" },
  { value: "fine", label: "Fine (other)", color: "bg-muted-foreground" },
  { value: "mode", label: "Mode", color: "bg-slate-500" },
  { value: "custom", label: "Custom", color: "bg-muted-foreground" },
  { value: "empty", label: "Empty", color: "bg-background" },
]

export enum Events {
  SHOW_MEDIA = "show-media",
  PLAY_MEDIA = "play-media",
  PAUSE_MEDIA = "pause-media",
  STOP_MEDIA = "stop-media",
  /** Projection → main window: a video played to its end. */
  MEDIA_ENDED = "media-ended",
  /** Projection → main window: a media that cannot be shown. */
  MEDIA_FAILED = "media-failed",
  /** Projection → main window: where the video is (`MediaProgressEvent`). */
  MEDIA_PROGRESS = "media-progress",
  /** Rust → main window: a sound ended (`audio.rs`, `AudioEnded`). */
  AUDIO_ENDED = "audio-ended",
  /** Rust → main window: where the show is (`cues.rs`, `Snapshot`). */
  PLAYBACK_STATE = "playback-state",
  /** Rust → main window: what a cue did (`playback.rs`, `ActionEvent`). */
  PLAYBACK_ACTION = "playback-action",
  /** Rust → main window: masters changed elsewhere (`levels.rs`, `Levels`). */
  LEVELS = "levels",
  /** Rust → main window: controllers and their setup (`midi.rs`). */
  MIDI_STATE = "midi-state",
  /** Rust → main window: what a controller asks of the UI (`midi.rs`). */
  MIDI_REQUEST = "midi-request",
  PROJECTION_READY = "projection-ready",
  SET_MEDIA_VOLUME = "set-media-volume",
  APP_NOTIFICATION = "app-notification",
  DMX_LINK = "dmx-link",
  DMX_HEALTH = "dmx-health",
  DMX_FIRMWARE_PROGRESS = "dmx-firmware-progress",
  PROJECT_PACK_PROGRESS = "project-pack-progress",
  LIVE_MEDIA_PROGRESS = "live-media-progress",
  /** Rust → main window: download of an update (`app_update.rs`). */
  APP_UPDATE_PROGRESS = "app-update-progress",
  PRELOAD_PROJECTION = "preload-projection",
  PROJECTION_PRELOADED = "projection-preloaded",
}

export const DEFAULT_TRANSITION: Transition = {
  duration: 2,
  easing: "ease-in-out",
}

export const DEFAULT_PROJECT: Omit<Project, "id"> = {
  name: "New project",
  description: "",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  fixtures: [],
  scenes: [],
  presets: [],
  mediaAssets: [],
  stage: DEFAULT_STAGE,
  setPieces: [],
}

// Fixture Templates
export const FIXTURE_TEMPLATES: Record<string, FixtureDefinition> = {
  dimmer: {
    name: "Dimmer",
    channelCount: 1,
    channels: [{ offset: 0, label: "Intensity", type: "intensity" }],
    layout: { type: "line", spacing: 2 },
  },
  rgb: {
    name: "RGB",
    channelCount: 3,
    channels: [
      { offset: 0, label: "Red", type: "red" },
      { offset: 1, label: "Green", type: "green" },
      { offset: 2, label: "Blue", type: "blue" },
    ],
    layout: { type: "line", spacing: 2 },
  },
  rgbw: {
    name: "RGBW",
    channelCount: 4,
    channels: [
      { offset: 0, label: "Red", type: "red" },
      { offset: 1, label: "Green", type: "green" },
      { offset: 2, label: "Blue", type: "blue" },
      { offset: 3, label: "White", type: "white" },
    ],
    layout: { type: "line", spacing: 2 },
  },
  par: {
    name: "PAR",
    channelCount: 7,
    channels: [
      { offset: 0, label: "Intensity", type: "intensity" },
      { offset: 1, label: "Red", type: "red" },
      { offset: 2, label: "Green", type: "green" },
      { offset: 3, label: "Blue", type: "blue" },
      { offset: 4, label: "White", type: "white" },
      { offset: 5, label: "Strobe", type: "strobe" },
      { offset: 6, label: "Mode", type: "mode" },
    ],
    layout: { type: "line", spacing: 2 },
  },
  "moving-head": {
    name: "Moving Head",
    channelCount: 16,
    channels: [
      { offset: 0, label: "Pan", type: "pan" },
      { offset: 1, label: "Pan Fine", type: "pan-fine" },
      { offset: 2, label: "Tilt", type: "tilt" },
      { offset: 3, label: "Tilt Fine", type: "tilt-fine" },
      { offset: 4, label: "Intensity", type: "intensity" },
      { offset: 5, label: "Red", type: "red" },
      { offset: 6, label: "Green", type: "green" },
      { offset: 7, label: "Blue", type: "blue" },
      { offset: 8, label: "White", type: "white" },
      { offset: 9, label: "Strobe", type: "strobe" },
      { offset: 10, label: "Gobo", type: "gobo" },
      { offset: 11, label: "Gobo Rotation", type: "gobo-rotation" },
      { offset: 12, label: "Prism", type: "prism" },
      { offset: 13, label: "Focus", type: "focus" },
      { offset: 14, label: "Speed", type: "speed" },
      { offset: 15, label: "Mode", type: "mode" },
    ],
    layout: { type: "line", spacing: 2 },
  },
}
