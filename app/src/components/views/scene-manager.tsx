import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useProjectStore } from "@/lib/stores/project-store"
import { useMemo, useState } from "react"

import { cn } from "@/lib/utils"
import { Check, Layers, Pencil, Plus, Trash2 } from "lucide-react"

// Custom node components
import { FlowEditor } from "./scene-editor"

export function SceneEditor() {
  const { project, addScene, removeScene, updateScene } = useProjectStore()

  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(
    project?.scenes[0]?.id || null,
  )

  const [newSceneName, setNewSceneName] = useState("")
  const [editingSceneId, setEditingSceneId] = useState<string | null>(null)
  const [editingSceneName, setEditingSceneName] = useState("")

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

  const startEditing = (
    scene: { id: string; name: string },
    e?: React.MouseEvent,
  ) => {
    e?.stopPropagation()
    setEditingSceneId(scene.id)
    setEditingSceneName(scene.name)
  }

  const handleSaveRename = (sceneId: string) => {
    if (editingSceneName.trim()) {
      updateScene(sceneId, { name: editingSceneName.trim() })
    }
    setEditingSceneId(null)
  }

  const handleCancelRename = () => {
    setEditingSceneId(null)
  }

  return (
    <div className="flex h-full">
      {/* Scene List Sidebar */}
      <div className="flex w-64 flex-col border-r border-border bg-card">
        <div className="border-b border-border p-4">
          <h3 className="flex items-center gap-2 font-semibold text-foreground">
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
                "group mb-1 flex cursor-pointer items-center justify-between gap-1 rounded-md p-2",
                selectedSceneId === scene.id
                  ? "bg-primary/10 text-primary"
                  : "text-foreground hover:bg-muted",
              )}
              onClick={() => setSelectedSceneId(scene.id)}
            >
              {editingSceneId === scene.id ? (
                <div
                  className="flex min-w-0 flex-1 items-center gap-1"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Input
                    autoFocus
                    value={editingSceneName}
                    onChange={(e) => setEditingSceneName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleSaveRename(scene.id)
                      if (e.key === "Escape") handleCancelRename()
                    }}
                    onBlur={() => handleSaveRename(scene.id)}
                    className="h-7 px-2 py-0 text-xs"
                  />
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-6 w-6 shrink-0"
                    onClick={() => handleSaveRename(scene.id)}
                  >
                    <Check className="h-3 w-3 text-green-500" />
                  </Button>
                </div>
              ) : (
                <>
                  <span
                    className="flex-1 truncate text-sm select-none"
                    onDoubleClick={(e) => startEditing(scene, e)}
                  >
                    {scene.name}
                  </span>
                  <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      title="Rename scene"
                      onClick={(e) => startEditing(scene, e)}
                    >
                      <Pencil className="h-3 w-3" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 text-destructive hover:text-destructive"
                      title="Delete scene"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleDeleteScene(scene.id)
                      }}
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                </>
              )}
            </div>
          ))}

          {project?.scenes.length === 0 && (
            <p className="py-4 text-center text-sm text-muted-foreground">
              No scenes yet
            </p>
          )}
        </div>

        {/* Add Scene */}
        <div className="border-t border-border p-4">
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
