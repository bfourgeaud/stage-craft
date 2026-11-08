import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { DEFAULT_TRANSITION } from "@/lib/constants"
import { useProjectStoreShallow } from "@/lib/stores/project-store"
import type { LightPresetData } from "@/lib/types"
import { Node, type NodeProps } from "@xyflow/react"
import { useState } from "react"
import { TransitionField } from "../blocks/transition-field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select"
import { Switch } from "../ui/switch"
import { BaseNode } from "./base-node"
import { useNodeSettings } from "./use-node-settings"

export function LightPresetNode({
  data,
  id,
  selected,
}: NodeProps<Node & { data: LightPresetData }>) {
  const { localData, setLocalData, handleSave } = useNodeSettings(id, data)
  const [hasTranstion, setHasTranstion] = useState(!!data.transition)

  const presets = useProjectStoreShallow((s) => s.project?.presets ?? [])
  const currentPreset = presets.find((p) => p.id === data.presetId)

  const toggleTransition = (val: boolean) => {
    setHasTranstion(val)
    setLocalData({
      ...localData,
      transition: val ? DEFAULT_TRANSITION : undefined,
    })
  }

  return (
    <BaseNode
      data={data}
      selected={selected}
      subLabel={currentPreset?.label ?? "No preset"}
      onSave={handleSave}
      onOpen={() => setLocalData(data)}
    >
      <div className="space-y-2">
        <Label>Preset Name</Label>
        <Input
          value={localData.label}
          onChange={(e) =>
            setLocalData({ ...localData, label: e.target.value })
          }
        />
      </div>

      <div className="space-y-3">
        <Label>Preset</Label>
        <Select
          value={localData.presetId || ""}
          onValueChange={(v) =>
            setLocalData({ ...localData, presetId: v || undefined })
          }
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Select audio..." />
          </SelectTrigger>
          <SelectContent>
            {presets.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center space-x-2">
          <Switch
            id="set-transition"
            checked={hasTranstion}
            onCheckedChange={toggleTransition}
          />
          <Label htmlFor="set-transition">Transition</Label>
        </div>

        {localData.transition && (
          <TransitionField
            value={localData.transition}
            onChange={(v) => setLocalData({ ...localData, transition: v })}
          />
        )}
      </div>
    </BaseNode>
  )
}
