import { generateRenderPoints, getSourceValues } from "@/lib/dmx-utils"
import { useDMXStore } from "@/lib/stores/dmx-store"
import { contentFrame, FULL_STAGE } from "@/lib/stage-frame"
import { useProjectStore } from "@/lib/stores/project-store"
import type { DMXFixture, FixtureLayout, RenderPoint } from "@/lib/types"
import { cn } from "@/lib/utils"
import { cva } from "class-variance-authority"
import { Lightbulb, Move } from "lucide-react"
import React, { ComponentProps, useMemo, useRef, useState } from "react"

interface StageOverviewProps {
  readOnly?: boolean
  onFixtureSelect?: (fixture: DMXFixture | null) => void
  selectedFixtureId?: string | null
  className?: string
}

/** The fixtures grow with the zoom, up to this factor. */
const MAX_FIXTURE_GROWTH = 1.6

export function StageOverview({
  className,
  readOnly = false,
  onFixtureSelect,
  selectedFixtureId,
}: StageOverviewProps) {
  const { project } = useProjectStore()
  const stageRef = useRef<HTMLDivElement>(null)

  // Read only, the view closes in on the fixtures. Editing shows the whole
  // stage, where a fixture can be moved anywhere.
  const fixtures = project?.fixtures
  const frame = useMemo(
    () => (readOnly && fixtures ? contentFrame(fixtures) : FULL_STAGE),
    [readOnly, fixtures],
  )
  const zoom = 100 / frame.size
  const fixtureScale = Math.min(zoom, MAX_FIXTURE_GROWTH)

  return (
    <div
      ref={stageRef}
      className={cn(
        "@container relative aspect-video w-full overflow-hidden rounded-lg border-2 bg-linear-to-b from-muted/30 to-muted/10",
        !readOnly && "border-dashed",
        className,
      )}
      style={
        {
          "--fixture-size": `clamp(18px, ${(3.2 * fixtureScale).toFixed(2)}cqi, ${Math.round(32 * fixtureScale)}px)`,
        } as React.CSSProperties
      }
    >
      {/* The whole stage, scaled and moved so that the frame fills the view. */}
      <div
        className="absolute"
        style={{
          left: `${-frame.x * zoom}%`,
          top: `${-frame.y * zoom}%`,
          width: `${100 * zoom}%`,
          height: `${100 * zoom}%`,
          backgroundImage: `
            linear-gradient(to right, var(--border) 1px, transparent 1px),
            linear-gradient(to bottom, var(--border) 1px, transparent 1px)
          `,
          backgroundSize: "10% 10%",
        }}
      >
        {project?.fixtures.map((fixture) => (
          <FixtureItem
            key={fixture.id}
            fixture={fixture}
            isSelected={selectedFixtureId === fixture.id}
            readOnly={readOnly}
            onClick={() => onFixtureSelect?.(fixture)}
            stageRef={stageRef}
          />
        ))}
      </div>

      {/* Empty state */}
      {project?.fixtures.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="text-center">
            <Lightbulb className="mx-auto mb-2 h-12 w-12 text-muted-foreground/30" />
            <p className="text-sm text-muted-foreground">
              No fixtures to display
            </p>
            {!readOnly && (
              <p className="mt-1 text-xs text-muted-foreground">
                Add fixtures to see them on stage
              </p>
            )}
          </div>
        </div>
      )}

      {/* Drag instruction */}
      {!readOnly && project?.fixtures && project.fixtures.length > 0 && (
        <div className="absolute bottom-8 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-background/80 px-3 py-1.5 text-xs whitespace-nowrap text-muted-foreground">
          <Move className="h-3 w-3" />
          Drag fixtures to position them
        </div>
      )}
    </div>
  )
}

