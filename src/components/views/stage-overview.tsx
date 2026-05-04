import { useDMXStore } from "@/lib/stores/dmx-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { DMXFixture, FixtureChannel, FixtureLayout } from "@/lib/types"
import { cn } from "@/lib/utils"
import { cva } from "class-variance-authority"
import { Lightbulb, Move } from "lucide-react"
import React, { ComponentProps, useRef, useState } from "react"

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
  const { project } = useProjectStore()
  const stageRef = useRef<HTMLDivElement>(null)

  return (
    <div
      ref={stageRef}
      className={cn(
        "relative w-full aspect-video bg-linear-to-b from-muted/30 to-muted/10 rounded-lg border-2 overflow-hidden",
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
  const [pos, setPos] = useState<{ x: number; y: number }>(
    fixture.stagePosition || { x: 50, y: 50 },
  )

  const handleMouseDown = (e: React.MouseEvent) => {
    if (readOnly) return
    e.stopPropagation()
    setIsDragging(true)

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!stageRef.current) return

      const rect = stageRef.current.getBoundingClientRect()

      // Calcul relatif en %
      const x = ((moveEvent.clientX - rect.left) / rect.width) * 100
      const y = ((moveEvent.clientY - rect.top) / rect.height) * 100

      const clampedX = Math.max(0, Math.min(100, x))
      const clampedY = Math.max(0, Math.min(100, y))

      setPos({ x: clampedX, y: clampedY })
    }

    const handleMouseUp = () => {
      setIsDragging(false)
      window.removeEventListener("mousemove", handleMouseMove)
      window.removeEventListener("mouseup", handleMouseUp)

      // Optionnel : Sauvegarder la position dans ton store ici
      updateFixture(fixture.id, { stagePosition: pos })
    }

    window.addEventListener("mousemove", handleMouseMove)
    window.addEventListener("mouseup", handleMouseUp)
  }

  return (
    <div
      className={cn(
        "absolute flex flex-col items-center transform -translate-x-1/2 -translate-y-1/2",
        !isDragging
          ? "transition-all duration-200"
          : "cursor-grabbing scale-110",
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
          "flex items-center justify-center *:absolute *:inset-x-1/2 *:-translate-y-full *:h-fit *:w-fit",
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
          gap: `calc(var(--spacing) * ${layout.spacing})`,
          "--radius": "30px",
        } as React.CSSProperties
      }
    >
      {React.Children.map(children, (child, i) => {
        if (!React.isValidElement(child)) return child

        return React.cloneElement(child, {
          style: {
            // La formule magique :
            transform:
              layout.type === "circle"
                ? `translate(-50%, -50%) rotate(${i * angleStep}deg) translateY(calc(-1 * var(--radius))) rotate(-${i * angleStep}deg)`
                : undefined,
          },
        } as any)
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
        {/* Optionnel : petit reflet interne pour le réalisme */}
        {isActive && (
          <div className="absolute inset-1 bg-white/20 rounded-full blur-[1px]" />
        )}
      </div>
    </div>
  )
}

type RenderPoint = {
  id: string
  sourceId: string
  label: string
}
const generateRenderPoints = (fixture: DMXFixture): RenderPoint[] => {
  const points: RenderPoint[] = []

  // Si pas de groupes (ex: Par White), on crée 1 source par défaut
  if (!fixture.channels.some((c) => c.type === "group")) {
    points.push({
      id: `${fixture.id}-default`,
      sourceId: fixture.id, // Réfère à la fixture entière
      label: fixture.name,
    })
    return points
  }

  // Si groupes (ex: Barre LED)
  fixture.channels.forEach((item) => {
    if (item.type === "group") {
      // On crée X instances pour ce groupe
      for (let i = 0; i < item.instances; i++) {
        points.push({
          id: `${item.id}-${i}`,
          sourceId: item.id, // Réfère au groupe DMX (pour la couleur)
          label: `${item.label} (${i + 1})`,
        })
      }
    }
  })

  return points
}

const getSourceValues = (
  fixture: DMXFixture,
  sourceId: string,
  universe: Uint8Array,
) => {
  // On cherche soit le groupe, soit la fixture elle-même
  const source = fixture.channels.find(
    (c) => (c.type === "group" && c.id === sourceId) || fixture.id === sourceId,
  )

  // Si c'est un groupe, on regarde ses sous-canaux
  const subChannels: FixtureChannel[] =
    source?.type === "group"
      ? source.channels
      : fixture.channels.filter((c) => c.type !== "group")

  const values = mapChannelValues(subChannels, fixture.startChannel, universe)

  // Extraction (exemple simplifié, à adapter selon tes données DMX réelles)
  const r = values.red?.value ?? 0
  const g = values.green?.value ?? 0
  const b = values.blue?.value ?? 0

  // Si on a du RGB, on convertit en Hex, sinon blanc
  //const hasRGB = [r, g, b].every((c) => c !== undefined)

  const intensity = values.intensity?.value ?? Math.max(r, g, b)
  const strobe = values.strobe?.value ?? 0

  return {
    intensity,
    color: `rgb(${r}, ${g}, ${b})`,
    strobe,
  }
}

const mapChannelValues = (
  channels: FixtureChannel[],
  startChannel: number,
  universe: Uint8Array,
) =>
  channels.reduce(
    (acc, curr) => {
      const addr = startChannel + curr.offset
      return {
        ...acc,
        [curr.type]: {
          addr,
          value: universe[addr - 1],
        },
      }
    },
    {} as Partial<
      Record<FixtureChannel["type"], { addr: number; value: number }>
    >,
  )
