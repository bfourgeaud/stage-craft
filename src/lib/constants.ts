import { FixtureChannel, Project } from "./types"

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
]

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
