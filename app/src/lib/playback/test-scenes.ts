import type { NodeData, NodeType, Scene, SceneNode } from "@/lib/types"

/** Builds scene graphs for the engine tests. */
export function node(
  id: string,
  type: NodeType,
  data: Partial<NodeData> = {},
): SceneNode {
  const defaults: Record<NodeType, NodeData> = {
    start: {
      type: "start",
      label: "Start",
      autoFollow: false,
      stopMedia: false,
    },
    "light-preset": { type: "light-preset", label: id, presetId: "preset" },
    audio: {
      type: "audio",
      label: id,
      assetId: "sound",
      volume: 1,
      loop: false,
      action: "play",
    },
    video: {
      type: "video",
      label: id,
      mode: "video",
      assetId: "clip",
      volume: 1,
      loop: false,
      action: "play",
    },
    delay: { type: "delay", label: id, duration: 1 },
    trigger: { type: "trigger", label: id },
  }
  return {
    id,
    type,
    position: { x: 0, y: 0 },
    data: { ...defaults[type], ...data } as NodeData,
  }
}

/** `edges` as "a>b" strings. */
export function scene(
  nodes: SceneNode[],
  edges: string[],
  id = "scene",
): Scene {
  return {
    id,
    name: id,
    nodes,
    edges: edges.map((e, i) => {
      const [source, target] = e.split(">")
      return { id: `e${i}`, source, target }
    }),
  }
}
