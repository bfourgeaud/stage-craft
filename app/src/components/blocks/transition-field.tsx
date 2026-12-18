import { EasingType, Transition } from "@/lib/types"
import { InputGroup, InputGroupAddon, InputGroupText } from "../ui/input-group"
import { InputGroupNumberInput } from "../ui/number-input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select"

export function TransitionField({
  value,
  onChange,
}: {
  value: Transition
  onChange: (t: Transition) => void
}) {
  return (
    <div className="flex gap-2">
      <InputGroup className="flex-1">
        <InputGroupNumberInput
          value={value.duration}
          min={0}
          step={0.5}
          aria-label="Length in seconds"
          onChange={(v) =>
            onChange({ ...value, duration: Math.max(0, v ?? 0) })
          }
        />
        <InputGroupAddon align={"inline-end"}>
          <InputGroupText>s</InputGroupText>
        </InputGroupAddon>
      </InputGroup>
      <Select
        value={value.easing}
        onValueChange={(v: EasingType) => onChange({ ...value, easing: v })}
      >
        <SelectTrigger className="w-full max-w-32">
          <SelectValue placeholder="Select type..." />
        </SelectTrigger>
        <SelectContent>
          {["linear", "ease-in", "ease-out", "ease-in-out"].map((e) => (
            <SelectItem key={e} value={e}>
              {e}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
