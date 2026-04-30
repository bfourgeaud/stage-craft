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
import { useMediaAssetStore } from "@/lib/stores/project-store"
import type { VideoData } from "@/lib/types"
import { Node, type NodeProps } from "@xyflow/react"
import { BaseNode } from "./base-node"
import { useNodeSettings } from "./use-node-settings"

export function VideoNode({
  data,
  id,
  selected,
}: NodeProps<Node & { data: VideoData }>) {
  const { assets } = useMediaAssetStore("video")
  const { localData, setLocalData, handleSave } = useNodeSettings(id, data)

  return (
    <BaseNode
      data={data}
      selected={selected}
      subLabel={data.action}
      onSave={handleSave}
      onOpen={() => setLocalData(data)}
    >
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
            {assets.map((asset) => (
              <SelectItem key={asset.id} value={asset.id}>
                {asset.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {assets.length === 0 && (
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
          onValueChange={([v]) => setLocalData({ ...localData, volume: v })}
          max={1}
          step={0.01}
        />
      </div>
      <div className="flex items-center gap-2">
        <Switch
          checked={localData.loop}
          onCheckedChange={(v) => setLocalData({ ...localData, loop: v })}
        />
        <Label>Loop</Label>
      </div>
    </BaseNode>
  )
}
