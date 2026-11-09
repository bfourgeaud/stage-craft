import { cn } from "@/lib/utils"
import { type ComponentProps } from "react"

/**
 * Centres the largest box of the given ratio that fits the available space,
 * limited by both width and height.
 *
 * The element fills its flex parent and takes its size from it, so it needs a
 * parent with a definite height: in an auto-height parent it collapses to 0.
 */
export function FitAspect({
  ratio,
  className,
  style,
  children,
  ...props
}: ComponentProps<"div"> & { ratio: number }) {
  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 items-center justify-center",
        className,
      )}
      style={{ containerType: "size", ...style }}
      {...props}
    >
      <div
        style={{
          width: `min(100cqw, ${100 * ratio}cqh)`,
          aspectRatio: ratio,
        }}
      >
        {children}
      </div>
    </div>
  )
}