function FixtureItem({
  fixture,
  isSelected,
  readOnly,
  onClick,
  stageRef,
}: {
  fixture: DMXFixture
  isSelected: boolean
  readOnly?: boolean
  onClick?: () => void
  stageRef: React.RefObject<HTMLDivElement | null>
}) {
  const { updateFixture } = useProjectStore()
  const [isDragging, setIsDragging] = useState(false)
  // Position during a drag only: the store stays the source of truth, so undo
  // and redo move the fixture too.
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null)
  const pos = dragPos ?? fixture.stagePosition ?? { x: 50, y: 50 }

  const handleMouseDown = (e: React.MouseEvent) => {
    if (readOnly) return
    e.stopPropagation()
    setIsDragging(true)

    let lastPos: { x: number; y: number } | null = null

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!stageRef.current) return

      const rect = stageRef.current.getBoundingClientRect()

      // Calcul relatif en %
      const x = ((moveEvent.clientX - rect.left) / rect.width) * 100
      const y = ((moveEvent.clientY - rect.top) / rect.height) * 100

      const clampedX = Math.max(0, Math.min(100, x))
      const clampedY = Math.max(0, Math.min(100, y))

      lastPos = { x: clampedX, y: clampedY }
      setDragPos(lastPos)
    }

    const handleMouseUp = () => {
      setIsDragging(false)
      window.removeEventListener("mousemove", handleMouseMove)
      window.removeEventListener("mouseup", handleMouseUp)

      // A plain click never moved: no write, so no undo step or dirty flag
      if (lastPos) updateFixture(fixture.id, { stagePosition: lastPos })
      setDragPos(null)
    }

    window.addEventListener("mousemove", handleMouseMove)
    window.addEventListener("mouseup", handleMouseUp)
  }

  return (
    <div
      className={cn(
        "absolute flex -translate-x-1/2 -translate-y-1/2 transform flex-col items-center",
        !isDragging
          ? "transition-all duration-200"
          : "scale-110 cursor-grabbing",
        !readOnly && "cursor-grab hover:scale-110",
        isSelected && "z-10",
        readOnly && "pointer-events-none",
      )}
      style={{
        left: `${pos.x}%`,
        top: `${pos.y}%`,
      }}
      onMouseDown={handleMouseDown}
      onClick={(e) => {
        e.stopPropagation()
        onClick?.()
      }}
    >
      <FixtureLayout layout={fixture.layout}>
        {generateRenderPoints(fixture).map((p) => (
          <LightInstance key={p.id} instance={p} fixture={fixture} />
        ))}
      </FixtureLayout>

      {/* Fixture label */}
      <span
        className={cn(
          "mt-1 rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap",
          isSelected
            ? "bg-primary text-primary-foreground"
            : "bg-background/80 text-foreground",
        )}
      >
        {fixture.name}
      </span>
    </div>
  )
}

function FixtureLayout({
  className,
  layout,
  children,
  style,
  ...props
}: ComponentProps<"div"> & { layout: FixtureLayout }) {
  const layoutVariants = cva("relative", {
    variants: {
      type: {
        line: "flex items-center justify-center",
        grid: "grid grid-cols-3",
        circle:
          "flex items-center justify-center *:absolute *:inset-x-1/2 *:h-fit *:w-fit *:-translate-y-full",
      },
    },
    defaultVariants: {
      type: "line",
    },
  })

  const totalChildren = React.Children.count(children)
  const angleStep = 360 / totalChildren

  return (
    <div
      className={cn(layoutVariants({ type: layout.type, className }))}
      {...props}
      style={
        {
          ...style,
          // Same as spacing units (4px) and a 30px radius at full fixture size
          gap: `calc(var(--fixture-size) / 8 * ${layout.spacing})`,
          "--radius": "calc(var(--fixture-size) * 0.9375)",
        } as React.CSSProperties
      }
    >
      {React.Children.map(children, (child, i) => {
        if (!React.isValidElement<{ style?: React.CSSProperties }>(child))
          return child

        return React.cloneElement(child, {
          style: {
            // La formule magique :
            transform:
              layout.type === "circle"
                ? `translate(-50%, -50%) rotate(${i * angleStep}deg) translateY(calc(-1 * var(--radius))) rotate(-${i * angleStep}deg)`
                : undefined,
          },
        })
      })}
    </div>
  )
}

function LightInstance({
  instance,
  fixture,
  ...props
}: ComponentProps<"div"> & {
  instance: RenderPoint
  fixture: DMXFixture
}) {
  const { universe } = useDMXStore()

  // 1. Récupérer les valeurs DMX actuelles pour cette source (groupe)
  const values = getSourceValues(fixture, instance.sourceId, universe)

  // 2. Calculer l'intensité finale
  // Intensité = (Dimmer du Groupe) * (Dimmer Global de la Fixture)
  const masterDimmer = 1 //getGlobalChannelValue(fixture, "intensity")
  const localDimmer = values.intensity
  const finalIntensity = (localDimmer / 255) * (masterDimmer / 255)

  // 3. Déterminer la couleur
  // Si c'est un PAR White, on utilise une couleur chaude, sinon le RGB
  const color = values.color

  const masterStrobe = 0 //getGlobalChannelValue(fixture, "strobe")
  const localStrobe = values.strobe
  const strobeDuration = localStrobe * masterStrobe

  const isActive = finalIntensity > 0

  return (
    <div {...props}>
      {/* Light beam effect */}
      {isActive && (
        <div
          className="pointer-events-none absolute top-[calc(var(--fixture-size)/-4)] h-[calc(var(--fixture-size)*3)] w-[calc(var(--fixture-size)*2)] rounded-full opacity-50 blur-xl"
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
          "relative flex size-(--fixture-size) items-center justify-center rounded-full border-2 transition-all",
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
            "size-[calc(var(--fixture-size)/2)]",
            isActive ? "text-white/80" : "text-muted-foreground",
          )}
        />
        {/* Optionnel : petit reflet interne pour le réalisme */}
        {isActive && (
          <div className="absolute inset-1 rounded-full bg-white/20 blur-[1px]" />
        )}
      </div>
    </div>
  )
}
