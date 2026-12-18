import type {
  MediaFailedEvent,
  ShowMediaEvent,
  StopMediaEvent,
} from "@/components/views/projection"
import type {
  ActiveProcess,
  MediaAsset,
  MonitorDescriptor,
  Project,
} from "@/lib/types"
import { invoke } from "@tauri-apps/api/core"
import { emit } from "@tauri-apps/api/event"
import { create } from "zustand"
import { Events } from "../constants"
import { previousGo, type CuePosition } from "../cue-nav"
import { decompressUniverse } from "../dmx-utils"
import { forPlayback } from "../live-media"
import { openProjectionWindow, selectPlaybackScreen } from "../screen-utils"
import { runTask } from "./activity-store"
import { useDMXStore } from "./dmx-store"
import { releaseLiveMedia, useLivePrepStore } from "./live-prep-store"
import {
  errorMessage,
  notify,
  type NotificationSource,
} from "./notification-store"
import { useProjectStore } from "./project-store"

// The engine that plays the cues is in Rust (`playback.rs`, rules in
// `cues.rs`). This store asks it to play, shows where it is
// (`applySnapshot`), and lists what is on stage (`applyAction`).

/** What GO (Space, →) does now. `GoAction` in `cues.rs`. */
export type GoAction =
  | { kind: "cue" }
  | { kind: "none"; reason: "not-live" | "paused" | "running" | "end-of-show" }

/** What the next cue waits for. `Waiting` in `cues.rs`. */
export type Waiting =
  { type: "go" } | { type: "time"; remainingMs: number; totalMs: number }

/** Where the show is. `Snapshot` in `cues.rs`. */
export interface PlaybackSnapshot {
  isLive: boolean
  /** Started, and not stopped since. Still true once every cue has played. */
  isPlaying: boolean
  isPaused: boolean
  /** Every cue has played: those of the show, or of the scene tried out. */
  hasEnded: boolean
  /** The cue on stage: the last one played. */
  current: CuePosition | null
  /** The cue that plays next, maybe in another scene. */
  next: CuePosition | null
  waiting: Waiting | null
  go: GoAction
}

type ProcessType = ActiveProcess["type"]

/** What the engine did on stage. `ActionEvent` in `playback.rs`. */
export type PlaybackActionEvent =
  | {
      kind: "started"
      actionId: string
      type: ProcessType
      label: string
      mediaId: string | null
      presetId: string | null
      playId: number | null
      volume: number
      paused: boolean
    }
  | {
      kind: "paused" | "resumed"
      type: ProcessType
      mediaId: string | null
      /** False: with the whole show. */
      byCue: boolean
    }
  | {
      kind: "stopped" | "fading-out"
      type: ProcessType
      mediaId: string | null
    }
  | { kind: "cleared" }
  | {
      kind: "failed"
      actionId: string
      type: ProcessType
      sceneId: string
      cueIndex: number
      message: string
    }

/** In percent. `Masters` in `levels.rs`. */
export interface Masters {
  light: number
  sound: number
}

/** Changed by a MIDI controller, or by a new live. `Levels` in `levels.rs`. */
export interface Levels extends Masters {
  /** The last sound started, with its volume from 0 to 1. */
  currentSound: { assetId: string; volume: number } | null
}

/**
 * - `scene`: its first cue plays, and sounds and projection go on;
 * - `cue`: it plays, on the stage as the cues before it leave it;
 * - `back`: the same stage, but the cue waits for GO: the last GO is undone.
 */
export type JumpRequest =
  | { kind: "scene"; sceneId: string }
  | { kind: "cue" | "back"; sceneId: string; cueIndex: number }

interface PlaybackState extends PlaybackSnapshot {
  /** When `waiting` was received (`performance.now()`), for the countdown. */
  waitingSince: number
  activeProcesses: ActiveProcess[]

