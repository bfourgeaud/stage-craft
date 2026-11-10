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
  "min-w-40 rounded-lg border-2 p-3 transition-colors *:data-[slot=handle]:size-3 *:data-[slot=handle]:border-2 *:data-[slot=handle]:border-background",
  {
    variants: {
      type: {
        audio:
          "border-node-audio/20 bg-node-audio/20 data-[selected=true]:border-node-audio *:data-[slot=handle]:bg-node-audio *:data-[slot=node-icon]:bg-node-audio/30 *:data-[slot=node-icon]:text-node-audio",
        video:
          "border-node-video/20 bg-node-video/20 data-[selected=true]:border-node-video *:data-[slot=handle]:bg-node-video *:data-[slot=node-icon]:bg-node-video/30 *:data-[slot=node-icon]:text-node-video",
        "light-preset":
          "border-node-light/20 bg-node-light/20 data-[selected=true]:border-node-light *:data-[slot=handle]:bg-node-light *:data-[slot=node-icon]:bg-node-light/30 *:data-[slot=node-icon]:text-node-light",
        delay:
          "border-node-delay/20 bg-node-delay/20 data-[selected=true]:border-node-delay *:data-[slot=handle]:bg-node-delay *:data-[slot=node-icon]:bg-node-delay/30 *:data-[slot=node-icon]:text-node-delay",
        trigger:
          "border-node-trigger/20 bg-node-trigger/20 data-[selected=true]:border-node-trigger *:data-[slot=handle]:bg-node-trigger *:data-[slot=node-icon]:bg-node-trigger/30 *:data-[slot=node-icon]:text-node-trigger",
        start:
          "border-node-start/20 bg-node-start/20 data-[selected=true]:border-node-start *:data-[slot=handle]:bg-node-start *:data-[slot=node-icon]:bg-node-start/30 *:data-[slot=node-icon]:text-node-start",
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
            className="flex size-8 items-center justify-center rounded-full"
          >
            <NodeIcon className="size-4" />
          </div>
          <div>
            <span className="block max-w-20 truncate text-sm font-medium text-foreground">
              {label ?? data.label}
            </span>
            {subLabel && (
              <span className="block text-xs text-muted-foreground capitalize">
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
