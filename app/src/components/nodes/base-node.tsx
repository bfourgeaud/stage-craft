import { Button } from "@/components/ui/button"
import { NodeData } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Handle, Position } from "@xyflow/react"
import { cva } from "class-variance-authority"
import {
  Clock,
  Hand,
  Lightbulb,
  Music,
  Play,
  Settings,
  Video,
} from "lucide-react"
import { PropsWithChildren, useState } from "react"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog"

const nodeVariants = cva(
  "border-2 rounded-lg p-3 min-w-40 transition-colors *:data-[slot=handle]:border-background *:data-[slot=handle]:border-2 *:data-[slot=handle]:size-3",
  {
    variants: {
      type: {
        audio:
          "bg-node-audio/20 border-node-audio/20 data-[selected=true]:border-node-audio *:data-[slot=handle]:bg-node-audio *:data-[slot=node-icon]:text-node-audio *:data-[slot=node-icon]:bg-node-audio/30",
        video:
          "bg-node-video/20 border-node-video/20 data-[selected=true]:border-node-video *:data-[slot=handle]:bg-node-video *:data-[slot=node-icon]:text-node-video *:data-[slot=node-icon]:bg-node-video/30",
        "light-preset":
          "bg-node-light/20 border-node-light/20 data-[selected=true]:border-node-light *:data-[slot=handle]:bg-node-light *:data-[slot=node-icon]:text-node-light *:data-[slot=node-icon]:bg-node-light/30",
        delay:
          "bg-node-delay/20 border-node-delay/20 data-[selected=true]:border-node-delay *:data-[slot=handle]:bg-node-delay *:data-[slot=node-icon]:text-node-delay *:data-[slot=node-icon]:bg-node-delay/30",
        trigger:
          "bg-node-trigger/20 border-node-trigger/20 data-[selected=true]:border-node-trigger *:data-[slot=handle]:bg-node-trigger *:data-[slot=node-icon]:text-node-trigger *:data-[slot=node-icon]:bg-node-trigger/30",
        start:
          "bg-node-start/20 border-node-start/20 data-[selected=true]:border-node-start *:data-[slot=handle]:bg-node-start *:data-[slot=node-icon]:text-node-start *:data-[slot=node-icon]:bg-node-start/30",
      },
    },
    defaultVariants: {
      type: "start",
    },
  },
)

const resolveIcon = ({ type }: { type: string }) => {
  switch (type) {
    case "light-preset":
      return Lightbulb
    case "trigger":
      return Hand
    case "audio":
      return Music
    case "video":
      return Video
    case "delay":
      return Clock
    default:
      return Play
  }
}

interface BaseNodeProps {
  data: NodeData
  selected: boolean
  label?: string
  subLabel?: string
  icon?: React.ComponentType<{ className?: string }>
  onSave?: () => void
  onOpen?: () => void
  className?: string
  readOnly?: boolean
}

export function BaseNode({
  selected,
  className,
  data,
  label,
  subLabel,
  icon,
  onSave,
  onOpen,
  children,
  readOnly,
}: PropsWithChildren<BaseNodeProps>) {
  const NodeIcon = icon ?? resolveIcon(data)
  const [isOpen, setIsOpen] = useState(false)

  const handleSave = () => {
    if (readOnly) return
    onSave?.()
    setIsOpen(false)
  }

  const handleOpen = (open: boolean) => {
    if (readOnly) return
    setIsOpen(open)
    if (open) onOpen?.()
  }

  return (
    <div
      data-selected={selected}
      className={cn(nodeVariants({ type: data.type, className }))}
    >
      {data.type != "start" && !readOnly && (
        <Handle data-slot="handle" type="target" position={Position.Left} />
      )}

      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div
            data-slot="node-icon"
            className="size-8 rounded-full flex items-center justify-center"
          >
            <NodeIcon className="size-4" />
          </div>
          <div>
            <span className="text-sm font-medium text-foreground block truncate max-w-20">
              {label ?? data.label}
            </span>
            {subLabel && (
              <span className="text-xs text-muted-foreground capitalize block">
                {subLabel}
              </span>
            )}
          </div>
        </div>

        {!readOnly && (
          <Dialog open={isOpen} onOpenChange={handleOpen}>
            <DialogTrigger asChild>
              <Button variant="ghost" size="icon" className="h-6 w-6">
                <Settings className="h-3 w-3" />
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Settings</DialogTitle>
              </DialogHeader>
              <div className="grid gap-4 py-6">{children}</div>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="outline">Cancel</Button>
                </DialogClose>
                <Button onClick={handleSave}>Save</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </div>

      {!readOnly && (
        <Handle data-slot="handle" type="source" position={Position.Right} />
      )}
    </div>
  )
}
