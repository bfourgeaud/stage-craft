import { temporal } from "zundo"
import { create } from "zustand"
import { immer } from "zustand/middleware/immer"
import { useShallow } from "zustand/react/shallow"
import { createDefaultProjectSlice } from "./slices/default-slice"
import { createFixtureSlice } from "./slices/fixture-slice"
import { createMediaSlice } from "./slices/media-slice"
import { createPresetSlice } from "./slices/preset-slice"
import { createSceneSlice } from "./slices/scene-slice"
import { createSceneNodeSlice } from "./slices/sceneNode-slice"
import { ProjectState } from "./types"

export const useProjectStore = create<ProjectState>()(
  temporal(
    immer((...a) => ({
      ...createDefaultProjectSlice(...a),
      ...createMediaSlice(...a),
      ...createPresetSlice(...a),
      ...createSceneSlice(...a),
      ...createFixtureSlice(...a),
      ...createSceneNodeSlice(...a),
    })),
    { limit: 100 },
  ),
)

export const useProjectStoreShallow = <U>(
  selector: (state: ProjectState) => U,
): U => useProjectStore(useShallow(selector))

export const useProjectHistory = () => useProjectStore.temporal.getState()
