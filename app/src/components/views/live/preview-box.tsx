import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { Maximize2 } from "lucide-react"
import type { ReactNode } from "react"

/**
 * A 16:9 picture as large as its box allows, never cropped: its width is
 * the smaller of the box width and the box height × 16/9.
 */
export function Fitted16x9({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "[container-type:size] flex items-center justify-center",
        className,
      )}
    >
      <div className="relative aspect-video w-[min(100cqw,calc(100cqh*16/9))] overflow-hidden rounded-md">
        {children}
      </div>
    </div>
  )
}

/** A small preview, with a button to see it large. */
export function PreviewBox({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <div className="group relative">
      {/* Smaller on short screens, where Now playing has less room. */}
      <Fitted16x9 className="h-32 [@media(min-height:850px)]:h-40">
        {children}
      </Fitted16x9>
      <Dialog>
        <DialogTrigger asChild>
          <Button
            size="icon"
            variant="secondary"
            className="absolute top-1.5 right-1.5 size-7 opacity-70 group-hover:opacity-100"
            title={`See the ${title.toLowerCase()} large`}
          >
            <Maximize2 />
          </Button>
        </DialogTrigger>
        <DialogContent className="sm:max-w-[min(90vw,1200px)]">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <Fitted16x9 className="h-[70vh]">{children}</Fitted16x9>
        </DialogContent>
      </Dialog>
    </div>
  )
}
