import type {
  ActiveProcess,
  AudioData,
  DelayData,
  LightPresetData,
  MonitorDescriptor,
  Scene,
  SceneNode,
  StartData,
  TriggerData,
  VideoData,
} from "@/lib/types"
import { invoke } from "@tauri-apps/api/core"
import { emit, once } from "@tauri-apps/api/event"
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
  startTime: number | null
  executionStack: string[]
  activeProcesses: ActiveProcess[]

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

const selectPlaybackScreen = async (): Promise<
  MonitorDescriptor | undefined
> => {
  const monitors = await invoke<MonitorDescriptor[]>("get_available_monitors")

  // Has only one screen
  if (monitors.length === 1) {
    return monitors.at(0)
  }

  // Has multiple screens
  if (monitors.length > 1) {
    const choices = monitors
      .map((m, i) => `${i}: ${m.name} (${m.width}x${m.height})`)
      .join("\n")
    const choice = prompt(
      `Choisir un écran de projection :\n${choices}\nLaissez vide pour annuler la projection.`,
    )
    if (choice !== null && choice !== "") {
      const index = parseInt(choice)
      if (!isNaN(index) && monitors[index]) {
        return monitors[index]
      }
    }
  }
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

  init: async () => {
    try {
      console.log("[Playback] Init ...")

      const monitor = await selectPlaybackScreen()
      // On ouvre la fenêtre de projection
      await invoke("open_projection_window", { monitorName: monitor?.name })

      // On met le projecteur en blackout
      await useDMXStore.getState().setUniverse(new Uint8Array(512).fill(0))

      // 3. Attente avec Timeout
      await new Promise<void>(async (resolve, reject) => {
        const timeout = setTimeout(() => {
          // On ne rejette pas forcément, on peut juste warn et resolve
          // pour ne pas bloquer tout le démarrage
          console.warn("Le projecteur a mis trop de temps à répondre.")
          unlisten() // Nettoyage de l'écouteur
          resolve()
        }, 3000)

        // Une fois l'événement reçu, on nettoie le timeout et on resolve
        const unlisten = await once(Events.PROJECTION_READY, () => {
          console.log("Projection screen ready")
          clearTimeout(timeout)
          resolve()
        })
      })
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
    set({ isPaused: true })
    invoke("pause_all_audio")
    emit(Events.PAUSE_MEDIA)
    console.log("Playback paused")
  },

  resume: () => {
    set({ isPaused: false })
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
    useDMXStore.getState().blackout(true)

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
              path: asset.url,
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
                },
              ],
            }))
            break
          case "pause":
            asset
              ? await invoke("pause_audio", { assetId: asset.id })
              : await invoke("pause_all_audio")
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
            set((state) => ({
              activeProcesses: [
                // Only one video at a time
                ...state.activeProcesses.filter((p) => p.type !== "video"),
                {
                  nodeId: node.id,
                  mediaId: asset.id,
                  type: data.type,
                  label: data.label,
                  startTime: Date.now(),
                },
              ],
            }))
            break
          case "pause":
            await emit(Events.PAUSE_MEDIA)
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
