import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { useEffect, useRef, useState } from "react"

export function EditableText({
  value,
  onSave,
  className,
}: {
  value: string
  onSave: (newValue: string) => void
  className?: string
}) {
  const [isEditing, setIsEditing] = useState(false)
  const [tempValue, setTempValue] = useState(value)
  const inputRef = useRef<HTMLInputElement>(null)

  // Auto-focus quand on commence l'édition
  useEffect(() => {
    if (isEditing) inputRef.current?.focus()
  }, [isEditing])

  const handleBlur = () => {
    setIsEditing(false)
    if (tempValue !== value) onSave(tempValue)
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") handleBlur()
    if (e.key === "Escape") {
      setTempValue(value) // Annuler
      setIsEditing(false)
    }
  }

  if (isEditing) {
    return (
      <Input
        ref={inputRef}
        value={tempValue}
        onChange={(e) => setTempValue(e.target.value)}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        onClick={(e) => e.stopPropagation()}
        className="h-6 py-0 px-1 text-sm focus-visible:ring-1"
      />
    )
  }

  return (
    <span
      onClick={(e) => {
        e.stopPropagation()
        setIsEditing(true)
      }}
      className={cn(
        "cursor-text hover:bg-accent/50 px-1 rounded transition-colors",
        className,
      )}
    >
      {value}
    </span>
  )
}
