import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { DelayData } from "@/lib/types"
import { Node, type NodeProps } from "@xyflow/react"
import { BaseNode } from "./base-node"
import { useNodeSettings } from "./use-node-settings"

export function DelayNode({
  data,
  id,
  selected,
}: NodeProps<Node & { data: DelayData }>) {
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
    </BaseNode>
  )
}
