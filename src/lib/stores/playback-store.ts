import type {
  AudioData,
  ConditionData,
  DelayData,
  LightPresetData,
  Scene,
  SceneNode,
  TransitionData,
  VideoData,
} from "@/lib/types"
import { create } from "zustand"
import { useDMXStore } from "./dmx-store"
import { useProjectStore } from "./project-store"

interface PlaybackState {
  isPlaying: boolean
  isPaused: boolean
  currentSceneId: string | null
  currentNodeId: string | null
  nextNodeId: string | null
  executionStack: string[]
  startTime: number | null

  // Waiting state for conditions/delays
  waitingFor: {
    type: "manual" | "time" | "audio-end" | "video-end" | null
    remainingMs?: number
    label?: string
  }

  // Audio/Video elements
  audioElements: Map<string, HTMLAudioElement>
  videoElements: Map<string, HTMLVideoElement>

  // Actions
  play: (sceneId: string) => void
  pause: () => void
  resume: () => void
  stop: () => void
  goToNode: (nodeId: string) => void
  triggerNext: () => void
  executeNode: (node: SceneNode, scene: Scene) => Promise<void>

  // Media management
  registerAudioElement: (id: string, element: HTMLAudioElement) => void
  registerVideoElement: (id: string, element: HTMLVideoElement) => void
  unregisterAudioElement: (id: string) => void
  unregisterVideoElement: (id: string) => void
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
  isPlaying: false,
  isPaused: false,
  currentSceneId: null,
  currentNodeId: null,
  nextNodeId: null,
  executionStack: [],
  startTime: null,
  waitingFor: { type: null },
  audioElements: new Map(),
  videoElements: new Map(),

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
  },

  pause: () => {
    set({ isPaused: true })
    // Pause all audio/video
    const { audioElements, videoElements } = get()
    audioElements.forEach((el) => el.pause())
    videoElements.forEach((el) => el.pause())
  },

  resume: () => {
    set({ isPaused: false })
    // Resume audio/video
    const { audioElements, videoElements } = get()
    audioElements.forEach((el) => {
      if (el.dataset.wasPlaying === "true") el.play()
    })
    videoElements.forEach((el) => {
      if (el.dataset.wasPlaying === "true") el.play()
    })
  },

  stop: () => {
    // Stop all audio/video
    const { audioElements, videoElements } = get()
    audioElements.forEach((el) => {
      el.pause()
      el.currentTime = 0
    })
    videoElements.forEach((el) => {
      el.pause()
      el.currentTime = 0
    })

    // Clear manual triggers
    manualTriggerResolves = []

    // Blackout
    useDMXStore.getState().blackout()

    set({
      isPlaying: false,
      isPaused: false,
      currentSceneId: null,
      currentNodeId: null,
      nextNodeId: null,
      executionStack: [],
      startTime: null,
      waitingFor: { type: null },
    })
  },

  goToNode: (nodeId) => {
    set({ currentNodeId: nodeId })
  },

  triggerNext: () => {
    const resolves = [...manualTriggerResolves]
    manualTriggerResolves = []
    resolves.forEach((resolve) => resolve())
  },

  executeNode: async (node, scene) => {
    const { isPaused, isPlaying } = get()
    if (!isPlaying || isPaused) return

    // Find next node for preview
    const outgoingEdges = scene.edges.filter((e) => e.source === node.id)
    const firstNextNode =
      outgoingEdges.length > 0
        ? scene.nodes.find((n) => n.id === outgoingEdges[0].target)
        : null

    set({
      currentNodeId: node.id,
      nextNodeId: firstNextNode?.id || null,
      waitingFor: { type: null },
    })

    const project = useProjectStore.getState().project
    if (!project) return

    switch (node.type) {
      case "start":
        // Just proceed to next
        break

      case "light-preset": {
        const data = node.data as LightPresetData
        const dmxStore = useDMXStore.getState()

        data.fixtures.forEach((fixtureData) => {
          const fixture = project.fixtures.find(
            (f) => f.id === fixtureData.fixtureId,
          )
          if (!fixture) return

          const channels = fixtureData.channels.map((ch) => ({
            channel: fixture.startChannel + ch.offset,
            value: ch.value,
          }))
          dmxStore.setChannels(channels)
        })
        break
      }

      case "transition": {
        const data = node.data as TransitionData
        const dmxStore = useDMXStore.getState()
        const startUniverse = [...dmxStore.universe]

        // Find target preset if specified
        let targetUniverse = new Array(512).fill(0)
        if (data.targetPresetId) {
          // Find the target node and get its values
          const targetNode = scene.nodes.find(
            (n) => n.id === data.targetPresetId,
          )
          if (targetNode && targetNode.type === "light-preset") {
            const targetData = targetNode.data as LightPresetData
            targetData.fixtures.forEach((fixtureData) => {
              const fixture = project.fixtures.find(
                (f) => f.id === fixtureData.fixtureId,
              )
              if (!fixture) return
              fixtureData.channels.forEach((ch) => {
                targetUniverse[fixture.startChannel + ch.offset - 1] = ch.value
              })
            })
          }
        }

        // Animate transition
        const duration = data.duration * 1000
        const transitionStartTime = Date.now()
        const easing = easings[data.easing] || easings.linear

        set({
          waitingFor: {
            type: "time",
            remainingMs: duration,
            label: `Transition: ${data.duration}s`,
          },
        })

        while (Date.now() - transitionStartTime < duration) {
          if (!get().isPlaying || get().isPaused) break

          const elapsed = Date.now() - transitionStartTime
          const remaining = duration - elapsed
          set({
            waitingFor: {
              type: "time",
              remainingMs: remaining,
              label: `Transition: ${(remaining / 1000).toFixed(1)}s`,
            },
          })

          const progress = easing(Math.min(elapsed / duration, 1))

          const interpolated = startUniverse.map((startVal, i) => {
            const targetVal = targetUniverse[i]
            return Math.round(startVal + (targetVal - startVal) * progress)
          })

          dmxStore.setUniverse(interpolated)
          await new Promise((resolve) => setTimeout(resolve, 25)) // ~40fps
        }
        set({ waitingFor: { type: null } })
        break
      }

      case "audio": {
        const data = node.data as AudioData
        const asset = project.mediaAssets.find((a) => a.id === data.assetId)
        const { audioElements } = get()

        if (asset && audioElements.has(asset.id)) {
          const audio = audioElements.get(asset.id)!
          audio.volume = data.volume
          audio.loop = data.loop

          switch (data.action) {
            case "play":
              audio.currentTime = 0
              await audio.play()
              break
            case "pause":
              audio.pause()
              break
            case "stop":
              audio.pause()
              audio.currentTime = 0
              break
          }
        }
        break
      }

      case "video": {
        const data = node.data as VideoData
        const asset = project.mediaAssets.find((a) => a.id === data.assetId)
        const { videoElements } = get()

        if (asset && videoElements.has(asset.id)) {
          const video = videoElements.get(asset.id)!
          video.volume = data.volume
          video.loop = data.loop

          switch (data.action) {
            case "play":
              video.currentTime = 0
              await video.play()
              break
            case "pause":
              video.pause()
              break
            case "stop":
              video.pause()
              video.currentTime = 0
              break
          }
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

      case "condition": {
        const data = node.data as ConditionData

        switch (data.conditionType) {
          case "manual":
            set({
              waitingFor: { type: "manual", label: "Press > to continue" },
            })
            // Wait for manual trigger
            await new Promise<void>((resolve) => {
              manualTriggerResolves.push(resolve)
            })
            set({ waitingFor: { type: null } })
            break

          case "time":
            if (data.value) {
              const waitMs = data.value * 1000
              const waitStart = Date.now()
              while (Date.now() - waitStart < waitMs) {
                if (!get().isPlaying || get().isPaused) break
                const remaining = waitMs - (Date.now() - waitStart)
                set({
                  waitingFor: {
                    type: "time",
                    remainingMs: remaining,
                    label: `Wait: ${(remaining / 1000).toFixed(1)}s`,
                  },
                })
                await new Promise((resolve) => setTimeout(resolve, 100))
              }
              set({ waitingFor: { type: null } })
            }
            break

          case "audio-end":
            set({
              waitingFor: {
                type: "audio-end",
                label: "Waiting for audio to end",
              },
            })
            // TODO: Implement audio end detection
            break

          case "video-end":
            set({
              waitingFor: {
                type: "video-end",
                label: "Waiting for video to end",
              },
            })
            // TODO: Implement video end detection
            break
        }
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

  registerAudioElement: (id, element) => {
    const { audioElements } = get()
    const newMap = new Map(audioElements)
    newMap.set(id, element)
    set({ audioElements: newMap })
  },

  registerVideoElement: (id, element) => {
    const { videoElements } = get()
    const newMap = new Map(videoElements)
    newMap.set(id, element)
    set({ videoElements: newMap })
  },

  unregisterAudioElement: (id) => {
    const { audioElements } = get()
    const newMap = new Map(audioElements)
    newMap.delete(id)
    set({ audioElements: newMap })
  },

  unregisterVideoElement: (id) => {
    const { videoElements } = get()
    const newMap = new Map(videoElements)
    newMap.delete(id)
    set({ videoElements: newMap })
  },
}))
