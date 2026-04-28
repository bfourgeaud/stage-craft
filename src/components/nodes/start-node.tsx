import { useProjectStore } from "@/lib/stores/project-store"
import type { StartData } from "@/lib/types"
import { Handle, Position, type NodeProps } from "@xyflow/react"
import { Play, Settings } from "lucide-react"
import { useState } from "react"
import { Button } from "../ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog"
import { Label } from "../ui/label"
import { Switch } from "../ui/switch"
import { Textarea } from "../ui/textarea"

export function StartNode({ data, id, selected }: NodeProps) {
  const nodeData = data as StartData
  const { project, updateNode } = useProjectStore()
  const [isOpen, setIsOpen] = useState(false)
  const [localData, setLocalData] = useState(nodeData)

  const currentScene = project?.scenes.find((s) =>
    s.nodes.some((n) => n.id === id),
  )

  const handleSave = () => {
    if (currentScene) {
      updateNode(currentScene.id, id, { data: localData })
    }
    setIsOpen(false)
  }

  return (
    <div className="bg-node-start/20 border-2 border-node-start/20 rounded-lg p-3 min-w-[120px]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-full bg-node-start/30 flex items-center justify-center">
            <Play className="h-4 w-4 text-node-start" />
          </div>
          <span className="text-sm font-medium text-foreground">
            {nodeData.label}
          </span>
        </div>
        <Dialog open={isOpen} onOpenChange={setIsOpen}>
          <DialogTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              onClick={() => setLocalData(nodeData)}
            >
              <Settings className="h-3 w-3" />
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Configure Start Conditions</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="flex items-center gap-2">
                <Switch
                  checked={localData.autoFollow}
                  onCheckedChange={(v) =>
                    setLocalData({ ...localData, autoFollow: v })
                  }
                />
                <Label>Auto-Follow</Label>
              </div>
              {!localData.autoFollow && (
                <div className="space-y-2">
                  <Label>Instructions</Label>
                  <Textarea
                    value={localData.instructions}
                    onChange={(e) =>
                      setLocalData({
                        ...localData,
                        instructions: e.target.value,
                      })
                    }
                  />
                </div>
              )}
              <div className="flex items-center gap-2">
                <Switch
                  checked={localData.stopMedia}
                  onCheckedChange={(v) =>
                    setLocalData({ ...localData, stopMedia: v })
                  }
                />
                <Label>Stop all media</Label>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setIsOpen(false)}>
                  Cancel
                </Button>
                <Button onClick={handleSave}>Save</Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="!w-3 !h-3 !bg-node-start !border-2 !border-background"
      />
    </div>
  )
}
