import { useDMXStore } from "@/lib/stores/dmx-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { DMXFixture } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Lightbulb, Move } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"

interface StageOverviewProps {
  readOnly?: boolean
  onFixtureSelect?: (fixture: DMXFixture | null) => void
  selectedFixtureId?: string | null
  className?: string
}

export function StageOverview({
  className,
  readOnly = false,
  onFixtureSelect,
  selectedFixtureId,
}: StageOverviewProps) {
  const { project, updateFixture } = useProjectStore()
  const { universe } = useDMXStore()
  const stageRef = useRef<HTMLDivElement>(null)

  const [draggingFixture, setDraggingFixture] = useState<string | null>(null)
  const [localPos, setLocalPos] = useState<{ x: number; y: number } | null>(
    null,
  )

  const handleMouseDown = (e: React.MouseEvent, fixture: DMXFixture) => {
    if (readOnly) return
    e.preventDefault()
    e.stopPropagation()
    setDraggingFixture(fixture.id)
    setLocalPos(fixture.stagePosition || { x: 50, y: 50 })
  }

  const handleMouseMove = useCallback(
    (e: MouseEvent) => {
      if (!draggingFixture || !stageRef.current) return

      const rect = stageRef.current.getBoundingClientRect()
      const x = ((e.clientX - rect.left) / rect.width) * 100
      const y = ((e.clientY - rect.top) / rect.height) * 100

      // Clamp values between 0 and 100
      const clampedX = Math.max(0, Math.min(100, x))
      const clampedY = Math.max(0, Math.min(100, y))

      // Mise à jour de l'état local uniquement (fluide, pas de store)
      setLocalPos({ x: clampedX, y: clampedY })
    },
    [draggingFixture, updateFixture],
  )

  const handleMouseUp = useCallback(() => {
    if (draggingFixture && localPos) {
      // Sauvegarde finale dans le store au moment où on lâche
      updateFixture(draggingFixture, {
        stagePosition: localPos,
      })
    }
    setDraggingFixture(null)
    setLocalPos(null)
  }, [draggingFixture, localPos, updateFixture])

  useEffect(() => {
    if (draggingFixture) {
      window.addEventListener("mousemove", handleMouseMove)
      window.addEventListener("mouseup", handleMouseUp)
      return () => {
        window.removeEventListener("mousemove", handleMouseMove)
        window.removeEventListener("mouseup", handleMouseUp)
      }
    }
  }, [draggingFixture, handleMouseMove, handleMouseUp])

  const handleFixtureClick = (fixture: DMXFixture) => {
    if (readOnly) return
    onFixtureSelect?.(fixture)
  }

  const getFixtureColor = (fixture: DMXFixture): string => {
    // Get RGB values from fixture channels
    const redCh = fixture.channels.find((ch) => ch.type === "red")
    const greenCh = fixture.channels.find((ch) => ch.type === "green")
    const blueCh = fixture.channels.find((ch) => ch.type === "blue")
    const intensityCh = fixture.channels.find((ch) => ch.type === "intensity")

    const r = redCh ? universe[fixture.startChannel + redCh.offset - 1] || 0 : 0
    const g = greenCh
      ? universe[fixture.startChannel + greenCh.offset - 1] || 0
      : 0
    const b = blueCh
      ? universe[fixture.startChannel + blueCh.offset - 1] || 0
      : 0
    const intensity = intensityCh
      ? universe[fixture.startChannel + intensityCh.offset - 1] || 0
      : 255

    // If no RGB channels, use intensity as white
    if (!redCh && !greenCh && !blueCh) {
      const i = intensity
      return `rgb(${i}, ${i}, ${i})`
    }

    // Apply intensity to RGB
    const scale = intensity / 255
    return `rgb(${Math.round(r * scale)}, ${Math.round(g * scale)}, ${Math.round(b * scale)})`
  }

  const getFixtureIntensity = (fixture: DMXFixture): number => {
    const intensityCh = fixture.channels.find((ch) => ch.type === "intensity")
    if (intensityCh) {
      return universe[fixture.startChannel + intensityCh.offset - 1] || 0
    }
    // If no intensity channel, calculate from RGB
    const redCh = fixture.channels.find((ch) => ch.type === "red")
    const greenCh = fixture.channels.find((ch) => ch.type === "green")
    const blueCh = fixture.channels.find((ch) => ch.type === "blue")

    const r = redCh ? universe[fixture.startChannel + redCh.offset - 1] || 0 : 0
    const g = greenCh
      ? universe[fixture.startChannel + greenCh.offset - 1] || 0
      : 0
    const b = blueCh
      ? universe[fixture.startChannel + blueCh.offset - 1] || 0
      : 0

    return Math.max(r, g, b)
  }

  const getFixtureStrobe = (fixture: DMXFixture): number | null => {
    const strobeCh = fixture.channels.find((ch) => ch.type === "strobe")
    const strobeValue = strobeCh
      ? universe[fixture.startChannel + strobeCh.offset - 1] || 0
      : 0

    if (strobeValue === 0) return null // No strobe

    const duration = 1 - (strobeValue / 255) * 0.95 // Map 0-255 to 1s-50ms
    return duration
  }

  return (
    <div
      ref={stageRef}
      className={cn(
        "relative w-full aspect-video bg-linear-to-b from-muted/30 to-muted/10 rounded-lg border-2 overflow-hidden",
        draggingFixture ? "cursor-grabbing" : "cursor-default",
        !readOnly && "border-dashed",
        className,
      )}
      style={{
        backgroundImage: `
            linear-gradient(to right, var(--border) 1px, transparent 1px),
            linear-gradient(to bottom, var(--border) 1px, transparent 1px)
          `,
        backgroundSize: "10% 10%",
      }}
    >
      {/* Stage labels */}
      <div className="absolute top-2 left-1/2 -translate-x-1/2 text-[10px] uppercase tracking-widest text-muted-foreground">
        Downstage (Audience)
      </div>
      <div className="absolute bottom-2 left-1/2 -translate-x-1/2 text-[10px] uppercase tracking-widest text-muted-foreground">
        Upstage
      </div>
      <div className="absolute left-2 top-1/2 -translate-y-1/2 -rotate-90 text-[10px] uppercase tracking-widest text-muted-foreground">
        Stage Right
      </div>
      <div className="absolute right-2 top-1/2 -translate-y-1/2 rotate-90 text-[10px] uppercase tracking-widest text-muted-foreground">
        Stage Left
      </div>

      {/* Fixtures */}
      {project?.fixtures.map((fixture) => {
        const color = getFixtureColor(fixture)
        const intensity = getFixtureIntensity(fixture)
        const isActive = intensity > 0
        const isSelected = selectedFixtureId === fixture.id

        const isDraggingThis = draggingFixture === fixture.id
        const pos =
          isDraggingThis && localPos
            ? localPos
            : fixture.stagePosition || { x: 50, y: 50 }

        const strobeDuration = getFixtureStrobe(fixture)

        return (
          <div
            key={fixture.id}
            className={cn(
              "absolute flex flex-col items-center transform -translate-x-1/2 -translate-y-1/2",
              !isDraggingThis
                ? "transition-all duration-200"
                : "cursor-grabbing scale-110",
              !readOnly && "cursor-grab hover:scale-110",
              isSelected && "z-10",
            )}
            style={{
              left: `${pos.x}%`,
              top: `${pos.y}%`,
            }}
            onMouseDown={(e) => handleMouseDown(e, fixture)}
            onClick={() => handleFixtureClick(fixture)}
          >
            {/* Light beam effect */}
            {isActive && (
              <div
                className="absolute w-16 h-24 -top-2 rounded-full blur-xl opacity-50 pointer-events-none"
                style={{
                  background: `radial-gradient(ellipse at center, ${color} 0%, transparent 70%)`,
                  transform: "translateY(-30%)",
                  ...(strobeDuration && {
                    animation: `strobe-flash ${strobeDuration.toFixed(2)}s infinite step-end`,
                  }),
                }}
              />
            )}

            {/* Fixture icon */}
            <div
              className={cn(
                "relative w-8 h-8 rounded-full flex items-center justify-center border-2 transition-all",
                isActive
                  ? "border-white/50 shadow-lg"
                  : "border-muted-foreground/30 bg-muted",
                /* isSelected &&
                    "ring-2 ring-primary ring-offset-2 ring-offset-background", */
              )}
              style={{
                backgroundColor: isActive ? color : undefined,
                boxShadow: isActive ? `0 0 20px ${color}` : undefined,
              }}
            >
              <Lightbulb
                className={cn(
                  "h-4 w-4",
                  isActive ? "text-white/80" : "text-muted-foreground",
                )}
              />
            </div>

            {/* Fixture label */}
            <span
              className={cn(
                "mt-1 text-[10px] font-medium whitespace-nowrap px-1.5 py-0.5 rounded",
                isSelected
                  ? "bg-primary text-primary-foreground"
                  : "bg-background/80 text-foreground",
              )}
            >
              {fixture.name}
            </span>
          </div>
        )
      })}

      {/* Empty state */}
      {project?.fixtures.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="text-center">
            <Lightbulb className="h-12 w-12 mx-auto text-muted-foreground/30 mb-2" />
            <p className="text-sm text-muted-foreground">
              No fixtures to display
            </p>
            {!readOnly && (
              <p className="text-xs text-muted-foreground mt-1">
                Add fixtures to see them on stage
              </p>
            )}
          </div>
        </div>
      )}

      {/* Drag instruction */}
      {!readOnly && project?.fixtures && project.fixtures.length > 0 && (
        <div className="absolute bottom-8 left-1/2 -translate-x-1/2 flex items-center gap-2 text-xs text-muted-foreground bg-background/80 px-3 py-1.5 rounded-full">
          <Move className="h-3 w-3" />
          Drag fixtures to position them
        </div>
      )}
    </div>
  )
}
