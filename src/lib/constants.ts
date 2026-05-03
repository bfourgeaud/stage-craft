import { FixtureChannel, FixtureDefinition, Project, Transition } from "./types"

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
]

export enum Events {
  SHOW_MEDIA = "show-media",
  PLAY_MEDIA = "play-media",
  PAUSE_MEDIA = "pause-media",
  STOP_MEDIA = "stop-media",
  PROJECTION_READY = "projection-ready",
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
    channels: [
      { offset: 0, label: "Intensity", type: "intensity", defaultValue: 0 },
    ],
  },
  rgb: {
    name: "RGB",
    channelCount: 3,
    channels: [
      { offset: 0, label: "Red", type: "red", defaultValue: 0 },
      { offset: 1, label: "Green", type: "green", defaultValue: 0 },
      { offset: 2, label: "Blue", type: "blue", defaultValue: 0 },
    ],
  },
  rgbw: {
    name: "RGBW",
    channelCount: 4,
    channels: [
      { offset: 0, label: "Red", type: "red", defaultValue: 0 },
      { offset: 1, label: "Green", type: "green", defaultValue: 0 },
      { offset: 2, label: "Blue", type: "blue", defaultValue: 0 },
      { offset: 3, label: "White", type: "white", defaultValue: 0 },
    ],
  },
  par: {
    name: "PAR",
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
    name: "Moving Head",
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
}
