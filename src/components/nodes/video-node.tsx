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
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { useProjectStore } from "@/lib/stores/project-store"
import type { VideoData } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Handle, Position, type NodeProps } from "@xyflow/react"
import { Settings, Video } from "lucide-react"
import { useState } from "react"

export function VideoNode({ data, id, selected }: NodeProps) {
  const nodeData = data as VideoData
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

  const selectedAsset = project?.mediaAssets.find(
    (a) => a.id === localData.assetId,
  )
  const videoAssets =
    project?.mediaAssets.filter((a) => a.type === "video") || []

  return (
    <>
      <div
        className={cn(
          "bg-node-video/20 border-2 border-node-video/20 rounded-lg p-3 min-w-[140px]",
          selected && "border-node-video",
        )}
      >
        <Handle
          type="target"
          position={Position.Left}
          className="!w-3 !h-3 !bg-node-video !border-2 !border-background"
        />
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-node-video/30 flex items-center justify-center">
              <Video className="h-4 w-4 text-node-video" />
            </div>
            <div>
              <span className="text-sm font-medium text-foreground block">
                {nodeData.label}
              </span>
              <span className="text-xs text-muted-foreground capitalize">
                {nodeData.action}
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
                <DialogTitle>Configure Video Cue</DialogTitle>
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
                  <Label>Video Asset</Label>
                  <Select
                    value={localData.assetId || ""}
                    onValueChange={(v) =>
                      setLocalData({ ...localData, assetId: v || undefined })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select video..." />
                    </SelectTrigger>
                    <SelectContent>
                      {videoAssets.map((asset) => (
                        <SelectItem key={asset.id} value={asset.id}>
                          {asset.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {videoAssets.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      No video assets. Add them in Live Mode.
                    </p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label>Action</Label>
                  <Select
                    value={localData.action}
                    onValueChange={(v) =>
                      setLocalData({
                        ...localData,
                        action: v as VideoData["action"],
                      })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="play">Play</SelectItem>
                      <SelectItem value="pause">Pause</SelectItem>
                      <SelectItem value="stop">Stop</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Volume ({Math.round(localData.volume * 100)}%)</Label>
                  <Slider
                    value={[localData.volume]}
                    onValueChange={([v]) =>
                      setLocalData({ ...localData, volume: v })
                    }
                    max={1}
                    step={0.01}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Switch
                    checked={localData.loop}
                    onCheckedChange={(v) =>
                      setLocalData({ ...localData, loop: v })
                    }
                  />
                  <Label>Loop</Label>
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
          className="!w-3 !h-3 !bg-node-video !border-2 !border-background"
        />
      </div>
    </>
  )
}
