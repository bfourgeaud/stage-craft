import { whenRecoveryIdle } from "@/lib/recovery"
import { useLivePrepStore } from "@/lib/stores/live-prep-store"
import { errorMessage } from "@/lib/stores/notification-store"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { settleUnsavedChanges } from "@/lib/unsaved-changes"
import { getVersion } from "@tauri-apps/api/app"
import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { z } from "zod"
import { create } from "zustand"
import { Events } from "../constants"

/** `Channel` in `app_update.rs`. */
const UPDATE_CHANNELS = ["stable", "prerelease", "preview"] as const
export type UpdateChannel = (typeof UPDATE_CHANNELS)[number]

/** `AvailableUpdate` in `app_update.rs`. */
export interface AvailableUpdate {
  version: string
  url: string
}

/** `Progress` in `app_update.rs`. */
const progressSchema = z.object({
  downloaded: z.number(),
  total: z.number().nullable(),
})

type UpdatePhase =
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  | "downloading"
  /** Downloaded and verified, waiting for the restart. */
  | "ready"
  | "installing"

interface UpdateState {
  isOpen: boolean
  currentVersion: string | null
  channel: UpdateChannel
  phase: UpdatePhase
  available: AvailableUpdate | null
  /** 0 to 100. */
  progress: number
  error: string | null
  setOpen: (open: boolean) => void
  /** Reads the version, then looks for an update without bothering anyone. */
  checkAtStartup: () => Promise<void>
  check: () => Promise<void>
  setChannel: (channel: UpdateChannel) => Promise<void>
  /** Downloads the update if needed, then installs it and restarts. */
  install: () => Promise<void>
  cancelDownload: () => Promise<void>
}

const CHANNEL_KEY = "update_channel"

const savedChannel = (): UpdateChannel | null => {
  const saved = localStorage.getItem(CHANNEL_KEY)
  return UPDATE_CHANNELS.find((channel) => channel === saved) ?? null
}

/** The channel a version was published on, from its number (`release.mjs`). */
export const channelOf = (version: string): UpdateChannel =>
  version.endsWith(".dev")
    ? "preview"
    : version.includes("-")
      ? "prerelease"
      : "stable"

/** Whether the phase must not be interrupted by another check. */
const isBusy = (phase: UpdatePhase) =>
  phase === "checking" || phase === "downloading" || phase === "installing"

export const useUpdateStore = create<UpdateState>()((set, get) => ({
  isOpen: false,
  currentVersion: null,
  channel: savedChannel() ?? "stable",
  phase: "idle",
  available: null,
  progress: 0,
  error: null,

  setOpen: (isOpen) => {
    // Closing the dialog during the download would hide the restart to come.
    if (!isOpen && isBusy(get().phase) && get().phase !== "checking") return
    set({ isOpen })
  },

  checkAtStartup: async () => {
    try {
      const currentVersion = await getVersion()
      set({
        currentVersion,
        // Until a channel is chosen, follow the one this version comes from.
        channel: savedChannel() ?? channelOf(currentVersion),
      })
    } catch (error) {
      console.warn("[Update] Version unknown:", error)
    }
    // A development build is not installed: there is nothing to update.
    if (import.meta.env.DEV) return

    await get().check()
    const { available, error } = get()
    // No network in the theatre is not a problem worth showing.
    if (error) {
      console.info("[Update] Startup check:", error)
      set({ error: null })
    }
    // Nothing opens over a show being prepared or played: the button of the
    // sidebar tells it.
    const isShowTime =
      usePlaybackStore.getState().isLive ||
      useLivePrepStore.getState().phase !== "idle"
    if (available && !isShowTime) set({ isOpen: true })
  },

  check: async () => {
    if (isBusy(get().phase)) return
    set({ phase: "checking", error: null, available: null })
    try {
      const available = await invoke<AvailableUpdate | null>(
        "check_app_update",
        { channel: get().channel },
      )
      set({ available, phase: available ? "available" : "up-to-date" })
    } catch (error) {
      set({ phase: "idle", error: errorMessage(error) })
    }
  },

  setChannel: async (channel) => {
    if (isBusy(get().phase) || channel === get().channel) return
    localStorage.setItem(CHANNEL_KEY, channel)
    set({ channel })
    await get().check()
  },

  install: async () => {
    const { phase } = get()
    if (phase !== "available" && phase !== "ready") return
    set({ error: null })

    if (phase === "available") {
      set({ phase: "downloading", progress: 0 })
      let unlisten: (() => void) | undefined
      try {
        unlisten = await listen(Events.APP_UPDATE_PROGRESS, ({ payload }) => {
          const parsed = progressSchema.safeParse(payload)
          if (!parsed.success || !parsed.data.total) return
          const { downloaded, total } = parsed.data
          set({ progress: Math.min(100, (downloaded / total) * 100) })
        })
        const done = await invoke<boolean>("download_app_update")
        set({ phase: done ? "ready" : "available" })
        if (!done) return
      } catch (error) {
        set({ phase: "available", error: errorMessage(error) })
        return
      } finally {
        unlisten?.()
      }
    }

    try {
      if (!(await settleUnsavedChanges("Save changes before updating?"))) return
      set({ phase: "installing" })
      await whenRecoveryIdle()
      // Closes StageCraft: what follows only runs if it could not start.
      await invoke("install_app_update")
    } catch (error) {
      set({ phase: "ready", error: errorMessage(error) })
    }
  },

  cancelDownload: async () => {
    if (get().phase === "downloading") await invoke("cancel_app_update")
  },
}))
