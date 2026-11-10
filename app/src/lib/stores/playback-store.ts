import type {
  ActiveProcess,
  AudioData,
  DelayData,
  LightPresetData,
  MediaAsset,
  MonitorDescriptor,
  Scene,
  SceneNode,
  StartData,
  TriggerData,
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
import { errorMessage, notify } from "./notification-store"
import { useProjectStore } from "./project-store"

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
  waitingFor: {
    type: "manual" | "time" | "audio-end" | "video-end" | null
    remainingMs?: number
    label?: string
  }

  // Actions
  init: () => Promise<boolean>
  goLive: () => void
  quit: () => void
  play: (sceneId: string) => void
  pause: () => void
  resume: () => void
  stop: () => Promise<void>
  goToNode: (nodeId: string) => void
  triggerNext: () => void
  executeNode: (node: SceneNode, scene: Scene) => Promise<void>
  playMedia: (asset: MediaAsset) => Promise<void>
  pauseMedia: (asset: MediaAsset) => Promise<void>
  resumeMedia: (asset: MediaAsset) => Promise<void>
  stopMedia: (asset: MediaAsset) => Promise<void>
  masterVolume: number
  setMasterVolume: (volume: number) => Promise<void>
  setMediaVolume: (assetId: string, volume: number) => Promise<void>
}

// Store for manual trigger resolutions
let manualTriggerResolves: (() => void)[] = []

