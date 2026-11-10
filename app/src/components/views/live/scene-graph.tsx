import { BaseNode } from "@/components/nodes/base-node"
import {
  usePlaybackStore,
  type NodeProgress,
} from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { NodeData, Project, Scene } from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  Background,
  BackgroundVariant,
  Handle,
  Position,
  ReactFlow,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  useStore,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import { useEffect, useMemo, useRef } from "react"
import { describeNode } from "./node-icon"

type GraphNodeState = "running" | "waiting" | "done" | "ahead"

type GraphNodeData = {
  node: NodeData
  description: string
  state: GraphNodeState
}

const STATE_CLASSES: Record<GraphNodeState, string> = {
  running: "ring-2 ring-primary ring-offset-2 ring-offset-background",
  waiting:
    "ring-2 ring-amber-500 ring-offset-2 ring-offset-background animate-pulse",
  done: "opacity-50",
  ahead: "opacity-25 grayscale",
}

const STATE_LABELS: Partial<Record<GraphNodeState, string>> = {
  running: "Now",
  waiting: "Your cue",
  done: "Done",
}

/** A scene node, read only, styled by where the show is. */
function LiveGraphNode({ data }: NodeProps<Node<GraphNodeData>>) {
  return (
    <div className={cn("rounded-lg transition-all", STATE_CLASSES[data.state])}>
      {/* Edges need handles; they are not meant to be used here. */}
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={false}
        className="opacity-0"
      />
      <BaseNode
        data={data.node}
        selected={data.state === "running" || data.state === "waiting"}
        label={data.description}
        subLabel={STATE_LABELS[data.state]}
        readOnly
        className="[&_span]:max-w-40"
      />
      <Handle
        type="source"
        position={Position.Right}
        isConnectable={false}
        className="opacity-0"
      />
    </div>
  )
}

const nodeTypes = { live: LiveGraphNode }

function graphOf(
  scene: Scene,
  project: Project | null,
  progress: Record<string, NodeProgress>,
  waiting: string[],
) {
  const stateOf = (id: string): GraphNodeState =>
    waiting.includes(id)
      ? "waiting"
      : progress[id] === "running"
        ? "running"
        : progress[id] === "done"
          ? "done"
          : "ahead"

  const nodes: Node<GraphNodeData>[] = scene.nodes.map((node) => ({
    id: node.id,
    type: "live",
    position: node.position,
    data: {
      node: node.data,
      description: describeNode(node, project),
      state: stateOf(node.id),
    },
  }))

  const edges: Edge[] = scene.edges.map((edge) => {
    const from = stateOf(edge.source)
    const to = stateOf(edge.target)
    // The path taken is drawn, the path ahead is faint.
    const taken = from === "done" && to !== "ahead"
    const active = from === "done" && (to === "running" || to === "waiting")
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      animated: active,
      style: {
        stroke: taken ? "var(--primary)" : "var(--muted-foreground)",
        strokeWidth: active ? 2.5 : 1.5,
        opacity: taken ? 0.9 : 0.25,
      },
    }
  })

  return { nodes, edges }
}

/**
 * Frames the steps in progress with the ones just before and after, at a
 * readable size, and follows them as the scene goes on. With nothing in
 * progress (scene not started, or over), the whole graph.
 */
function FollowProgress({ scene, focus }: { scene: Scene; focus: string[] }) {
  const { fitView } = useReactFlow()
  const nodesInitialized = useNodesInitialized()
  // Framed again when the panel gets its size (or the window is resized).
  const width = useStore((s) => s.width)
  const height = useStore((s) => s.height)
  const framed = useRef(false)
  const key = focus.join(",")

  useEffect(() => {
    if (!nodesInitialized || width === 0 || height === 0) return
    const ids = new Set(focus)
    for (const edge of scene.edges) {
      if (focus.includes(edge.target)) ids.add(edge.source)
      if (focus.includes(edge.source)) ids.add(edge.target)
    }
    void fitView({
      nodes: focus.length > 0 ? [...ids].map((id) => ({ id })) : undefined,
      padding: 0.2,
      maxZoom: 1,
      // At once the first time, then a short move from step to step.
      duration: framed.current ? 400 : 0,
    })
    framed.current = true
    // `key` stands for `focus`: a new array at every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, scene, nodesInitialized, fitView, width, height])

  return null
}

/**
 * The graph of the scene playing, as drawn in the editor: the steps in
 * progress stand out, the ones ahead are faint. Read only.
 */
export function SceneGraph({ scene }: { scene?: Scene }) {
  const project = useProjectStore((s) => s.project)
  const currentSceneId = usePlaybackStore((s) => s.currentSceneId)
  const nodeProgress = usePlaybackStore((s) => s.nodeProgress)
  const waitingTriggerIds = usePlaybackStore((s) => s.waitingTriggerIds)

  const isCurrent = !!scene && scene.id === currentSceneId
  const graph = useMemo(
    () =>
      scene &&
      graphOf(
        scene,
        project,
        isCurrent ? nodeProgress : {},
        isCurrent ? waitingTriggerIds : [],
      ),
    [scene, project, isCurrent, nodeProgress, waitingTriggerIds],
  )

  if (!scene || !graph) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        No scene to show.
      </p>
    )
  }

  return (
    <div className="relative size-full">
      {!isCurrent && (
        <p className="absolute top-2 left-3 z-10 rounded bg-background/80 px-2 py-0.5 text-xs text-muted-foreground">
          Next scene: {scene.name}
        </p>
      )}
      {/* A new scene is laid out and framed again. */}
      <LiveFlow key={scene.id} scene={scene} graph={graph} />
    </div>
  )
}

function LiveFlow({
  scene,
  graph,
}: {
  scene: Scene
  graph: ReturnType<typeof graphOf>
}) {
  // Held in React Flow state: it stores there the measured size of each node,
  // without which it cannot frame them.
  const [nodes, setNodes, onNodesChange] = useNodesState(graph.nodes)

  useEffect(() => {
    setNodes((current) =>
      graph.nodes.map((node) => ({
        ...node,
        measured: current.find((n) => n.id === node.id)?.measured,
      })),
    )
  }, [graph.nodes, setNodes])

  return (
    <ReactFlow
      nodes={nodes}
      edges={graph.edges}
      onNodesChange={onNodesChange}
      nodeTypes={nodeTypes}
      // Framed by FollowProgress, which follows the scene.
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable={false}
      // Space is GO in the live view, never a React Flow pan key.
      panActivationKeyCode={null}
      zoomActivationKeyCode={null}
      minZoom={0.2}
      className="bg-background"
    >
      <Background
        variant={BackgroundVariant.Dots}
        gap={16}
        size={1}
        color="var(--border)"
      />
      <FollowProgress
        scene={scene}
        focus={graph.nodes
          .filter(
            (n) => n.data.state === "running" || n.data.state === "waiting",
          )
          .map((n) => n.id)}
      />
    </ReactFlow>
  )
}
