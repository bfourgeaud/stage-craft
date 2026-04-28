import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useProjectStore } from "@/lib/stores/project-store"
import type { TransitionData } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Handle, Position, type NodeProps } from "@xyflow/react"
import { ArrowRight, Settings } from "lucide-react"
import { useState } from "react"

export function TransitionNode({ data, id, selected }: NodeProps) {
  const nodeData = data as TransitionData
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
    <>
      <div
        className={cn(
          "bg-node-transition/20 border-2 border-node-transition/20 rounded-lg p-3 min-w-[140px]",
          selected && "border-node-transition",
        )}
      >
        <Handle
          type="target"
          position={Position.Left}
          className="!w-3 !h-3 !bg-node-transition !border-2 !border-background"
        />
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-node-transition/30 flex items-center justify-center">
              <ArrowRight className="h-4 w-4 text-node-transition" />
            </div>
            <div>
              <span className="text-sm font-medium text-foreground block">
                {nodeData.label}
              </span>
              <span className="text-xs text-muted-foreground">
                {nodeData.duration}s
              </span>
            </div>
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
                <DialogTitle>Configure Transition</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 py-4">
                <div className="space-y-2">
                  <Label>Label</Label>
                  <Input
                    value={localData.label}
                    onChange={(e) =>
                      setLocalData({ ...localData, label: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label>Duration (seconds)</Label>
                  <Input
                    type="number"
                    min={0.1}
                    step={0.1}
                    value={localData.duration}
                    onChange={(e) =>
                      setLocalData({
                        ...localData,
                        duration: parseFloat(e.target.value) || 1,
                      })
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label>Easing</Label>
                  <Select
                    value={localData.easing}
                    onValueChange={(v) =>
                      setLocalData({
                        ...localData,
                        easing: v as TransitionData["easing"],
                      })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="linear">Linear</SelectItem>
                      <SelectItem value="ease-in">Ease In</SelectItem>
                      <SelectItem value="ease-out">Ease Out</SelectItem>
                      <SelectItem value="ease-in-out">Ease In/Out</SelectItem>
                    </SelectContent>
                  </Select>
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
          className="!w-3 !h-3 !bg-node-transition !border-2 !border-background"
        />
      </div>
    </>
  )
}
