import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { TriggerData } from "@/lib/types"
import { Node, type NodeProps } from "@xyflow/react"
import { Textarea } from "../ui/textarea"
import { BaseNode } from "./base-node"
import { useNodeSettings } from "./use-node-settings"

export function TriggerNode({
  data,
  id,
  selected,
}: NodeProps<Node & { data: TriggerData }>) {
  const { localData, setLocalData, handleSave } = useNodeSettings(id, data)

  return (
    <BaseNode
      data={data}
      selected={selected}
      subLabel={data.helpText ? "Wait for action" : "Wait for trigger"}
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
        <Label>Help Text</Label>
        <Textarea
          value={localData.helpText}
          onChange={(e) =>
            setLocalData({ ...localData, helpText: e.target.value })
          }
        />
      </div>
    </BaseNode>
  )
}
