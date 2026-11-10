import type { MediaAsset } from "@/lib/types"
import { invoke } from "@tauri-apps/api/core"
import { create } from "zustand"
import { runTask } from "./activity-store"
import { errorMessage, notify } from "./notification-store"

export type MediaFileStatus = "found" | "missing" | "unreachable"
export type MediaProblem = Exclude<MediaFileStatus, "found">

/** Never blocks: a path that takes too long comes back as "unreachable". */
export const checkMediaFiles = (paths: string[]) =>
  invoke<MediaFileStatus[]>("check_media_files", { paths })

interface MediaStatusState {
  /** Assets whose file could not be reached, by asset id. */
  problems: Record<string, MediaProblem>
  isChecking: boolean
  isRelinkOpen: boolean
  /** Runs in the background, and opens the relink dialog if a file is missing. */
  check: (assets: MediaAsset[]) => Promise<void>
  markFound: (assetIds: string[]) => void
  setRelinkOpen: (open: boolean) => void
  reset: () => void
}

// A check can outlive its project: only the latest one may publish its result.
let latestCheck = 0

export const useMediaStatusStore = create<MediaStatusState>()((set, get) => ({
  problems: {},
  isChecking: false,
  isRelinkOpen: false,

  check: async (assets) => {
    const check = ++latestCheck
    const local = assets.filter((asset) => asset.source === "local")
    set({ isChecking: true })

    try {
      const statuses = await runTask("Checking media files…", () =>
        checkMediaFiles(local.map((asset) => asset.url)),
      )
      if (check !== latestCheck) return

      const problems: Record<string, MediaProblem> = {}
      local.forEach((asset, index) => {
        const status = statuses[index]
        if (status !== "found") problems[asset.id] = status
      })
      set({
        problems,
        isChecking: false,
        isRelinkOpen: Object.keys(problems).length > 0,
      })
    } catch (error) {
      if (check !== latestCheck) return
      set({ isChecking: false })
      notify({
        severity: "warning",
        source: "project",
        key: "media-check",
        title: "Could not check the media files",
        detail: errorMessage(error),
      })
    }
  },

  markFound: (assetIds) => {
    const problems = { ...get().problems }
    assetIds.forEach((id) => delete problems[id])
    set({
      problems,
      isRelinkOpen: get().isRelinkOpen && Object.keys(problems).length > 0,
    })
  },

  setRelinkOpen: (open) => set({ isRelinkOpen: open }),

  reset: () => {
    latestCheck++
    set({ problems: {}, isChecking: false, isRelinkOpen: false })
  },
}))
