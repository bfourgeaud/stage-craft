import { ScrollArea } from "@/components/ui/scroll-area"
import { useEffect, useRef, type ReactNode } from "react"

/**
 * A scroll area that fills its parent (which must be `relative` with a
 * height), whatever the height of its content.
 *
 * The positioning is on a wrapper: Radix sets `position: relative` inline on
 * the ScrollArea root, which would cancel an `absolute` class on it, and the
 * area would then grow with its content instead of scrolling.
 */
export function FillScrollArea({
  children,
  centerOn,
  keepAtTop,
}: {
  children: ReactNode
  /**
   * CSS selector of an element to bring to the middle of the area whenever
   * it changes, e.g. the scene playing, so the scenes before and after show.
   */
  centerOn?: string | null
  /**
   * Brings the element to the top instead, this far from it (in pixels), so
   * that what follows shows even in a low area.
   */
  keepAtTop?: number
}) {
  const wrapper = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!centerOn) return
    const viewport = wrapper.current?.querySelector<HTMLElement>(
      "[data-slot=scroll-area-viewport]",
    )
    const target = viewport?.querySelector<HTMLElement>(centerOn)
    if (!viewport || !target) return
    // Scrolls this area only, never the page around it.
    const top =
      target.getBoundingClientRect().top -
      viewport.getBoundingClientRect().top +
      viewport.scrollTop
    viewport.scrollTo({
      top:
        top - (keepAtTop ?? (viewport.clientHeight - target.offsetHeight) / 2),
      behavior: "smooth",
    })
  }, [centerOn, keepAtTop])

  return (
    <div ref={wrapper} className="absolute inset-0">
      <ScrollArea className="h-full">{children}</ScrollArea>
    </div>
  )
}
