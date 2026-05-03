import type {
  AudioData,
  DelayData,
  LightPresetData,
  Scene,
  SceneNode,
  StartData,
  TriggerData,
  VideoData,
} from "@/lib/types"
import { invoke } from "@tauri-apps/api/core"
import { emit, listen } from "@tauri-apps/api/event"
import { create } from "zustand"
import { Events } from "../constants"
import { decompressUniverse } from "../dmx-utils"
import { useDMXStore } from "./dmx-store"
import { useProjectStore } from "./project-store"

interface PlaybackState {
  isLive: boolean
  isPlaying: boolean
  isPaused: boolean
  currentSceneId: string | null
  currentNodeId: string | null
  executionStack: string[]
  startTime: number | null

  // Waiting state for conditions/delays
  waitingFor: {
    type: "manual" | "time" | "audio-end" | "video-end" | null
    remainingMs?: number
    label?: string
  }

  // Actions
  init: () => Promise<void>
  goLive: () => void
  quit: () => void
  play: (sceneId: string) => void
  pause: () => void
  resume: () => void
  stop: () => Promise<void>
  goToNode: (nodeId: string) => void
  triggerNext: () => void
  executeNode: (node: SceneNode, scene: Scene) => Promise<void>
}

// Easing functions
const easings = {
  linear: (t: number) => t,
  "ease-in": (t: number) => t * t,
  "ease-out": (t: number) => t * (2 - t),
  "ease-in-out": (t: number) => (t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t),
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
  executionStack: [],
  startTime: null,
  waitingFor: { type: null },

  init: async () => {
    try {
      await invoke("open_projection_window")

      // On crée une promesse qui se résout au premier événement "projection-ready"
      const projectionReady = listen(Events.PROJECTION_READY, () => {})

      // On utilise Promise.race pour mettre un timer sur l'attente
      await Promise.race([
        projectionReady,
        new Promise((_, reject) => setTimeout(() => reject("timeout"), 3000)),
      ]).catch(() =>
        console.warn("Le projecteur a mis trop de temps à répondre."),
      )
    } catch (e) {
      console.error("Erreur lors de l'ouverture du projecteur", e)
    }
  },

  goLive: () =>
    get()
      .init()
      .then(() => set({ isLive: true })),

  quit: () =>
    get()
      .stop()
      .finally(() => {
        invoke("close_projection_window")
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

    set({
      isPlaying: true,
      isPaused: false,
      currentSceneId: sceneId,
      currentNodeId: startNode.id,
      startTime: Date.now(),
    })

    // Execute from start
    await get().executeNode(startNode, scene)

    console.log("Playback started")
  },

  pause: () => {
    set({ isPaused: true })
    // TODO invoke RUST pause all video
    invoke("pause_all_audio")
    emit(Events.PAUSE_MEDIA)
    console.log("Playback paused")
  },

  resume: () => {
    set({ isPaused: false })
    // TODO invoke RUST resume all video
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

    // Blackout
    useDMXStore.getState().blackout()

    set({
      isPlaying: false,
      isPaused: false,
      currentSceneId: null,
      currentNodeId: null,
      executionStack: [],
      startTime: null,
      waitingFor: { type: null },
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

  executeNode: async (node, scene) => {
    console.log("Executing node", node.type, node.id)
    const { isPaused, isPlaying } = get()
    if (!isPlaying || isPaused) return

    // Find next node for preview
    const outgoingEdges = scene.edges.filter((e) => e.source === node.id)

    set({
      currentNodeId: node.id,
      executionStack: [...outgoingEdges.map((e) => e.target)],
      waitingFor: { type: null },
    })

    const project = useProjectStore.getState().project
    if (!project) return

    switch (node.type) {
      case "start":
        const data = node.data as StartData
        if (data.stopMedia) {
          await emit(Events.STOP_MEDIA)
          await invoke("stop_all_audio")
        }
        // Just proceed to next
        break

      case "light-preset": {
        const data = node.data as LightPresetData
        const dmxStore = useDMXStore.getState()

        const preset = project.presets.find((p) => p.id === data.presetId)
        if (!preset) return

        const fullUniverse = decompressUniverse(preset.universe)
        dmxStore.setUniverse(fullUniverse)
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
              path: asset.url,
              volume: data.volume,
              loopAsset: data.loop,
            })
            break
          case "pause":
            asset
              ? await invoke("pause_audio", { assetId: asset.id })
              : await invoke("pause_all_audio")
            break
          case "stop":
            asset
              ? await invoke("stop_audio", { assetId: asset.id })
              : await invoke("stop_all_audio")
            break
        }
        break
      }

      case "video": {
        const data = node.data as VideoData

        switch (data.action) {
          case "play":
            const asset = project.mediaAssets.find((a) => a.id === data.assetId)
            if (!asset) break
            await emit(Events.SHOW_MEDIA, {
              asset,
              fadeIn: data.transition?.duration,
              loop: data.loop,
              volume: data.volume,
            })
            break
          case "pause":
            await emit(Events.PAUSE_MEDIA)
            break
          case "stop":
            await emit(Events.STOP_MEDIA)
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
          if (!get().isPlaying || get().isPaused) break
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
