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
import type { ConditionData } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Handle, Position, type NodeProps } from "@xyflow/react"
import { GitBranch, Settings } from "lucide-react"
import { useState } from "react"

export function ConditionNode({ data, id, selected }: NodeProps) {
  const nodeData = data as ConditionData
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

  const conditionLabels: Record<ConditionData["conditionType"], string> = {
    manual: "Manual Trigger",
    time: "Time-based",
    "audio-end": "Audio Ends",
    "video-end": "Video Ends",
  }

  return (
    <>
      <div
        className={cn(
          "bg-node-condition/20 border-2 border-node-condition/20 rounded-lg p-3 min-w-[140px]",
          selected && "border-node-condition",
        )}
      >
        <Handle
          type="target"
          position={Position.Left}
          className="!w-3 !h-3 !bg-node-condition !border-2 !border-background"
        />
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-node-condition/30 flex items-center justify-center">
              <GitBranch className="h-4 w-4 text-node-condition" />
            </div>
            <div>
              <span className="text-sm font-medium text-foreground block">
                {nodeData.label}
              </span>
              <span className="text-xs text-muted-foreground">
                {conditionLabels[nodeData.conditionType]}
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
                <DialogTitle>Configure Condition</DialogTitle>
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
                  <Label>Condition Type</Label>
                  <Select
                    value={localData.conditionType}
                    onValueChange={(v) =>
                      setLocalData({
                        ...localData,
                        conditionType: v as ConditionData["conditionType"],
                      })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="manual">Manual Trigger</SelectItem>
                      <SelectItem value="time">Time-based</SelectItem>
                      <SelectItem value="audio-end">When Audio Ends</SelectItem>
                      <SelectItem value="video-end">When Video Ends</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {localData.conditionType === "time" && (
                  <div className="space-y-2">
                    <Label>Wait Time (seconds)</Label>
                    <Input
                      type="number"
                      min={0}
                      step={0.1}
                      value={localData.value || 0}
                      onChange={(e) =>
                        setLocalData({
                          ...localData,
                          value: parseFloat(e.target.value) || 0,
                        })
                      }
                    />
                  </div>
                )}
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
          className="!w-3 !h-3 !bg-node-condition !border-2 !border-background"
        />
      </div>
    </>
  )
}
