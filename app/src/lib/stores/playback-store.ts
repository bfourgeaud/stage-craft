import { SceneRun, type WaitingFor } from "@/lib/playback/scene-run"
import type {
  ActiveProcess,
  AudioData,
  LightPresetData,
  MediaAsset,
  MonitorDescriptor,
  Project,
  SceneNode,
  StartData,
  VideoData,
} from "@/lib/types"
import { invoke } from "@tauri-apps/api/core"
import { emit } from "@tauri-apps/api/event"
import { create } from "zustand"
import { Events } from "../constants"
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

export type { WaitingFor } from "@/lib/playback/scene-run"

interface PlaybackState {
  isLive: boolean
  isPlaying: boolean
  isPaused: boolean
  currentSceneId: string | null
  currentNodeId: string | null
  startTime: number | null
  executionStack: string[]
  activeProcesses: ActiveProcess[]

  monitorRequest: {
    available: MonitorDescriptor[]
    resolve: (monitor: MonitorDescriptor | undefined) => void
  } | null

  // Waiting state for conditions/delays
  waitingFor: WaitingFor
  /** A manual trigger waits: Next (or →) goes on. */
  awaitingTrigger: boolean
  /** The trigger nodes waiting, to show their line to the operator. */
  waitingTriggerIds: string[]
  /**
   * Nodes of the current scene that started ("running") or are over
   * ("done"), for the scene graph of the live view. Others are still ahead.
   */
  nodeProgress: Record<string, NodeProgress>
  /** The current scene went to its end and waits for the operator. */
  sceneEnded: boolean
  /**
   * The scene GO starts when no scene runs: the one after the scene played,
   * or the interrupted scene after a Stop. Null before the first scene.
   */
  nextSceneId: string | null
  /** A scene asked while another one runs, waiting for a confirmation. */
  sceneJumpRequest: string | null

  // Actions
  init: () => Promise<boolean>
  goLive: () => void
  quit: () => void
  /** Plays a scene from its start node; the scene playing is cancelled. */
  play: (sceneId: string) => Promise<void>
  pause: () => void
  resume: () => void
  stop: () => Promise<void>
  goToNode: (nodeId: string) => void
  triggerNext: () => void
  /** The one GO of the live: see `goAction`. */
  goNext: () => void
  /** Plays a scene, after a confirmation if another scene is running. */
  requestScene: (sceneId: string) => void
  confirmSceneJump: () => void
  cancelSceneJump: () => void
  /** Blackout, sounds and projection stopped in Rust, then the playback state. */
  emergencyStop: () => void
  /** Lowers a sound (or fades the projection to black), then stops it. */
  fadeOutMedia: (asset: MediaAsset, seconds?: number) => Promise<void>
  playMedia: (asset: MediaAsset) => Promise<void>
  pauseMedia: (asset: MediaAsset) => Promise<void>
  resumeMedia: (asset: MediaAsset) => Promise<void>
  stopMedia: (asset: MediaAsset) => Promise<void>
  masterVolume: number
  setMasterVolume: (volume: number) => Promise<void>
  setMediaVolume: (assetId: string, volume: number) => Promise<void>
  /**
   * A sound ended in Rust (`audio-ended`) or a video in the projection window
   * (`media-ended`): it no longer shows as playing.
   */
  mediaEnded: (type: "audio" | "video", playId: number) => void
}

/** Pause before an auto-follow scene, so the end of a scene shows. */
const AUTO_FOLLOW_DELAY_MS = 50

/** Default length of the Fade out button. */
export const DEFAULT_FADE_OUT_S = 3

export type NodeProgress = "running" | "done"

/** What GO (Next, Space, →) does now. */
export type GoAction =
  | { kind: "trigger" }
  | { kind: "scene"; sceneId: string }
  | { kind: "none"; reason: "not-live" | "paused" | "running" | "end-of-show" }

type GoState = Pick<
  PlaybackState,
  | "isLive"
  | "isPaused"
  | "isPlaying"
  | "awaitingTrigger"
  | "sceneEnded"
  | "nextSceneId"
>

export function goAction(state: GoState, project: Project | null): GoAction {
  if (!state.isLive) return { kind: "none", reason: "not-live" }
  if (state.isPaused) return { kind: "none", reason: "paused" }
  if (state.awaitingTrigger) return { kind: "trigger" }
  // A scene running on its own (delays, cues): nothing to do.
  if (state.isPlaying && !state.sceneEnded) {
    return { kind: "none", reason: "running" }
  }
  const sceneId = state.sceneEnded
    ? state.nextSceneId
    : (state.nextSceneId ?? project?.scenes[0]?.id ?? null)
  return sceneId
    ? { kind: "scene", sceneId }
    : { kind: "none", reason: "end-of-show" }
}

