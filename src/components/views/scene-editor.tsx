import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useProjectStore } from "@/lib/stores/project-store"
import type {
  NodeData,
  NodeType,
  Scene,
  SceneEdge,
  SceneNode,
} from "@/lib/types"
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
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react"

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import {
  ArrowRight,
  Clock,
  GitBranch,
  Layers,
  Lightbulb,
  Music,
  Play,
  Plus,
  Trash2,
  Video,
} from "lucide-react"

// Custom node components
import { AudioNode } from "@/components/nodes/audio-node"
import { ConditionNode } from "@/components/nodes/condition-node"
import { DelayNode } from "@/components/nodes/delay-node"
import { LightPresetNode } from "@/components/nodes/light-preset-node"
import { StartNode } from "@/components/nodes/start-node"
import { TransitionNode } from "@/components/nodes/transition-node"
import { VideoNode } from "@/components/nodes/video-node"

const nodeTypes = {
  "light-preset": LightPresetNode,
  transition: TransitionNode,
  audio: AudioNode,
  video: VideoNode,
  delay: DelayNode,
  condition: ConditionNode,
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
  transition: {
    label: "Transition",
    icon: <ArrowRight className="h-4 w-4" />,
    color: "node-transition",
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
  condition: {
    label: "Condition",
    icon: <GitBranch className="h-4 w-4" />,
    color: "node-condition",
  },
}

export function SceneEditor() {
  const {
    project,
    addScene,
    updateScene,
    removeScene,
    addNode,
    removeNode,
    addEdge: addSceneEdge,
    removeEdge,
  } = useProjectStore()
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(
    project?.scenes[0]?.id || null,
  )
  const [newSceneName, setNewSceneName] = useState("")

  const selectedScene =
    project?.scenes.find((s) => s.id === selectedSceneId) || null

  const handleCreateScene = () => {
    if (!newSceneName.trim()) return
    const sceneId = addScene(newSceneName.trim())
    setSelectedSceneId(sceneId)
    setNewSceneName("")
  }

  const handleDeleteScene = (sceneId: string) => {
    removeScene(sceneId)
    if (selectedSceneId === sceneId) {
      setSelectedSceneId(project?.scenes[0]?.id || null)
    }
  }

  return (
    <div className="h-full flex">
      {/* Scene List Sidebar */}
      <div className="w-64 border-r border-border bg-card flex flex-col">
        <div className="p-4 border-b border-border">
          <h3 className="font-semibold text-foreground flex items-center gap-2">
            <Layers className="h-4 w-4" />
            Scenes
          </h3>
        </div>

        {/* Scene List */}
        <div className="flex-1 overflow-auto p-2">
          {project?.scenes.map((scene) => (
            <div
              key={scene.id}
              className={cn(
                "flex items-center justify-between p-2 rounded-md cursor-pointer mb-1 group",
                selectedSceneId === scene.id
                  ? "bg-primary/10 text-primary"
                  : "hover:bg-muted text-foreground",
              )}
              onClick={() => setSelectedSceneId(scene.id)}
            >
              <span className="text-sm truncate">{scene.name}</span>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 opacity-0 group-hover:opacity-100 transition-opacity"
                onClick={(e) => {
                  e.stopPropagation()
                  handleDeleteScene(scene.id)
                }}
              >
                <Trash2 className="h-3 w-3" />
              </Button>
            </div>
          ))}

          {project?.scenes.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-4">
              No scenes yet
            </p>
          )}
        </div>

        {/* Add Scene */}
        <div className="p-4 border-t border-border">
          <div className="flex gap-2">
            <Input
              placeholder="New scene name"
              value={newSceneName}
              onChange={(e) => setNewSceneName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleCreateScene()}
              className="h-9"
            />
            <Button
              size="sm"
              onClick={handleCreateScene}
              disabled={!newSceneName.trim()}
            >
              <Plus className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>

      {/* Flow Editor */}
      <div className="flex-1">
        {selectedScene ? (
          <FlowEditor
            key={selectedSceneId}
            scene={selectedScene}
            updateScene={(updates) => updateScene(selectedScene.id, updates)}
            addNode={(node) => addNode(selectedScene.id, node)}
            removeNode={(nodeId) => removeNode(selectedScene.id, nodeId)}
            addEdge={(edge) => addSceneEdge(selectedScene.id, edge)}
            removeEdge={(edgeId) => removeEdge(selectedScene.id, edgeId)}
          />
        ) : (
          <div className="h-full flex items-center justify-center bg-background">
            <Card className="max-w-sm">
              <CardContent className="pt-6 text-center">
                <Layers className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
                <h3 className="font-semibold text-foreground">
                  No scene selected
                </h3>
                <p className="text-sm text-muted-foreground mt-1">
                  Create or select a scene to start editing
                </p>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  )
}

interface FlowEditorProps {
  scene: Scene
  updateScene: (updates: Partial<Scene>) => void
  addNode: (node: Omit<SceneNode, "id">) => string
  removeNode: (nodeId: string) => void
  addEdge: (edge: Omit<SceneEdge, "id">) => void
  removeEdge: (edgeId: string) => void
}

function FlowEditor({
  scene,
  updateScene,
  addNode,
  removeNode,
  addEdge: addSceneEdgeToStore,
  removeEdge,
}: FlowEditorProps) {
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
        animated: true,
        style: { stroke: "var(--primary)", strokeWidth: 2 },
      })),
    )
  }, [scene.edges, setEdges])

  // Sync changes back to store
  const onConnect = useCallback(
    (connection: Connection) => {
      setEdges((eds) => addEdge(connection, eds))

      if (connection.source && connection.target) {
        startTransition(() =>
          addSceneEdgeToStore({
            source: connection.source,
            target: connection.target,
            sourceHandle: connection.sourceHandle || undefined,
            targetHandle: connection.targetHandle || undefined,
          }),
        )
      }
    },
    [setEdges, addSceneEdgeToStore],
  )

  const onNodeDragStop = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      updateScene({
        nodes: scene.nodes.map((n) =>
          n.id === node.id ? { ...n, position: node.position } : n,
        ),
      })
    },
    [scene, updateScene],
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

    const nodeId = addNode(newNode)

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
      removeNode(nodeId)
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
      removeEdge(edgeId)
    },
    [setEdges, removeEdge],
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
          animated: true,
          style: { stroke: "var(--primary)", strokeWidth: 2 },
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
      </ReactFlow>
    </div>
  )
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
      return { type: "light-preset", label: "Light Preset", fixtures: [] }
    case "transition":
      return {
        type: "transition",
        label: "Transition",
        duration: 2,
        easing: "ease-in-out",
      }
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
    case "condition":
      return {
        type: "condition",
        label: "Manual Trigger",
        conditionType: "manual",
      }
  }
}
