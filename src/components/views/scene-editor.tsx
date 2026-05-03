import { SceneProvider } from "@/lib/contexts/scene-context"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import { NodeData, NodeType, Scene, SceneNode } from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  addEdge,
  Background,
  BackgroundVariant,
  Connection,
  Controls,
  Edge,
  Node,
  Panel,
  ReactFlow,
  useEdgesState,
  useNodesState,
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import {
  ChevronRightIcon,
  Clock,
  Hand,
  Lightbulb,
  Music,
  PauseIcon,
  Play,
  PlayIcon,
  SkipForwardIcon,
  SquareIcon,
  Video,
} from "lucide-react"
import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react"
import { AudioNode } from "../nodes/audio-node"
import { DelayNode } from "../nodes/delay-node"
import { LightPresetNode } from "../nodes/light-preset-node"
import { StartNode } from "../nodes/start-node"
import { TransitionNode } from "../nodes/transition-node"
import { TriggerNode } from "../nodes/trigger-node"
import { VideoNode } from "../nodes/video-node"
import { Button } from "../ui/button"
import { ButtonGroup } from "../ui/button-group"
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty"

export function FlowEditor({ scene }: { scene: Scene | null }) {
  const {
    addNode,
    removeNode,
    updateNode,
    addEdge: addNodeEdge,
    removeEdge: removeNodeEdge,
  } = useProjectStore()

  const { isPlaying } = usePlaybackStore()

  if (!scene) return <EmptyCue />

  // Convert scene nodes/edges to React Flow format
  const initialNodes: Node<NodeData & { [key: string]: any }>[] =
    scene.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      position: node.position,
      data: node.data,
    }))

  const initialEdges: Edge[] = scene.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.sourceHandle,
    targetHandle: edge.targetHandle,
    animated: true,
    style: { stroke: "var(--primary)", strokeWidth: 2 },
  }))

  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)

  // Sync scene changes to React Flow state (for node data updates from store)
  useEffect(() => {
    setNodes(
      scene.nodes.map((node) => ({
        id: node.id,
        type: node.type,
        position: node.position,
        data: node.data,
      })),
    )
  }, [scene.nodes, setNodes])

  useEffect(() => {
    setEdges(
      scene.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle,
        targetHandle: edge.targetHandle,
        animated: false,
        style: { stroke: "var(--primary)", strokeWidth: 1 },
      })),
    )
  }, [scene.edges, setEdges])

  // Sync changes back to store
  const onConnect = useCallback(
    (connection: Connection) => {
      if (isCyclic({ params: connection, edges })) return
      setEdges((eds) => addEdge(connection, eds))

      if (connection.source && connection.target) {
        startTransition(() => {
          addNodeEdge(scene.id, {
            source: connection.source,
            target: connection.target,
            sourceHandle: connection.sourceHandle || undefined,
            targetHandle: connection.targetHandle || undefined,
          })
        })
      }
    },
    [setEdges, addNodeEdge],
  )

  const onNodeDragStop = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      updateNode(scene.id, node.id, { position: node.position })
    },
    [scene, updateNode],
  )

  const handleAddNode = (type: NodeType) => {
    const defaultData = getDefaultNodeData(type)
    const position = {
      x: 250 + Math.random() * 100,
      y: 200 + Math.random() * 100,
    }

    const newNode: Omit<SceneNode, "id"> = {
      type,
      position,
      data: defaultData,
    }

    const nodeId = addNode(scene.id, newNode)

    setNodes((nds) => [
      ...nds,
      {
        id: nodeId,
        type,
        position,
        data: defaultData,
      },
    ])
  }

  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      // Don't allow deleting start node
      const node = nodes.find((n) => n.id === nodeId)
      if (node?.type === "start") return

      setNodes((nds) => nds.filter((n) => n.id !== nodeId))
      setEdges((eds) =>
        eds.filter((e) => e.source !== nodeId && e.target !== nodeId),
      )
      removeNode(scene.id, nodeId)
    },
    [nodes, setNodes, setEdges, removeNode],
  )

  // Handle keyboard delete
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.key === "Delete" || e.key === "Backspace") && selectedNodeId) {
        // Don't delete if focused on input
        if (
          (e.target as HTMLElement)?.tagName === "INPUT" ||
          (e.target as HTMLElement)?.tagName === "TEXTAREA"
        )
          return
        handleDeleteNode(selectedNodeId)
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [selectedNodeId, handleDeleteNode])

  const handleEdgeDelete = useCallback(
    (edgeId: string) => {
      setEdges((eds) => eds.filter((e) => e.id !== edgeId))
      removeNodeEdge(scene.id, edgeId)
    },
    [setEdges, removeNodeEdge],
  )

  const onSelectionChange = useCallback(
    ({ nodes: selectedNodes }: { nodes: Node[] }) => {
      if (selectedNodes.length === 1) {
        setSelectedNodeId(selectedNodes[0].id)
      } else {
        setSelectedNodeId(null)
      }
    },
    [],
  )

  // Memoize nodes with delete handler in data
  const nodesWithHandlers = useMemo(
    () =>
      nodes.map((node) => ({
        ...node,
        data: {
          ...node.data,
          onDelete:
            node.type !== "start" ? () => handleDeleteNode(node.id) : undefined,
        },
      })),
    [nodes, handleDeleteNode],
  )

  return (
    <SceneProvider sceneId={scene.id}>
      <div className="h-full w-full">
        <ReactFlow
          nodes={nodesWithHandlers}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onNodeDragStop={onNodeDragStop}
          onSelectionChange={onSelectionChange}
          onEdgeDoubleClick={(_, edge) => handleEdgeDelete(edge.id)}
          nodeTypes={nodeTypes}
          fitView
          className="bg-background"
          defaultEdgeOptions={{
            animated: false,
            style: { stroke: "var(--primary)", strokeWidth: 1 },
          }}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={16}
            size={1}
            color="var(--border)"
          />
          <Controls className="bg-card! border-border! [&>button]:bg-card! [&>button]:border-border! [&>button]:text-foreground! [&>button:hover]:bg-muted!" />

          {/* Add Node Panel */}
          <Panel position="top-left" className="m-4!">
            <Card className="w-auto">
              <CardHeader className="p-3 pb-2">
                <CardTitle className="text-sm">Add Node</CardTitle>
              </CardHeader>
              <CardContent className="p-3 pt-0">
                <div className="flex flex-wrap gap-2">
                  {Object.entries(nodeTypeConfig)
                    .filter(([type]) => type !== "start")
                    .map(([type, config]) => (
                      <Button
                        key={type}
                        variant="outline"
                        size="sm"
                        className={cn("text-xs gap-1.5")}
                        style={{
                          borderColor: `var(--${config.color})`,
                          color: `var(--${config.color})`,
                        }}
                        onClick={() => handleAddNode(type as NodeType)}
                      >
                        {config.icon}
                        {config.label}
                      </Button>
                    ))}
                </div>
              </CardContent>
            </Card>
          </Panel>

          {/* Scene Info */}
          <Panel position="top-right" className="m-4!">
            <Card className="w-48">
              <CardContent className="p-3">
                <p className="text-sm font-medium text-foreground">
                  {scene.name}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  {nodes.length} nodes / {edges.length} connections
                </p>
              </CardContent>
            </Card>
          </Panel>

          {/* Player */}
          <Panel position="bottom-center">
            <Player scene={scene} />
          </Panel>
        </ReactFlow>
      </div>
    </SceneProvider>
  )
}

