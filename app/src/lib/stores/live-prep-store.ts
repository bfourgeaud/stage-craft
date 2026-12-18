import { Events } from "@/lib/constants"
import {
  clearPlaybackPaths,
  forPlayback,
  preloadProjection,
  setPlaybackPaths,
} from "@/lib/live-media"
import { findBrokenReferences } from "@/lib/project-file"
import type { MediaAsset } from "@/lib/types"
import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { create } from "zustand"
import { useDMXStore } from "./dmx-store"
import { checkMediaFiles } from "./media-status-store"
import { midiProblems } from "./midi-store"
import { errorMessage } from "./notification-store"
import { usePlaybackStore } from "./playback-store"
import { useProjectStore } from "./project-store"

/** Above this, sounds are read from the (local) disk instead of memory. */
const AUDIO_MEMORY_BUDGET_BYTES = 512 * 1024 * 1024

export type PrepStepId = "check" | "copy" | "audio" | "projection" | "visuals"
export type PrepStepStatus =
  "pending" | "running" | "done" | "warning" | "failed"

export interface PrepStep {
  id: PrepStepId
  label: string
  status: PrepStepStatus
  detail?: string
  /** 0 to 100, for steps that can measure it. */
  progress?: number
  /** What this step found wrong, in full: shown when the step is unfolded. */
  issues: string[]
}

interface PreparedMedia {
  id: string
  path: string
  copied: boolean
  error: string | null
}

interface LivePrepState {
  phase: "idle" | "running" | "review" | "failed"
  steps: PrepStep[]
  /**
   * Problems found on the way, all steps together: the operator decides
   * whether to go on. Each step also keeps its own (`issues`).
   */
  warnings: string[]
  error?: string
  /** Prepares the show, then goes live on its own if nothing is wrong. */
  start: () => Promise<void>
  confirm: () => void
  cancel: () => void
}

const STEPS: Pick<PrepStep, "id" | "label">[] = [
  { id: "check", label: "Checking the project" },
  { id: "copy", label: "Copying network media to this computer" },
  { id: "audio", label: "Loading sounds into memory" },
  { id: "projection", label: "Opening the projection window" },
  { id: "visuals", label: "Preparing images and trying videos" },
]

