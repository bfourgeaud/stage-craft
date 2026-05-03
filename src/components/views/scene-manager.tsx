import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useProjectStore } from "@/lib/stores/project-store"
import { useMemo, useState } from "react"

import { cn } from "@/lib/utils"
import { Layers, Plus, Trash2 } from "lucide-react"

// Custom node components
import { FlowEditor } from "./scene-editor"

export function SceneEditor() {
  const { project, addScene, removeScene } = useProjectStore()

  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(
    project?.scenes[0]?.id || null,
  )

  const [newSceneName, setNewSceneName] = useState("")

  const selectedScene = useMemo(
    () => project?.scenes.find((s) => s.id === selectedSceneId) || null,
    [project, selectedSceneId],
  )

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
            />
            <Button
              size="icon"
              onClick={handleCreateScene}
              disabled={!newSceneName.trim()}
            >
              <Plus />
            </Button>
          </div>
        </div>
      </div>

      <div className="flex-1">
        <FlowEditor key={selectedScene?.id} scene={selectedScene} />
      </div>
    </div>
  )
}
