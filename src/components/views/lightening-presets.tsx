import { useProjectStore } from "@/lib/stores/project-store"
import { cn } from "@/lib/utils"
import { ComponentProps } from "react"

export function LightPresets({ className, ...props }: ComponentProps<"div">) {
  const { project } = useProjectStore()

  return (
    <div className={cn("", className)} {...props}>
      {project?.presets.map((preset) => (
        <div key={preset.id}>{preset.label}</div>
      ))}
    </div>
  )
}
