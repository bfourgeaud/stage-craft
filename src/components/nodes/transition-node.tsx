import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { TransitionData } from "@/lib/types"
import { Node, type NodeProps } from "@xyflow/react"
import { BaseNode } from "./base-node"
import { useNodeSettings } from "./use-node-settings"

export function TransitionNode({
  data,
  id,
  selected,
}: NodeProps<Node & { data: TransitionData }>) {
  const { localData, setLocalData, handleSave } = useNodeSettings(id, data)

  return (
    <BaseNode
      data={data}
      selected={selected}
      subLabel={`${data.duration}s`}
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
    </BaseNode>
  )
}