const sceneAfter = (project: Project, sceneId: string) => {
  const index = project.scenes.findIndex((s) => s.id === sceneId)
  return index < 0 ? null : (project.scenes[index + 1]?.id ?? null)
}

/** The scene playing. Only this run may change the playback state. */
let currentRun: SceneRun | null = null

/**
 * Counts the stops. A sound whose `play_audio` was still running when the
 * show was stopped would start after `stop_all_audio`: it is stopped at once.
 */
let stopCount = 0

/**
 * Playbacks that ended before being listed: a stop can be reported while
 * `play_audio` still returns. Kept short, they are only needed for a moment.
 */
const endedEarly = new Set<number>()
const MAX_ENDED_EARLY = 50

/** Identifies a projection cue; also the `timestamp` sent to the window. */
let lastShowId = 0
const newShowId = () => (lastShowId = Math.max(Date.now(), lastShowId + 1))

const NODE_SOURCES: Record<SceneNode["type"], NotificationSource> = {
  start: "system",
  "light-preset": "dmx",
  audio: "audio",
  video: "video",
  delay: "system",
  trigger: "system",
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

  const isMedia = (p: ActiveProcess) => p.type === "audio" || p.type === "video"

  /** The cue of one node. Throws when it cannot be played. */
  const performCue = async (node: SceneNode, project: Project) => {
    switch (node.type) {
      case "start": {
        const data = node.data as StartData
        if (data.stopMedia) {
          await emit(Events.STOP_MEDIA)
          await invoke("stop_all_audio")
          removeProcesses(isMedia)
        }
        return
      }

      case "light-preset": {
        const data = node.data as LightPresetData
        const preset = project.presets.find((p) => p.id === data.presetId)
        if (!preset) throw new Error("Its light preset no longer exists.")

        // Reports its own errors: a lost interface must not stop the scene.
        await useDMXStore
          .getState()
          .setUniverse(decompressUniverse(preset.universe), data.transition)

        // Only one light preset at a time
        addProcess(
          {
            nodeId: node.id,
            type: data.type,
            label: data.label,
            startTime: Date.now(),
          },
          (p) => p.type === "light-preset",
        )
        return
      }

      case "audio": {
        const data = node.data as AudioData
        const asset = data.assetId
          ? project.mediaAssets.find((a) => a.id === data.assetId)
          : undefined
        if (data.assetId && !asset) {
          throw new Error("Its sound is no longer in the project.")
        }

        switch (data.action) {
          case "play": {
            if (!asset) throw new Error("No sound selected.")
            const stopsBefore = stopCount
            const playId = await invoke<number>("play_audio", {
              assetId: asset.id,
              path: forPlayback(asset).url,
              volume: data.volume,
              loopAsset: data.loop,
            })
            if (stopCount !== stopsBefore) {
              await invoke("stop_audio", { assetId: asset.id })
              return
            }
            addProcess(
              {
                nodeId: node.id,
                mediaId: asset.id,
                playId,
                type: data.type,
                label: data.label,
                startTime: Date.now(),
                isPaused: false,
                volume: data.volume ?? 1,
              },
              (p) => p.mediaId === asset.id,
            )
            return
          }
          case "pause":
            if (asset) {
              await invoke("pause_audio", { assetId: asset.id })
              updateProcesses((p) => p.mediaId === asset.id, { isPaused: true })
            } else {
              await invoke("pause_all_audio")
              updateProcesses((p) => p.type === "audio", { isPaused: true })
            }
            return
          case "stop":
            if (asset) {
              await invoke("stop_audio", { assetId: asset.id })
              removeProcesses((p) => p.mediaId === asset.id)
            } else {
              await invoke("stop_all_audio")
              removeProcesses((p) => p.type === "audio")
            }
            return
        }
        return
      }

      case "video": {
        const data = node.data as VideoData
        const mode = data.mode || "video"

        switch (data.action) {
          case "play": {
            let projectionAsset: unknown
            if (mode === "color") {
              projectionAsset = {
                type: "color",
                value: data.color || "#000000",
              }
            } else {
              const asset = project.mediaAssets.find(
                (a) => a.id === data.assetId,
              )
              if (!asset) {
                throw new Error(
                  data.assetId
                    ? "Its media is no longer in the project."
                    : "No media selected.",
                )
              }
              projectionAsset = forPlayback(asset)
            }

            const videoRelativeVol = data.volume ?? 1
            const masterFactor = get().masterVolume / 100
            const playId = newShowId()

            await emit(Events.SHOW_MEDIA, {
              asset: projectionAsset,
              fadeIn: data.transition?.duration,
              loop: mode === "video" ? data.loop : false,
              volume: mode === "video" ? videoRelativeVol * masterFactor : 0,
              timestamp: playId,
            })

            // Only one projector output at a time
            addProcess(
              {
                nodeId: node.id,
                mediaId: mode !== "color" ? data.assetId : undefined,
                playId,
                type: data.type,
                label: data.label,
                startTime: Date.now(),
                isPaused: false,
                volume: mode === "video" ? videoRelativeVol : 1,
              },
              (p) => p.type === "video",
            )
            return
          }
          case "pause":
            if (mode === "video") {
              await emit(Events.PAUSE_MEDIA)
              updateProcesses((p) => p.type === "video", { isPaused: true })
            }
            return
          case "stop":
            await emit(Events.STOP_MEDIA)
            removeProcesses((p) => p.type === "video")
            return
        }
        return
      }
    }
  }

  /** Ends the scene playing, if any, without touching the stage. */
  const cancelRun = () => {
    currentRun?.cancel()
    currentRun = null
  }

  return {
    isLive: false,
    isPlaying: false,
    isPaused: false,
    currentSceneId: null,
    currentNodeId: null,
    startTime: null,
    waitingFor: { type: null },
    awaitingTrigger: false,
    waitingTriggerIds: [],
    nodeProgress: {},
    sceneEnded: false,
    nextSceneId: null,
    sceneJumpRequest: null,
    executionStack: [],
    activeProcesses: [],
    monitorRequest: null,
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

    quit: () =>
      get()
        .stop()
        .finally(() => {
          invoke("close_projection_window")
          releaseLiveMedia()
          // Back to editing: presets must show on stage again.
          useDMXStore.getState().blackout(false)
          // The next live starts again from the first scene.
          set({
            isLive: false,
            sceneEnded: false,
            nextSceneId: null,
            sceneJumpRequest: null,
          })
        }),

    play: async (sceneId) => {
      const project = useProjectStore.getState().project
      const scene = project?.scenes.find((s) => s.id === sceneId)
      if (!project || !scene) return

      if (!scene.nodes.some((n) => n.type === "start")) {
        notify({
          severity: "error",
          source: "system",
          title: `Scene "${scene.name}" has no start node`,
        })
        return
      }

      cancelRun()
      const run = new SceneRun(scene, {
        perform: (node) => performCue(node, project),
        onNode: (node, next) => {
          if (currentRun !== run) return
          set((state) => ({
            currentNodeId: node.id,
            executionStack: next,
            nodeProgress: { ...state.nodeProgress, [node.id]: "running" },
          }))
        },
        onNodeEnd: (node) => {
          if (currentRun !== run) return
          set((state) => ({
            nodeProgress: { ...state.nodeProgress, [node.id]: "done" },
          }))
        },
        onWait: (waitingFor) => {
          if (currentRun !== run) return
          set({ waitingFor })
        },
        onTriggerChange: (waitingNodeIds) => {
          if (currentRun !== run) return
          set({
            awaitingTrigger: waitingNodeIds.length > 0,
            waitingTriggerIds: waitingNodeIds,
          })
        },
        onError: (node, error) => {
          console.error(
            `[Playback] Cue ${node.type} (${node.id}) failed`,
            error,
          )
          notify({
            severity: "error",
            source: NODE_SOURCES[node.type],
            key: `cue-failed:${node.id}`,
            title: `Cue "${node.data.label}" of "${scene.name}" failed, the scene goes on`,
            detail: errorMessage(error),
          })
        },
      })
      currentRun = run

      set({
        isPlaying: true,
        isPaused: false,
        currentSceneId: sceneId,
        currentNodeId: null,
        executionStack: [],
        waitingFor: { type: null },
        awaitingTrigger: false,
        waitingTriggerIds: [],
        nodeProgress: {},
        sceneEnded: false,
        nextSceneId: sceneAfter(project, sceneId),
        sceneJumpRequest: null,
        startTime: Date.now(),
      })

      console.log(`[Playback] Starting scene: ${scene.name}`)
      let completed: boolean
      try {
        completed = await run.run()
      } catch (e) {
        // Not expected: SceneRun reports the errors of the cues.
        console.error("[Playback] Scene engine error", e)
        completed = false
      }
      if (!completed || currentRun !== run) return

      console.log(`[Playback] Scene finished: ${scene.name}`)
      set({
        currentNodeId: null,
        executionStack: [],
        waitingFor: { type: null },
        sceneEnded: true,
      })

      // Live only: auto-follow on the next scene. Otherwise stay "playing".
      if (!get().isLive) return
      const nextScene = project.scenes[project.scenes.indexOf(scene) + 1]
      const nextStart = nextScene?.nodes.find((n) => n.type === "start")
      if (!(nextStart?.data as StartData | undefined)?.autoFollow) return

      console.log(`[Playback] Auto-following to next scene: ${nextScene.name}`)
      await new Promise((resolve) => setTimeout(resolve, AUTO_FOLLOW_DELAY_MS))
      // A stop, a pause or another scene in the meantime wins.
      if (currentRun !== run || get().isPaused) return
      return get().play(nextScene.id)
    },

    pause: () => {
      currentRun?.pause()
      set((state) => ({
        isPaused: true,
        activeProcesses: state.activeProcesses.map((p) =>
          isMedia(p) ? { ...p, isPaused: true } : p,
        ),
      }))
      invoke("pause_all_audio")
      emit(Events.PAUSE_MEDIA)
      console.log("Playback paused")
    },

    resume: () => {
      currentRun?.resume()
      set((state) => ({
        isPaused: false,
        activeProcesses: state.activeProcesses.map((p) =>
          isMedia(p) ? { ...p, isPaused: false } : p,
        ),
      }))
      invoke("resume_all_audio")
      emit(Events.PLAY_MEDIA)
      console.log("Playback resumed")
    },

    stop: async () => {
      stopCount++
      cancelRun()
      // GO then plays again the scene that was interrupted.
      const { isPlaying, sceneEnded, currentSceneId, nextSceneId } = get()
      const interrupted = isPlaying && !sceneEnded ? currentSceneId : null

      // Stop all audio/video
      invoke("stop_all_audio")
      await emit(Events.STOP_MEDIA)

      // Lights out as a state, not as the blackout override: the next scene
      // played lights the stage normally.
      useDMXStore.getState().setUniverse(new Uint8Array(512).fill(0))

      set({
        isPlaying: false,
        isPaused: false,
        currentSceneId: null,
        currentNodeId: null,
        startTime: null,
        waitingFor: { type: null },
        awaitingTrigger: false,
        waitingTriggerIds: [],
        nodeProgress: {},
        sceneEnded: false,
        nextSceneId: interrupted ?? nextSceneId,
        sceneJumpRequest: null,
        executionStack: [],
        activeProcesses: [],
      })

      console.log("Playback stopped")
    },

    goNext: () => {
      const action = goAction(get(), useProjectStore.getState().project)
      if (action.kind === "trigger") get().triggerNext()
      else if (action.kind === "scene") void get().play(action.sceneId)
    },

    requestScene: (sceneId) => {
      const { isPlaying, sceneEnded } = get()
      if (isPlaying && !sceneEnded) set({ sceneJumpRequest: sceneId })
      else void get().play(sceneId)
    },

    confirmSceneJump: () => {
      const sceneId = get().sceneJumpRequest
      set({ sceneJumpRequest: null })
      if (sceneId) void get().play(sceneId)
    },

    cancelSceneJump: () => set({ sceneJumpRequest: null }),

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
          await emit(Events.STOP_MEDIA, { fadeOut: seconds })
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

    goToNode: (nodeId) => {
      set({ currentNodeId: nodeId })
    },

    triggerNext: () => {
      if (currentRun?.trigger()) console.log("Trigger next")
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
              nodeId: `live-${asset.id}`,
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
          set({ isLive: true })
        }
        const masterFactor = get().masterVolume / 100
        const playId = newShowId()
        await emit(Events.SHOW_MEDIA, {
          asset: forPlayback(asset),
          fadeIn: 0.5,
          loop: false,
          volume: asset.type === "video" ? initialVol * masterFactor : 0,
          timestamp: playId,
        })
        addProcess(
          {
            nodeId: `live-${asset.id}`,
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

    pauseMedia: async (asset: MediaAsset) => {
      if (asset.type === "audio") {
        await invoke("pause_audio", { assetId: asset.id })
        updateProcesses((p) => p.mediaId === asset.id, { isPaused: true })
      } else if (asset.type === "video") {
        await emit(Events.PAUSE_MEDIA)
        updateProcesses((p) => p.type === "video", { isPaused: true })
      }
    },

    resumeMedia: async (asset: MediaAsset) => {
      if (asset.type === "audio") {
        await invoke("resume_audio", { assetId: asset.id })
        updateProcesses((p) => p.mediaId === asset.id, { isPaused: false })
      } else if (asset.type === "video") {
        await emit(Events.PLAY_MEDIA)
        updateProcesses((p) => p.type === "video", { isPaused: false })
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

    setMasterVolume: async (volume: number) => {
      set({ masterVolume: volume })
      await invoke("set_master_volume", { volume: volume / 100 })
      const activeVideo = get().activeProcesses.find((p) => p.type === "video")
      if (activeVideo) {
        const videoRelativeVol = activeVideo.volume ?? 1
        await emit(Events.SET_MEDIA_VOLUME, {
          volume: videoRelativeVol * (volume / 100),
        })
      }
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
