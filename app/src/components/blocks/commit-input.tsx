import { Input } from "@/components/ui/input"
import { useState, type ComponentProps } from "react"

/**
 * A text field saved when the user leaves it (or presses Enter), not at each
 * key: one change of the project, so one step of undo. Escape gives up.
 */
export function CommitInput({
  value,
  onCommit,
  ...props
}: Omit<
  ComponentProps<typeof Input>,
  "value" | "onChange" | "onBlur" | "onKeyDown"
> & {
  value: string
  onCommit: (value: string) => void
}) {
  // Only while typing: an undo, or another item, shows at once otherwise.
  const [draft, setDraft] = useState<string | null>(null)

  return (
    <Input
      {...props}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null && draft !== value) onCommit(draft)
        setDraft(null)
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur()
        if (e.key === "Escape") setDraft(null)
      }}
    />
  )
}
