"use client"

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
import { useProjectStore } from "@/lib/stores/project-store"
import type { DelayData } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Handle, Position, type NodeProps } from "@xyflow/react"
import { Clock, Settings } from "lucide-react"
import { useState } from "react"

export function DelayNode({ data, id, selected }: NodeProps) {
  const nodeData = data as DelayData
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
          "bg-node-delay/20 border-2 border-node-delay/20 rounded-lg p-3 min-w-[120px]",
          selected && "border-node-delay",
        )}
      >
        <Handle
          type="target"
          position={Position.Left}
          className="!w-3 !h-3 !bg-node-delay !border-2 !border-background"
        />
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-node-delay/30 flex items-center justify-center">
              <Clock className="h-4 w-4 text-node-delay" />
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
                <DialogTitle>Configure Delay</DialogTitle>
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
                    min={0}
                    step={0.1}
                    value={localData.duration}
                    onChange={(e) =>
                      setLocalData({
                        ...localData,
                        duration: parseFloat(e.target.value) || 0,
                      })
                    }
                  />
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
          className="!w-3 !h-3 !bg-node-delay !border-2 !border-background"
        />
      </div>
    </>
  )
}
