import type { StartData } from "@/lib/types"
import { Node, type NodeProps } from "@xyflow/react"
import { Label } from "../ui/label"
import { Switch } from "../ui/switch"
import { Textarea } from "../ui/textarea"
import { BaseNode } from "./base-node"
import { useNodeSettings } from "./use-node-settings"

export function StartNode({
  data,
  id,
  selected,
}: NodeProps<Node & { data: StartData }>) {
  const { localData, setLocalData, handleSave } = useNodeSettings(id, data)

  return (
    <BaseNode
      data={data}
      selected={selected}
      onSave={handleSave}
      onOpen={() => setLocalData(data)}
    >
      <div className="flex items-center gap-2">
        <Switch
          checked={localData.autoFollow}
          onCheckedChange={(v) => setLocalData({ ...localData, autoFollow: v })}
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
          onCheckedChange={(v) => setLocalData({ ...localData, stopMedia: v })}
        />
        <Label>Stop all media</Label>
      </div>
    </BaseNode>
  )
}