export const usePlaybackStore = create<PlaybackState>((set, get) => ({
  isLive: false,
  isPlaying: false,
  isPaused: false,
  currentSceneId: null,
  currentNodeId: null,
  nextNodeId: null,
  startTime: null,
  waitingFor: { type: null },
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
        set({ isLive: false })
      }),

  play: async (sceneId) => {
    const project = useProjectStore.getState().project
    if (!project) return

    const scene = project.scenes.find((s) => s.id === sceneId)
    if (!scene) return

    // Find start node
    const startNode = scene.nodes.find((n) => n.type === "start")
    if (!startNode) return

    // Abort previous manual triggers
    manualTriggerResolves = []

    set({
      isPlaying: true,
      isPaused: false,
      currentSceneId: sceneId,
      currentNodeId: startNode.id,
      startTime: Date.now(),
    })

    console.log(`[Playback] Starting scene: ${scene.name}`)

    // Execute from start and wait for completion
    await get().executeNode(startNode, scene)

    // Check if we are still on this scene and playing
    if (get().isPlaying && get().currentSceneId === sceneId) {
      console.log(`[Playback] Scene finished: ${scene.name}`)

      // Task Runner logic: check for autoFollow on the next scene
      if (get().isLive) {
        const currentIndex = project.scenes.findIndex((s) => s.id === sceneId)
        const nextScene = project.scenes[currentIndex + 1]

        if (nextScene) {
          const nextStartNode = nextScene.nodes.find((n) => n.type === "start")
          const nextStartData = nextStartNode?.data as StartData

          if (nextStartData?.autoFollow) {
            console.log(
              `[Playback] Auto-following to next scene: ${nextScene.name}`,
            )
            // Small delay to allow state updates to settle if needed
            await new Promise((resolve) => setTimeout(resolve, 50))
            return get().play(nextScene.id)
          }
        }

        // No auto-follow, just clear current node but stay "playing"
        set({ currentNodeId: null })
      } else {
        // In editor mode, we stop completely after a single run
        //await get().stop()
      }
    }
  },

  pause: () => {
    set((state) => ({
      isPaused: true,
      activeProcesses: state.activeProcesses.map((p) =>
        ["audio", "video"].includes(p.type) ? { ...p, isPaused: true } : p,
      ),
    }))
    invoke("pause_all_audio")
    emit(Events.PAUSE_MEDIA)
    console.log("Playback paused")
  },

  resume: () => {
    set((state) => ({
      isPaused: false,
      activeProcesses: state.activeProcesses.map((p) =>
        ["audio", "video"].includes(p.type) ? { ...p, isPaused: false } : p,
      ),
    }))
    invoke("resume_all_audio")
    emit(Events.PLAY_MEDIA)
    console.log("Playback resumed")
  },

  stop: async () => {
    // Stop all audio/video
    invoke("stop_all_audio")
    await emit(Events.STOP_MEDIA)

    // Clear manual triggers
    manualTriggerResolves = []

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
      executionStack: [],
      activeProcesses: [],
    })

    console.log("Playback stopped")
  },

  goToNode: (nodeId) => {
    set({ currentNodeId: nodeId })
  },

  triggerNext: () => {
    const resolves = [...manualTriggerResolves]
    manualTriggerResolves = []
    resolves.forEach((resolve) => resolve())

    console.log("Trigger next")
  },

  playMedia: async (asset: MediaAsset) => {
    if (asset.type === "audio") {
      const initialVol = 1
      await invoke("play_audio", {
        assetId: asset.id,
        path: forPlayback(asset).url,
        volume: initialVol,
        loopAsset: false,
      })
      set((state) => ({
        activeProcesses: [
          ...state.activeProcesses.filter((p) => p.mediaId !== asset.id),
          {
            nodeId: `live-${asset.id}`,
            mediaId: asset.id,
            type: "audio",
            label: asset.name,
            startTime: Date.now(),
            isPaused: false,
            volume: initialVol,
          },
        ],
      }))
    } else {
      // Video or image
      if (!get().isLive) {
        await get().init()
        set({ isLive: true })
      }
      const initialVol = 1
      const masterFactor = get().masterVolume / 100
      await emit(Events.SHOW_MEDIA, {
        asset: forPlayback(asset),
        fadeIn: 0.5,
        loop: false,
        volume: asset.type === "video" ? initialVol * masterFactor : 0,
        timestamp: Date.now(),
      })
      set((state) => ({
        activeProcesses: [
          ...state.activeProcesses.filter((p) => p.type !== "video"),
          {
            nodeId: `live-${asset.id}`,
            mediaId: asset.id,
            type: "video",
            label: asset.name,
            startTime: Date.now(),
            isPaused: false,
            volume: initialVol,
          },
        ],
      }))
    }
  },

  pauseMedia: async (asset: MediaAsset) => {
    if (asset.type === "audio") {
      await invoke("pause_audio", { assetId: asset.id })
      set((state) => ({
        activeProcesses: state.activeProcesses.map((p) =>
          p.mediaId === asset.id ? { ...p, isPaused: true } : p,
        ),
      }))
    } else if (asset.type === "video") {
      await emit(Events.PAUSE_MEDIA)
      set((state) => ({
        activeProcesses: state.activeProcesses.map((p) =>
          p.type === "video" ? { ...p, isPaused: true } : p,
        ),
      }))
    }
  },

  resumeMedia: async (asset: MediaAsset) => {
    if (asset.type === "audio") {
      await invoke("resume_audio", { assetId: asset.id })
      set((state) => ({
        activeProcesses: state.activeProcesses.map((p) =>
          p.mediaId === asset.id ? { ...p, isPaused: false } : p,
        ),
      }))
    } else if (asset.type === "video") {
      await emit(Events.PLAY_MEDIA)
      set((state) => ({
        activeProcesses: state.activeProcesses.map((p) =>
          p.type === "video" ? { ...p, isPaused: false } : p,
        ),
      }))
    }
  },

  stopMedia: async (asset: MediaAsset) => {
    if (asset.type === "audio") {
      await invoke("stop_audio", { assetId: asset.id })
      set((state) => ({
        activeProcesses: state.activeProcesses.filter(
          (p) => p.mediaId !== asset.id,
        ),
      }))
    } else {
      await emit(Events.STOP_MEDIA)
      set((state) => ({
        activeProcesses: state.activeProcesses.filter(
          (p) => p.type !== "video",
        ),
      }))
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
    set((state) => ({
      activeProcesses: state.activeProcesses.map((p) =>
        p.mediaId === assetId ? { ...p, volume } : p,
      ),
    }))

    const project = useProjectStore.getState().project
    const asset = project?.mediaAssets.find((a) => a.id === assetId)

    if (asset?.type === "audio") {
      await invoke("set_volume_audio", { assetId, volume })
    } else if (asset?.type === "video") {
      const masterFactor = get().masterVolume / 100
      await emit(Events.SET_MEDIA_VOLUME, { volume: volume * masterFactor })
    }
  },

  executeNode: async (node, scene) => {
    const { isPaused, isPlaying, currentSceneId } = get()
    // Stop if playback stopped, paused, or if we switched to another scene
    if (!isPlaying || isPaused || currentSceneId !== scene.id) return

    console.log(`[Playback] Executing node ${node.type} (${node.id})`)

    // Find next node for preview
    const outgoingEdges = scene.edges.filter((e) => e.source === node.id)

    set({
      currentNodeId: node.id,
      waitingFor: { type: null },
      executionStack: [...outgoingEdges.map((e) => e.target)],
    })

    const project = useProjectStore.getState().project
    if (!project) return

    switch (node.type) {
      case "start":
        const data = node.data as StartData
        if (data.stopMedia) {
          await emit(Events.STOP_MEDIA)
          await invoke("stop_all_audio")
          set((state) => ({
            activeProcesses: state.activeProcesses.filter(
              (p) => !["video", "audio"].includes(p.type),
            ),
          }))
        }
        // Just proceed to next
        break

      case "light-preset": {
        const data = node.data as LightPresetData
        const dmxStore = useDMXStore.getState()

        const preset = project.presets.find((p) => p.id === data.presetId)
        if (!preset) return

        const fullUniverse = decompressUniverse(preset.universe)
        dmxStore.setUniverse(fullUniverse, data.transition)

        set((state) => ({
          activeProcesses: [
            // Only one light preset at a time
            ...state.activeProcesses.filter((p) => p.type !== "light-preset"),
            {
              nodeId: node.id,
              type: data.type,
              label: data.label,
              startTime: Date.now(),
            },
          ],
        }))
        break
      }

      case "audio": {
        const data = node.data as AudioData
        const asset = project.mediaAssets.find((a) => a.id === data.assetId)

        switch (data.action) {
          case "play":
            if (!asset) break
            await invoke("play_audio", {
              assetId: asset.id,
              path: forPlayback(asset).url,
              volume: data.volume,
              loopAsset: data.loop,
            })

            set((state) => ({
              activeProcesses: [
                ...state.activeProcesses,
                {
                  nodeId: node.id,
                  mediaId: asset.id,
                  type: data.type,
                  label: data.label,
                  startTime: Date.now(),
                  isPaused: false,
                  volume: data.volume ?? 1,
                },
              ],
            }))
            break
          case "pause":
            if (asset) {
              await invoke("pause_audio", { assetId: asset.id })
              set((state) => ({
                activeProcesses: state.activeProcesses.map((p) =>
                  p.mediaId === asset.id ? { ...p, isPaused: true } : p,
                ),
              }))
            } else {
              await invoke("pause_all_audio")
              set((state) => ({
                activeProcesses: state.activeProcesses.map((p) =>
                  p.type === "audio" ? { ...p, isPaused: true } : p,
                ),
              }))
            }
            break
          case "stop":
            if (asset) {
              await invoke("stop_audio", { assetId: asset.id })
              set((state) => ({
                activeProcesses: state.activeProcesses.filter(
                  (p) => p.mediaId !== asset.id,
                ),
              }))
            } else {
              await invoke("stop_all_audio")
              set((state) => ({
                activeProcesses: state.activeProcesses.filter(
                  (p) => p.type !== "audio",
                ),
              }))
            }
            break
        }
        break
      }

      case "video": {
        const data = node.data as VideoData
        const mode = data.mode || "video"

        switch (data.action) {
          case "play": {
            let projectionAsset: any = null

            if (mode === "color") {
              projectionAsset = {
                type: "color",
                value: data.color || "#000000",
              }
            } else {
              const asset = project.mediaAssets.find((a) => a.id === data.assetId)
              if (!asset) break
              projectionAsset = forPlayback(asset)
            }

            const videoRelativeVol = data.volume ?? 1
            const masterFactor = get().masterVolume / 100

            await emit(Events.SHOW_MEDIA, {
              asset: projectionAsset,
              fadeIn: data.transition?.duration,
              loop: mode === "video" ? data.loop : false,
              volume: mode === "video" ? videoRelativeVol * masterFactor : 0,
              timestamp: Date.now(),
            })

            set((state) => ({
              activeProcesses: [
                // Only one projector output at a time
                ...state.activeProcesses.filter((p) => p.type !== "video"),
                {
                  nodeId: node.id,
                  mediaId: mode !== "color" ? data.assetId : undefined,
                  type: data.type,
                  label: data.label,
                  startTime: Date.now(),
                  isPaused: false,
                  volume: mode === "video" ? videoRelativeVol : 1,
                },
              ],
            }))
            break
          }
          case "pause":
            if (mode === "video") {
              await emit(Events.PAUSE_MEDIA)
              set((state) => ({
                activeProcesses: state.activeProcesses.map((p) =>
                  p.type === "video" ? { ...p, isPaused: true } : p,
                ),
              }))
            }
            break
          case "stop":
            await emit(Events.STOP_MEDIA)
            set((state) => ({
              activeProcesses: state.activeProcesses.filter(
                (p) => p.type !== "video",
              ),
            }))
            break
        }
        break
      }

      case "delay": {
        const data = node.data as DelayData
        const delayMs = data.duration * 1000
        const delayStart = Date.now()

        // Update countdown every 100ms
        while (Date.now() - delayStart < delayMs) {
          const state = get()
          if (
            !state.isPlaying ||
            state.isPaused ||
            state.currentSceneId !== scene.id
          )
            break

          const remaining = delayMs - (Date.now() - delayStart)
          set({
            waitingFor: {
              type: "time",
              remainingMs: remaining,
              label: `Delay: ${(remaining / 1000).toFixed(1)}s`,
            },
          })
          await new Promise((resolve) => setTimeout(resolve, 100))
        }
        set({ waitingFor: { type: null } })
        break
      }

      case "trigger": {
        const data = node.data as TriggerData

        set({
          waitingFor: {
            type: "manual",
            label: data.label || "Press > to continue",
          },
        })
        // Wait for manual trigger
        await new Promise<void>((resolve) => {
          manualTriggerResolves.push(resolve)
        })

        // After waiting, check again if we are still in the same scene/state
        if (!get().isPlaying || get().currentSceneId !== scene.id) return

        set({ waitingFor: { type: null } })
        break
      }
    }

    // Find and execute next nodes in parallel
    await Promise.all(
      outgoingEdges.map(async (edge) => {
        const nextNode = scene.nodes.find((n) => n.id === edge.target)
        if (nextNode) {
          await get().executeNode(nextNode, scene)
        }
      }),
    )
  },
}))