  monitorRequest: {
    available: MonitorDescriptor[]
    resolve: (monitor: MonitorDescriptor | undefined) => void
  } | null

  /** A jump waiting for a confirmation. */
  jumpRequest: JumpRequest | null

  /** Where the live starts, after a crash (`live-resume.ts`). */
  resumePoint: CuePosition | null
  /** The masters as they were then. */
  resumeMasters: Masters | null

  // Actions
  init: () => Promise<boolean>
  goLive: () => void
  /** The preparation is over: hands the show to the engine. */
  enterLive: () => Promise<void>
  quit: () => Promise<void>
  /** Plays the first cue of a scene now; the cues left before it do not play. */
  play: (sceneId: string) => Promise<void>
  pause: () => Promise<void>
  resume: () => Promise<void>
  stop: () => Promise<void>
  /** The one GO of the live: see `GoAction`. Rust decides what it does. */
  goNext: () => Promise<void>
  applySnapshot: (snapshot: PlaybackSnapshot) => void
  applyAction: (event: PlaybackActionEvent) => void
  /** Plays a scene, after a confirmation if that leaves cues out. */
  requestScene: (sceneId: string) => void
  /** Gets ready for a cue, after a confirmation. */
  requestCue: (sceneId: string, cueIndex: number) => void
  /** Same, for the last GO, also in a scene before. */
  requestBack: () => void
  confirmJump: () => void
  cancelJump: () => void
  /**
   * Puts the stage as it is just before a cue, which then waits for GO. The
   * number of cues stands for the end of the scene.
   */
  goToCue: (
    sceneId: string,
    cueIndex: number,
    options: { play: boolean },
  ) => Promise<void>
  /** Plays now the cue that counts down. */
  skipWait: () => Promise<void>
  /** Blackout, sounds and projection stopped in Rust, then the playback state. */
  emergencyStop: () => void
  /** Lowers a sound (or fades the projection to black), then stops it. */
  fadeOutMedia: (asset: MediaAsset, seconds?: number) => Promise<void>
  playMedia: (asset: MediaAsset) => Promise<void>
  pauseMedia: (asset: MediaAsset) => Promise<void>
  resumeMedia: (asset: MediaAsset) => Promise<void>
  stopMedia: (asset: MediaAsset) => Promise<void>
  /** Applied by Rust on the DMX output, during the live only. */
  masterLight: number
  setMasterLight: (percent: number) => void
  masterVolume: number
  setMasterVolume: (volume: number) => Promise<void>
  applyLevels: (levels: Levels) => void
  setMediaVolume: (assetId: string, volume: number) => Promise<void>
  /**
   * A sound ended in Rust (`audio-ended`) or a video in the projection window
   * (`media-ended`): it no longer shows as playing.
   */
  mediaEnded: (type: "audio" | "video", playId: number) => void
  /** The projection window cannot show a media (`media-failed`). */
  mediaFailed: (failure: MediaFailedEvent) => void
}

/** Default length of the Fade out button. */
export const DEFAULT_FADE_OUT_S = 3

/** Nothing plays, outside a live. */
const IDLE: PlaybackSnapshot = {
  isLive: false,
  isPlaying: false,
  isPaused: false,
  hasEnded: false,
  current: null,
  next: null,
  waiting: null,
  go: { kind: "none", reason: "not-live" },
}

/** What the engine needs, with the files prepared for the live. */
const showOf = (project: Project) => ({
  scenes: project.scenes,
  presets: project.presets,
  mediaAssets: project.mediaAssets.map(forPlayback),
})

/** Asks the engine. Resolves with false if it could not, and says so. */
const engine = async (command: string, args?: Record<string, unknown>) => {
  try {
    await invoke(command, args)
    return true
  } catch (error) {
    notify({
      severity: "error",
      source: "system",
      key: `playback:${command}`,
      title: "The playback engine did not respond as expected",
      detail: errorMessage(error),
    })
    return false
  }
}