function Player({ scene }: { scene: Scene }) {
  const {
    isPlaying,
    isPaused,
    currentNodeId,
    executionStack,
    waitingFor,
    init,
    play,
    pause,
    resume,
    stop,
    quit,
    triggerNext,
  } = usePlaybackStore()

  const currentNode = useMemo(
    () => scene.nodes.find((node) => node.id === currentNodeId),
    [scene, currentNodeId],
  )

  const nextNodes = useMemo(
    () =>
      executionStack.map((nodeId) =>
        scene.nodes.find((node) => node.id === nodeId),
      ),
    [scene, executionStack],
  )

  return (
    <Card>
      <CardHeader className="text-center">
        <CardTitle>Player</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <ButtonGroup>
          <ButtonGroup>
            <Button
              variant={"outline"}
              onClick={() =>
                isPlaying
                  ? isPaused
                    ? resume()
                    : pause()
                  : init().then(() => play(scene.id))
              }
            >
              {isPaused || !isPlaying ? <PlayIcon /> : <PauseIcon />}
            </Button>
          </ButtonGroup>
          <ButtonGroup>
            <Button variant={"outline"} onClick={quit}>
              <SquareIcon />
            </Button>
            <Button variant={"outline"} onClick={triggerNext}>
              <SkipForwardIcon />
            </Button>
          </ButtonGroup>
        </ButtonGroup>
        {isPlaying && (
          <div className="flex items-center gap-4 overflow-hidden">
            <div className="border p-2 rounded-md bg-accent/20">
              <p>{currentNode?.data.label}</p>
              {waitingFor && (
                <div>
                  <p>Waiting for: {waitingFor.type}</p>
                  {waitingFor.remainingMs && <p>{waitingFor.remainingMs}</p>}
                  {waitingFor.label && <p>{waitingFor.label}</p>}
                </div>
              )}
            </div>

            <ChevronRightIcon className="size-4 shrink-0" />

            <div className="grid gap-2">
              {nextNodes.map((node) => (
                <div key={node?.id} className="border p-2 rounded-md">
                  <p>{node?.data.label}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// Fonction de validation à utiliser dans onConnect
const isCyclic = ({ params, edges }: { params: Connection; edges: Edge[] }) => {
  const { source, target } = params
  if (source === target) return true // Interdire de boucler sur soi-même

  const check = (currentId: string) => {
    const outgoingEdges = edges.filter((e) => e.source === currentId)
    for (const edge of outgoingEdges) {
      if (edge.target === source) return true
      if (check(edge.target)) return true
    }
    return false
  }

  return check(target)
}

export function CueEditor({ scene }: { scene: Scene | null }) {
  if (!scene) return <EmptyCue />

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="border h-24 rounded-md p-2">
        <div className="bg-node-audio rounded-md h-full w-[300px] cursor-pointer" />
      </div>
      <div className="border h-24 rounded-md p-2">
        <div className="bg-node-light rounded-md h-full w-[300px] cursor-pointer" />
      </div>
      <div className="border h-24 rounded-md p-2">
        <div className="bg-node-video rounded-md h-full w-[300px] cursor-pointer" />
      </div>
    </div>
  )
}

function EmptyCue() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>No scene selected</EmptyTitle>
        <EmptyDescription>
          Create or select a scene to start editing
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

const nodeTypes = {
  "light-preset": LightPresetNode,
  transition: TransitionNode,
  audio: AudioNode,
  video: VideoNode,
  delay: DelayNode,
  trigger: TriggerNode,
  start: StartNode,
}

const nodeTypeConfig: Record<
  NodeType,
  { label: string; icon: React.ReactNode; color: string }
> = {
  start: {
    label: "Start",
    icon: <Play className="h-4 w-4" />,
    color: "node-start",
  },
  "light-preset": {
    label: "Light Preset",
    icon: <Lightbulb className="h-4 w-4" />,
    color: "node-light",
  },
  trigger: {
    label: "Trigger",
    icon: <Hand className="h-4 w-4" />,
    color: "node-trigger",
  },
  audio: {
    label: "Audio",
    icon: <Music className="h-4 w-4" />,
    color: "node-audio",
  },
  video: {
    label: "Video",
    icon: <Video className="h-4 w-4" />,
    color: "node-video",
  },
  delay: {
    label: "Delay",
    icon: <Clock className="h-4 w-4" />,
    color: "node-delay",
  },
}

function getDefaultNodeData(type: NodeType): NodeData {
  switch (type) {
    case "start":
      return {
        type: "start",
        label: "Start",
        autoFollow: true,
        stopMedia: true,
      }
    case "light-preset":
      return { type: "light-preset", label: "Light Preset", presetId: "" }
    case "audio":
      return {
        type: "audio",
        label: "Audio Cue",
        volume: 1,
        loop: false,
        action: "play",
      }
    case "video":
      return {
        type: "video",
        label: "Video Cue",
        volume: 1,
        loop: false,
        action: "play",
      }
    case "delay":
      return { type: "delay", label: "Delay", duration: 1 }
    case "trigger":
      return {
        type: "trigger",
        label: "Manual Trigger",
        helpText: undefined,
      }
  }
}
