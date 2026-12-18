import {
  FixtureChannel,
  FixtureDefinition,
  MediaAssetType,
  Project,
  Transition,
} from "./types"

export const MEDIA_EXTENSIONS: Record<MediaAssetType, string[]> = {
  audio: ["mp3", "wav", "ogg", "aac", "flac", "m4a"],
  video: ["mp4", "webm", "mkv", "mov", "avi"],
  image: ["png", "jpg", "jpeg", "webp", "gif", "svg", "avif"],
}

export const CHANNEL_TYPES: {
  value: FixtureChannel["type"]
  label: string
  color: string
}[] = [
  { value: "intensity", label: "Intensity", color: "bg-node-light" },
  { value: "red", label: "Red", color: "bg-red-500" },
  { value: "green", label: "Green", color: "bg-green-500" },
  { value: "blue", label: "Blue", color: "bg-blue-500" },
  { value: "white", label: "White", color: "bg-white" },
  { value: "pan", label: "Pan", color: "bg-purple-500" },
  { value: "tilt", label: "Tilt", color: "bg-violet-500" },
  { value: "strobe", label: "Strobe", color: "bg-yellow-500" },
  { value: "mode", label: "Mode", color: "bg-slate-500" },
  { value: "custom", label: "Custom", color: "bg-muted-foreground" },
  { value: "empty", label: "Empty", color: "bg-background" },
] as const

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
      { offset: 1, label: "Pan Fine", type: "custom" },
      { offset: 2, label: "Tilt", type: "tilt" },
      { offset: 3, label: "Tilt Fine", type: "custom" },
      { offset: 4, label: "Intensity", type: "intensity" },
      { offset: 5, label: "Red", type: "red" },
      { offset: 6, label: "Green", type: "green" },
      { offset: 7, label: "Blue", type: "blue" },
      { offset: 8, label: "White", type: "white" },
      { offset: 9, label: "Strobe", type: "strobe" },
      { offset: 10, label: "Gobo", type: "custom" },
      { offset: 11, label: "Gobo Rotation", type: "custom" },
      { offset: 12, label: "Prism", type: "custom" },
      { offset: 13, label: "Focus", type: "custom" },
      { offset: 14, label: "Speed", type: "custom" },
      { offset: 15, label: "Mode", type: "mode" },
    ],
    layout: { type: "line", spacing: 2 },
  },
}
