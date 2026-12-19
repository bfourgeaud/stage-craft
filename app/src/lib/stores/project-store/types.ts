import { Project } from "@/lib/types"
import { Draft } from "immer"
import { StateCreator } from "zustand"
import { DefaultSlice } from "./slices/default-slice"
import { FixtureSlice } from "./slices/fixture-slice"
import { MediaSlice } from "./slices/media-slice"
import { PresetSlice } from "./slices/preset-slice"
import { SceneSlice } from "./slices/scene-slice"
import { CueSlice } from "./slices/cue-slice"
import { StageSlice } from "./slices/stage-slice"

export type ProjectStateCreator<T> = StateCreator<
  ProjectState,
  [["zustand/immer", never]],
  [],
  T
>

export type ProjectState = MediaSlice &
  DefaultSlice &
  PresetSlice &
  SceneSlice &
  FixtureSlice &
  CueSlice &
  StageSlice

export type ProjectUpdater = (project: Draft<Project>) => void
