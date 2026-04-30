import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { ConditionData } from "@/lib/types"
import { Node, type NodeProps } from "@xyflow/react"
import { BaseNode } from "./base-node"
import { useNodeSettings } from "./use-node-settings"

export function ConditionNode({
  data,
  id,
  selected,
}: NodeProps<Node & { data: ConditionData }>) {
  const { localData, setLocalData, handleSave } = useNodeSettings(id, data)

  const conditionLabels: Record<ConditionData["conditionType"], string> = {
    manual: "Manual Trigger",
    time: "Time-based",
    "audio-end": "Audio Ends",
    "video-end": "Video Ends",
  }

  return (
    <BaseNode
      data={data}
      selected={selected}
      subLabel={conditionLabels[data.conditionType]}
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
    </BaseNode>
  )
}