/**
 * Playbacks that ended before being listed: a stop can be reported while
 * `play_audio` still returns. Kept short, they are only needed for a moment.
 */
const endedEarly = new Set<number>()
const MAX_ENDED_EARLY = 50

/** Identifies a projection cue; also the `timestamp` sent to the window. */
let lastShowId = 0
const newShowId = () => (lastShowId = Math.max(Date.now(), lastShowId + 1))

const SOURCES: Record<ProcessType, NotificationSource> = {
  "light-preset": "dmx",
  audio: "audio",
  video: "video",
}

export const usePlaybackStore = create<PlaybackState>((set, get) => {
  const addProcess = (
    process: ActiveProcess,
    replaces: (p: ActiveProcess) => boolean,
  ) => {
    if (process.playId !== undefined && endedEarly.delete(process.playId)) {
      // Over already: only remove what it replaces.
      set((state) => ({
        activeProcesses: state.activeProcesses.filter((p) => !replaces(p)),
      }))
      return
    }
    set((state) => ({
      activeProcesses: [
        ...state.activeProcesses.filter((p) => !replaces(p)),
        process,
      ],
    }))
  }

  const updateProcesses = (
    matches: (p: ActiveProcess) => boolean,
    changes: Partial<ActiveProcess>,
  ) =>
    set((state) => ({
      activeProcesses: state.activeProcesses.map((p) =>
        matches(p) ? { ...p, ...changes } : p,
      ),
    }))

  const removeProcesses = (matches: (p: ActiveProcess) => boolean) =>
    set((state) => ({
      activeProcesses: state.activeProcesses.filter((p) => !matches(p)),
    }))

  const applyMasterToVideo = async () => {
    const { activeProcesses, masterVolume } = get()
    const video = activeProcesses.find((p) => p.type === "video")
    if (!video) return
    await emit(Events.SET_MEDIA_VOLUME, {
      volume: (video.volume ?? 1) * (masterVolume / 100),
    })
  }

  return {
    ...IDLE,
    waitingSince: 0,
    jumpRequest: null,
    resumePoint: null,
    resumeMasters: null,
    activeProcesses: [],
    monitorRequest: null,
    masterLight: 100,
    masterVolume: 100,

    init: async () => {
      try {
        console.log("[Playback] Init ...")

        // Recherche de l'écran de projection
        const monitor = await selectPlaybackScreen()
        set({ monitorRequest: null })
        if (!monitor) {
          console.log("[Playback] No monitor selected.")
          return false
        }
        await runTask("Opening projection window…", () =>
          openProjectionWindow(monitor),
        )

        // A new show starts dark, without a blackout left from an earlier one.
        const dmx = useDMXStore.getState()
        await dmx.setUniverse(new Uint8Array(512).fill(0))
        await dmx.blackout(false)
        return true
      } catch (e) {
        console.error("Erreur lors de l'ouverture du projecteur", e)
        notify({
          severity: "error",
          source: "video",
          key: "projection-window",
          title: "Could not open the projection window",
          detail: errorMessage(e),
        })
        return false
      }
    },

    // The preparation dialog checks the project, copies and preloads the media,
    // opens the projection window, then sets `isLive`.
    goLive: () => void useLivePrepStore.getState().start(),

    enterLive: async () => {
      const { project, currentPath } = useProjectStore.getState()
      if (!project) return
      const { resumePoint, resumeMasters } = get()
      set({ resumePoint: null, resumeMasters: null })
      const { connectedPort, interfaceInfo } = useDMXStore.getState()
      const started = await engine("playback_go_live", {
        show: showOf(project),
        // Kept on disk, to resume the show after a crash.
        session: {
          projectPath: currentPath ?? null,
          projectId: project.id,
          projectName: project.name,
          dmxPort: connectedPort,
          dmxMode:
            interfaceInfo?.kind === "enttec-open-dmx" ? "open-dmx" : "auto",
        },
      })
      if (started && resumePoint) {
        // First: the stage must not flash at full light.
        if (resumeMasters) {
          get().setMasterLight(resumeMasters.light)
          await get().setMasterVolume(resumeMasters.sound)
        }
        // The operator starts the show again.
        await get().goToCue(resumePoint.sceneId, resumePoint.cueIndex, {
          play: false,
        })
      }
    },

    quit: async () => {
      await engine("playback_end_live")
      invoke("close_projection_window").catch(() => {})
      releaseLiveMedia()
      // Back to editing: presets must show on stage again.
      void useDMXStore.getState().blackout(false)
      // Even if the engine did not answer: never stuck on the live screen.
      set({ ...IDLE, jumpRequest: null })
    },

    play: async (sceneId) => {
      const { project } = useProjectStore.getState()
      if (!project) return
      set({ jumpRequest: null })
      // During a live, the engine already has the show. Outside, it plays the
      // project as it is now.
      await engine("playback_play", {
        sceneId,
        show: get().isLive ? null : showOf(project),
      })
    },

    pause: async () => void (await engine("playback_pause")),
    resume: async () => void (await engine("playback_resume")),

    stop: async () => {
      set({ jumpRequest: null })
      await engine("playback_stop")
    },

    goNext: async () => void (await engine("playback_go")),

    goToCue: async (sceneId, cueIndex, { play }) =>
      void (await engine("playback_go_to", { sceneId, cueIndex, play })),

    skipWait: async () => {
      const { next, waiting } = get()
      if (!next || waiting?.type !== "time") return
      await engine("playback_skip_wait", { ...next })
    },

    applySnapshot: (snapshot) =>
      set({ ...snapshot, waitingSince: performance.now() }),

    applyAction: (event) => {
      switch (event.kind) {
        case "started": {
          const { type, mediaId, playId, presetId } = event
          if (type === "light-preset") {
            const preset = useProjectStore
              .getState()
              .project?.presets.find((p) => p.id === presetId)
            // Already sent by Rust: only for the preview of the stage.
            if (preset) {
              useDMXStore
                .getState()
                .showUniverse(decompressUniverse(preset.universe))
            }
          }
          addProcess(
            {
              actionId: event.actionId,
              mediaId: mediaId ?? undefined,
              presetId: presetId ?? undefined,
              playId: playId ?? undefined,
              type,
              label: event.label,
              startTime: Date.now(),
              isPaused: event.paused,
              volume: event.volume,
            },
            // One light preset and one projection at a time; one playback of
            // each sound.
            type === "audio"
              ? (p) => p.mediaId === mediaId
              : (p) => p.type === type,
          )
          return
        }
        case "paused":
        case "resumed":
        case "fading-out":
        case "stopped": {
          const { type, mediaId } = event
          const matches = (p: ActiveProcess) =>
            p.type === type && (mediaId === null || p.mediaId === mediaId)
          switch (event.kind) {
            case "stopped":
              // The engine fades to black: for the preview of the stage.
              if (type === "light-preset") {
                useDMXStore.getState().showUniverse(new Uint8Array(512))
              }
              return removeProcesses(matches)
            case "fading-out":
              // `audio-ended` removes it at the end.
              return updateProcesses(matches, { fadingOut: true })
            case "paused":
              return updateProcesses(
                matches,
                event.byCue
                  ? { isPaused: true, isHeld: true }
                  : { isPaused: true },
              )
            case "resumed":
              return updateProcesses(
                (p) => matches(p) && (event.byCue || !p.isHeld),
                { isPaused: false, isHeld: false },
              )
          }
          return
        }
        case "cleared":
          set({ activeProcesses: [] })
          useDMXStore.getState().showUniverse(new Uint8Array(512))
          return
        case "failed": {
          const scene = useProjectStore
            .getState()
            .project?.scenes.find((s) => s.id === event.sceneId)
          notify({
            severity: "error",
            source: SOURCES[event.type],
            key: `cue-failed:${event.actionId}`,
            title: `Cue ${event.cueIndex + 1} of "${scene?.name ?? "?"}" failed, the show goes on`,
            detail: event.message,
          })
        }
      }
    },

    requestScene: (sceneId) => {
      const { isPlaying, hasEnded, next } = get()
      const isNext = next?.sceneId === sceneId && next.cueIndex === 0
      if (isPlaying && !hasEnded && !isNext) {
        set({ jumpRequest: { kind: "scene", sceneId } })
      } else void get().play(sceneId)
    },

    requestCue: (sceneId, cueIndex) =>
      set({ jumpRequest: { kind: "cue", sceneId, cueIndex } }),

    requestBack: () => {
      const { isPlaying, next } = get()
      const scenes = useProjectStore.getState().project?.scenes
      if (!scenes || !isPlaying) return
      const target = previousGo(scenes, next)
      if (target) set({ jumpRequest: { kind: "back", ...target } })
    },

    confirmJump: () => {
      const request = get().jumpRequest
      set({ jumpRequest: null })
      if (!request) return
      if (request.kind === "scene") void get().play(request.sceneId)
      else {
        void get().goToCue(request.sceneId, request.cueIndex, {
          play: request.kind === "cue",
        })
      }
    },

    cancelJump: () => set({ jumpRequest: null }),

    emergencyStop: () => {
      // The Rust command does the work, whatever the state of this store.
      void useDMXStore.getState().emergencyStop()
      if (get().isPlaying || get().activeProcesses.length > 0) {
        void get()
          .stop()
          .catch(() => {})
      }
    },

    fadeOutMedia: async (asset, seconds = DEFAULT_FADE_OUT_S) => {
      try {
        if (asset.type === "audio") {
          await invoke("fade_out_audio", {
            assetId: asset.id,
            durationMs: Math.round(seconds * 1000),
          })
          // Removed by `audio-ended` when the fade is over.
          updateProcesses((p) => p.mediaId === asset.id, { fadingOut: true })
        } else {
          await emit(Events.STOP_MEDIA, {
            fadeOut: { duration: seconds, easing: "linear" },
          } satisfies StopMediaEvent)
          removeProcesses((p) => p.type === "video")
        }
      } catch (error) {
        notify({
          severity: "error",
          source: asset.type === "audio" ? "audio" : "video",
          title: `Could not fade out "${asset.name}"`,
          detail: errorMessage(error),
        })
      }
    },

    playMedia: async (asset: MediaAsset) => {
      const initialVol = 1
      try {
        if (asset.type === "audio") {
          const playId = await invoke<number>("play_audio", {
            assetId: asset.id,
            path: forPlayback(asset).url,
            volume: initialVol,
            loopAsset: false,
          })
          addProcess(
            {
              actionId: `live-${asset.id}`,
              mediaId: asset.id,
              playId,
              type: "audio",
              label: asset.name,
              startTime: Date.now(),
              isPaused: false,
              volume: initialVol,
            },
            (p) => p.mediaId === asset.id,
          )
          return
        }

        // Video or image: the projection window must be open.
        if (!get().isLive) {
          if (!(await get().init())) return
          await get().enterLive()
        }
        const masterFactor = get().masterVolume / 100
        const playId = newShowId()
        await emit(Events.SHOW_MEDIA, {
          asset: forPlayback(asset),
          fadeIn: { duration: 0.5, easing: "linear" },
          loop: false,
          volume: asset.type === "video" ? initialVol * masterFactor : 0,
          timestamp: playId,
        } satisfies ShowMediaEvent)
        addProcess(
          {
            actionId: `live-${asset.id}`,
            mediaId: asset.id,
            playId,
            type: "video",
            label: asset.name,
            startTime: Date.now(),
            isPaused: false,
            volume: initialVol,
          },
          (p) => p.type === "video",
        )
      } catch (error) {
        notify({
          severity: "error",
          source: asset.type === "audio" ? "audio" : "video",
          key: `play-media:${asset.id}`,
          title: `Could not play "${asset.name}"`,
          detail: errorMessage(error),
        })
      }
    },

    mediaEnded: (type, playId) => {
      const listed = get().activeProcesses.some(
        (p) => p.type === type && p.playId === playId,
      )
      if (!listed) {
        // Ended before `play_audio` returned: not listed when it does.
        endedEarly.add(playId)
        if (endedEarly.size > MAX_ENDED_EARLY) {
          endedEarly.delete(endedEarly.values().next().value as number)
        }
        return
      }
      removeProcesses((p) => p.type === type && p.playId === playId)
    },

    mediaFailed: ({ playId, name, reason, stillPlaying }) => {
      notify({
        severity: "error",
        source: "video",
        key: `projection-failed:${name}`,
        title: stillPlaying
          ? `"${name}" plays without its picture: the screen is black`
          : `"${name}" cannot be shown: the screen is black`,
        detail: `The show goes on. Cause: ${reason}.`,
      })
      if (!stillPlaying) get().mediaEnded("video", playId)
    },

    pauseMedia: async (asset: MediaAsset) => {
      if (asset.type === "audio") {
        await invoke("pause_audio", { assetId: asset.id })
        updateProcesses((p) => p.mediaId === asset.id, {
          isPaused: true,
          isHeld: true,
        })
      } else if (asset.type === "video") {
        await emit(Events.PAUSE_MEDIA, { byCue: true })
        updateProcesses((p) => p.type === "video", {
          isPaused: true,
          isHeld: true,
        })
      }
    },

    resumeMedia: async (asset: MediaAsset) => {
      if (asset.type === "audio") {
        await invoke("resume_audio", { assetId: asset.id })
        updateProcesses((p) => p.mediaId === asset.id, {
          isPaused: false,
          isHeld: false,
        })
      } else if (asset.type === "video") {
        await emit(Events.PLAY_MEDIA, { byCue: true })
        updateProcesses((p) => p.type === "video", {
          isPaused: false,
          isHeld: false,
        })
      }
    },

    stopMedia: async (asset: MediaAsset) => {
      if (asset.type === "audio") {
        await invoke("stop_audio", { assetId: asset.id })
        removeProcesses((p) => p.mediaId === asset.id)
      } else {
        await emit(Events.STOP_MEDIA)
        removeProcesses((p) => p.type === "video")
      }
    },

    setMasterLight: (percent) => {
      set({ masterLight: percent })
      void invoke("set_light_master", { percent })
    },

    setMasterVolume: async (volume: number) => {
      set({ masterVolume: volume })
      await invoke("set_sound_master", { percent: volume })
      await applyMasterToVideo()
    },

    // Rust has applied them already, except to the video: its window is ours.
    applyLevels: ({ light, sound, currentSound }) => {
      const soundChanged = get().masterVolume !== sound
      set({ masterLight: light, masterVolume: sound })
      if (currentSound) {
        const { assetId, volume } = currentSound
        updateProcesses((p) => p.type === "audio" && p.mediaId === assetId, {
          volume,
        })
      }
      if (soundChanged) void applyMasterToVideo()
    },

    setMediaVolume: async (assetId: string, volume: number) => {
      updateProcesses((p) => p.mediaId === assetId, { volume })

      const project = useProjectStore.getState().project
      const asset = project?.mediaAssets.find((a) => a.id === assetId)

      if (asset?.type === "audio") {
        await invoke("set_volume_audio", { assetId, volume })
      } else if (asset?.type === "video") {
        const masterFactor = get().masterVolume / 100
        await emit(Events.SET_MEDIA_VOLUME, { volume: volume * masterFactor })
      }
    },
  }
})
