import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { sceneElementId } from "@/lib/cue-nav"
import { useProjectStore } from "@/lib/stores/project-store"
import { Layers, Plus } from "lucide-react"
import { useState } from "react"
import { CueEditor } from "./cue-editor"

/** The show: its scenes on the left, all its cues in one list on the right. */
export function SceneEditor() {
  const scenes = useProjectStore((s) => s.project?.scenes) ?? []
  const addScene = useProjectStore((s) => s.addScene)
  const [newSceneName, setNewSceneName] = useState("")
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())

  const toggle = (sceneId: string, open: boolean) =>
    setClosed((current) => {
      const next = new Set(current)
      if (open) next.delete(sceneId)
      else next.add(sceneId)
      return next
    })

  const show = (sceneId: string) => {
    toggle(sceneId, true)
    // Once its cues, or the scene just created, are on the page.
    requestAnimationFrame(() =>
      document.getElementById(sceneElementId(sceneId))?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      }),
    )
  }

  const create = () => {
    if (!newSceneName.trim()) return
    show(addScene(newSceneName.trim()))
    setNewSceneName("")
  }

  return (
    <div className="flex h-full">
      <nav
        aria-label="Scenes"
        className="flex w-64 shrink-0 flex-col border-r border-border bg-card"
      >
        <div className="flex items-center justify-between border-b border-border p-4">
          <h3 className="flex items-center gap-2 font-semibold text-foreground">
            <Layers className="h-4 w-4" />
            Scenes
          </h3>
          {scenes.length > 1 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                setClosed(
                  closed.size > 0
                    ? new Set()
                    : new Set(scenes.map((s) => s.id)),
                )
              }
            >
              {closed.size > 0 ? "Open all" : "Close all"}
            </Button>
          )}
        </div>

        <ol className="flex-1 overflow-auto p-2">
          {scenes.map((scene, index) => (
            <li key={scene.id}>
              <Button
                variant="ghost"
                className="w-full justify-start gap-2"
                onClick={() => show(scene.id)}
              >
                <span className="w-6 shrink-0 text-right text-muted-foreground tabular-nums">
                  {index + 1}
                </span>
                <span className="truncate">{scene.name}</span>
              </Button>
            </li>
          ))}
          {scenes.length === 0 && (
            <li className="py-4 text-center text-sm text-muted-foreground">
              No scenes yet
            </li>
          )}
        </ol>

        <div className="flex gap-2 border-t border-border p-4">
          <Input
            aria-label="Name of the new scene"
            placeholder="New scene name"
            value={newSceneName}
            onChange={(e) => setNewSceneName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && create()}
          />
          <Button
            size="icon"
            title="Add the scene at the end"
            onClick={create}
            disabled={!newSceneName.trim()}
          >
            <Plus />
          </Button>
        </div>
      </nav>

      <div className="min-w-0 flex-1">
        <CueEditor closed={closed} onToggle={toggle} />
      </div>
    </div>
  )
}