export const formatBytes = (bytes: number) => {
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(0)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

const plural = (count: number, word: string) =>
  `${count} ${word}${count > 1 ? "s" : ""}`

const listNames = (assets: MediaAsset[]) =>
  assets.map((asset) => asset.name).join(", ")

/** What stops the lights from following the show, in plain words. */
const dmxProblems = (): string[] => {
  const { isConnected, linkStatus, interfaceInfo } = useDMXStore.getState()
  if (!isConnected) {
    return ["No DMX interface is connected: the lights will not respond."]
  }
  if (linkStatus === "reconnecting") {
    return [
      "The DMX interface is unplugged: StageCraft is trying to reconnect. Check its USB cable.",
    ]
  }
  // An Open DMX never answers: it is connected on the operator's word.
  if (linkStatus === "no-signal" && interfaceInfo?.kind !== "enttec-open-dmx") {
    return [
      `The DMX interface${interfaceInfo ? ` "${interfaceInfo.name}"` : ""} does not answer: the lights may not respond. Unplug it and plug it back in.`,
    ]
  }
  return []
}

interface AudioOutputStatus {
  available: boolean
  device: string | null
  lost: boolean
  defaultDevice: string | null
}

/** The sound card, and what is wrong with it for the show, if anything. */
const checkAudioOutput = async (): Promise<{
  available: boolean
  device: string | null
  problem?: string
}> => {
  let status: AudioOutputStatus
  try {
    status = await invoke<AudioOutputStatus>("check_audio_output")
  } catch (error) {
    // The check itself failed: say so, but do not block the show on it.
    return {
      available: true,
      device: null,
      problem: `The audio output could not be checked: ${errorMessage(error)}.`,
    }
  }
  const { available, device, lost, defaultDevice } = status
  const named = device ? ` "${device}"` : ""
  if (!available) {
    return {
      available,
      device,
      problem:
        "No audio output was found when StageCraft started: the sounds will not play. Connect a sound card or speakers, then restart StageCraft.",
    }
  }
  if (lost) {
    return {
      available,
      device,
      problem: `The audio output${named} stopped working (unplugged?): the sounds will not be heard. Plug it back in, then restart StageCraft.`,
    }
  }
  if (defaultDevice) {
    return {
      available,
      device,
      problem: `The sounds will play on${named}, not on "${defaultDevice}", the current audio output of this computer. Restart StageCraft to use "${defaultDevice}".`,
    }
  }
  return { available, device }
}

/** Frees what was prepared for the show. The cache on disk is kept. */
export const releaseLiveMedia = () => {
  clearPlaybackPaths()
  invoke("clear_audio_preload").catch(() => {})
}

// Each run has a number: a cancelled run must not touch the state afterwards.
let currentRun = 0

export const useLivePrepStore = create<LivePrepState>()((set, get) => ({
  phase: "idle",
  steps: [],
  warnings: [],

  start: async () => {
    const project = useProjectStore.getState().project
    if (!project || get().phase !== "idle") return

    const run = ++currentRun
    const alive = () => run === currentRun
    const update = (id: PrepStepId, change: Partial<PrepStep>) =>
      alive() &&
      set((state) => ({
        steps: state.steps.map((step) =>
          step.id === id ? { ...step, ...change } : step,
        ),
      }))
    const warn = (id: PrepStepId, ...messages: string[]) =>
      alive() &&
      set((state) => ({
        warnings: [...state.warnings, ...messages],
        steps: state.steps.map((step) =>
          step.id === id
            ? { ...step, issues: [...step.issues, ...messages] }
            : step,
        ),
      }))

    set({
      phase: "running",
      steps: STEPS.map((step) => ({ ...step, status: "pending", issues: [] })),
      warnings: [],
      error: undefined,
    })

    try {
      // 1. Project
      update("check", { status: "running" })
      const local = project.mediaAssets.filter((a) => a.source === "local")
      const statuses = await checkMediaFiles(local.map((asset) => asset.url))
      if (!alive()) return
      const available = local.filter((_, i) => statuses[i] === "found")
      const unavailable = local.filter((_, i) => statuses[i] !== "found")

      const problems: string[] = []
      if (unavailable.length > 0) {
        problems.push(
          `${plural(unavailable.length, "media file")} not found, they will not play: ${listNames(unavailable)}.`,
        )
      }
      problems.push(...findBrokenReferences(project))
      for (const scene of project.scenes) {
        if (scene.cues.length === 0) {
          problems.push(`Scene "${scene.name}" has no cue: it plays nothing.`)
        }
      }
      problems.push(...dmxProblems(), ...midiProblems())
      warn("check", ...problems)
      update("check", {
        status: problems.length > 0 ? "warning" : "done",
        detail:
          problems.length > 0
            ? plural(problems.length, "problem")
            : `${plural(project.scenes.length, "scene")}, ${plural(project.mediaAssets.length, "media file")}`,
      })

      // 2. Local copies. A failure is not fatal: the originals are played.
      update("copy", { status: "running", progress: 0 })
      const stopProgress = await listen<{ done: number; total: number }>(
        Events.LIVE_MEDIA_PROGRESS,
        ({ payload: { done, total } }) =>
          total > 0 &&
          update("copy", {
            progress: (done / total) * 100,
            detail: `${formatBytes(done)} / ${formatBytes(total)}`,
          }),
      )
      try {
        const prepared = await invoke<PreparedMedia[]>("prepare_live_media", {
          items: available.map((asset) => ({ id: asset.id, path: asset.url })),
        })
        if (!alive()) return
        setPlaybackPaths(
          Object.fromEntries(prepared.map((media) => [media.id, media.path])),
        )

        const original = new Map(available.map((a) => [a.id, a.url]))
        const copied = prepared.filter((media) => media.copied).length
        const reused = prepared.filter(
          (media) => !media.copied && media.path !== original.get(media.id),
        ).length
        const failed = available.filter((asset) =>
          prepared.some((media) => media.id === asset.id && media.error),
        )
        if (failed.length > 0) {
          warn(
            "copy",
            `${plural(failed.length, "media file")} could not be copied and will be read from their original location: ${listNames(failed)}.`,
          )
        }
        update("copy", {
          status: failed.length > 0 ? "warning" : "done",
          progress: undefined,
          detail:
            copied + reused === 0
              ? "All media are already on this computer"
              : [
                  copied > 0 && `${copied} copied`,
                  reused > 0 && `${reused} already copied`,
                  failed.length > 0 && `${failed.length} failed`,
                ]
                  .filter(Boolean)
                  .join(", "),
        })
      } catch (error) {
        if (!alive()) return
        clearPlaybackPaths()
        warn(
          "copy",
          `Media could not be copied locally: ${errorMessage(error)}.`,
        )
        update("copy", {
          status: "warning",
          progress: undefined,
          detail: "Originals will be used",
        })
      } finally {
        stopProgress()
      }

      // 3. Sounds in memory
      update("audio", { status: "running" })
      const sounds = available
        .filter((asset) => asset.type === "audio")
        .map((asset) => ({ asset, path: forPlayback(asset).url }))
      const audioPaths = sounds.map((sound) => sound.path)
      const output = audioPaths.length > 0 ? await checkAudioOutput() : null
      if (!alive()) return
      if (audioPaths.length === 0) {
        update("audio", { status: "done", detail: "No sound in this project" })
      } else if (output && !output.available) {
        warn("audio", output.problem ?? "No audio output.")
        update("audio", { status: "failed", detail: "No audio output" })
      } else {
        if (output?.problem) warn("audio", output.problem)
        try {
          const preload = await invoke<{
            loaded: string[]
            bytes: number
            unplayable: { path: string; reason: string }[]
          }>("preload_audio", {
            paths: audioPaths,
            budgetBytes: AUDIO_MEMORY_BUDGET_BYTES,
          })
          // Recognised but silent files (HE-AAC…) would fail without a sound.
          for (const { path, reason } of preload.unplayable) {
            const names = sounds
              .filter((sound) => sound.path === path)
              .map((sound) => sound.asset.name)
            warn("audio", `"${names.join('", "')}" will not play: ${reason}`)
          }
          const fromDisk =
            new Set(audioPaths).size -
            preload.loaded.length -
            preload.unplayable.length
          update("audio", {
            status:
              preload.unplayable.length > 0 || output?.problem
                ? "warning"
                : "done",
            detail: [
              output?.device && `On ${output.device}`,
              `${plural(preload.loaded.length, "sound")} ready (${formatBytes(preload.bytes)})`,
              fromDisk > 0 && `${fromDisk} read from disk`,
              preload.unplayable.length > 0 &&
                `${preload.unplayable.length} unplayable`,
            ]
              .filter(Boolean)
              .join(", "),
          })
        } catch (error) {
          warn(
            "audio",
            `Sounds could not be loaded in memory: ${errorMessage(error)}.`,
          )
          update("audio", { status: "warning", detail: "Read from disk" })
        }
      }
      if (!alive()) return

      // 4. Projection window (asks for the screen when there are several)
      update("projection", { status: "running" })
      const opened = await usePlaybackStore.getState().init()
      if (!alive()) {
        if (opened) invoke("close_projection_window").catch(() => {})
        return
      }
      if (!opened) {
        get().cancel()
        return
      }
      update("projection", { status: "done" })

      // 5. Images decoded and videos tried in the projection window
      update("visuals", { status: "running" })
      const visuals = available
        .filter((asset) => asset.type !== "audio")
        .map((asset) => ({ asset, path: forPlayback(asset).url }))
      const pathsOf = (type: MediaAsset["type"]) =>
        visuals.filter((v) => v.asset.type === type).map((v) => v.path)
      const images = pathsOf("image")
      const videos = pathsOf("video")
      const failed = await preloadProjection(images, videos)
      if (!alive()) return
      if (failed === null) {
        warn(
          "visuals",
          "The projection window did not confirm the images and the videos: they will load when shown.",
        )
        update("visuals", { status: "warning", detail: "Not confirmed" })
      } else if (failed.length > 0) {
        for (const { path, reason } of failed) {
          const names = visuals
            .filter((v) => v.path === path)
            .map((v) => v.asset.name)
          warn("visuals", `"${names.join('", "')}" will not show: ${reason}.`)
        }
        update("visuals", {
          status: "warning",
          detail: `${visuals.length - failed.length} of ${visuals.length} ready`,
        })
      } else {
        update("visuals", {
          status: "done",
          detail:
            [
              images.length > 0 && plural(images.length, "image"),
              videos.length > 0 && plural(videos.length, "video"),
            ]
              .filter(Boolean)
              .join(", ") || "No image or video in this project",
        })
      }

      if (get().warnings.length === 0) get().confirm()
      else set({ phase: "review" })
    } catch (error) {
      if (!alive()) return
      set({ phase: "failed", error: errorMessage(error) })
    }
  },

  confirm: () => {
    currentRun++
    set({ phase: "idle" })
    void usePlaybackStore.getState().enterLive()
  },

  cancel: () => {
    currentRun++
    invoke("cancel_live_media_preparation").catch(() => {})
    // Closes the screen choice if it is still waiting for an answer.
    const playback = usePlaybackStore.getState()
    playback.monitorRequest?.resolve(undefined)
    usePlaybackStore.setState({
      monitorRequest: null,
      resumePoint: null,
      resumeMasters: null,
    })
    if (!playback.isLive) {
      invoke("close_projection_window").catch(() => {})
      releaseLiveMedia()
    }
    set({ phase: "idle" })
  },
}))
