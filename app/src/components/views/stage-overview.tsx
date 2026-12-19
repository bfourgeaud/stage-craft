import {
  StageLights,
  type RunningPrograms,
} from "@/components/blocks/stage-lights"
import { isMovingHead } from "@/lib/fixture-state"
import { contentFrame, FULL_STAGE, type StageFrame } from "@/lib/stage-frame"
import {
  aimOf,
  facing,
  fixtureIconSize,
  hasSeparateLamps,
  lampLayout,
  lampRays,
  positionOf,
  turnedTo,
  type Point,
} from "@/lib/stage-light"
import { useProjectStore } from "@/lib/stores/project-store"
import type { DMXFixture } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Crosshair, Lightbulb, Move, RotateCw } from "lucide-react"
import React, { useEffect, useMemo, useRef, useState } from "react"

interface StageOverviewProps {
  readOnly?: boolean
  onFixtureSelect?: (fixture: DMXFixture | null) => void
  selectedFixtureId?: string | null
  className?: string
}

/** What is being dragged. The store only changes at the end of the drag. */
interface Drag {
  fixtureId: string
  changes: Partial<DMXFixture>
}

/** What a drag changes, from where the mouse is on the stage, in %. */
type DragChange = (point: Point) => Partial<DMXFixture>

/** The stage seen from above, lit by the values on the DMX line. */
export function StageOverview({
  className,
  readOnly = false,
  onFixtureSelect,
  selectedFixtureId,
}: StageOverviewProps) {
  const savedFixtures = useProjectStore((s) => s.project?.fixtures)
  const updateFixture = useProjectStore((s) => s.updateFixture)
  const stageRef = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [programs, setPrograms] = useState<RunningPrograms>({})
  const width = useWidth(stageRef)

  // Position during a drag only: the store stays the source of truth, so undo
  // and redo move the fixture too.
  const fixtures = useMemo(
    () =>
      (savedFixtures ?? []).map((fixture) =>
        fixture.id === drag?.fixtureId
          ? { ...fixture, ...drag.changes }
          : fixture,
      ),
    [savedFixtures, drag],
  )

  // Read only, the view closes in on the fixtures. Editing shows the whole
  // stage, where a fixture can be moved anywhere.
  const frame = useMemo(
    () =>
      readOnly && savedFixtures ? contentFrame(savedFixtures) : FULL_STAGE,
    [readOnly, savedFixtures],
  )
  const zoom = 100 / frame.size
  const selected = readOnly
    ? undefined
    : fixtures.find(({ id }) => id === selectedFixtureId)

  const startDrag = (
    e: React.MouseEvent,
    fixtureId: string,
    change: DragChange,
  ) => {
    if (readOnly) return
    e.stopPropagation()
    e.preventDefault()
    let changes: Partial<DMXFixture> | null = null

    const handleMouseMove = (move: MouseEvent) => {
      const rect = stageRef.current?.getBoundingClientRect()
      if (!rect) return
      const percent = (value: number) => Math.max(0, Math.min(100, value))
      changes = change({
        x: percent(((move.clientX - rect.left) / rect.width) * 100),
        y: percent(((move.clientY - rect.top) / rect.height) * 100),
      })
      setDrag({ fixtureId, changes })
    }
    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove)
      window.removeEventListener("mouseup", handleMouseUp)
      // A plain click never moved: no write, so no undo step or dirty flag.
      if (changes) updateFixture(fixtureId, changes)
      setDrag(null)
    }
    window.addEventListener("mousemove", handleMouseMove)
    window.addEventListener("mouseup", handleMouseUp)
  }

  return (
    // Dark in both themes: on white, light could not be seen.
    <div
      ref={stageRef}
      className={cn(
        "relative isolate aspect-video w-full overflow-hidden rounded-lg border-2 bg-[#0c0d12] text-white",
        !readOnly && "border-dashed",
        className,
      )}
      style={
        {
          "--fixture-size": `${fixtureIconSize(width, zoom)}px`,
        } as React.CSSProperties
      }
    >
      <StageLayer frame={frame} className="bg-stage-grid">
        {fixtures.map((fixture) => (
          <FixtureBody
            key={fixture.id}
            fixture={fixture}
            isSelected={selectedFixtureId === fixture.id}
            readOnly={readOnly}
            onMouseDown={(e) =>
              startDrag(e, fixture.id, (stagePosition) => ({ stagePosition }))
            }
            onClick={() => onFixtureSelect?.(fixture)}
          />
        ))}
      </StageLayer>

      <StageLights
        fixtures={fixtures}
        frame={frame}
        onProgramsChange={setPrograms}
      />

      {/* Over the light, so that the names stay readable. */}
      <StageLayer frame={frame} className="pointer-events-none">
        {fixtures.map((fixture) => (
          <FixtureLabel
            key={fixture.id}
            fixture={fixture}
            isSelected={selectedFixtureId === fixture.id}
            program={programs[fixture.id]}
          />
        ))}
        {selected &&
          (hasSeparateLamps(selected) ? (
            width > 0 && (
              <LampHandles
                fixture={selected}
                iconSize={(fixtureIconSize(width, zoom) / (width * zoom)) * 100}
                onDrag={(e, change) => startDrag(e, selected.id, change)}
              />
            )
          ) : (
            <AimHandle
              fixture={selected}
              onMouseDown={(e) => startDrag(e, selected.id, (aim) => ({ aim }))}
            />
          ))}
      </StageLayer>

      {fixtures.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="text-center">
            <Lightbulb className="mx-auto mb-2 h-12 w-12 text-white/20" />
            <p className="text-sm text-white/60">No fixtures to display</p>
            {!readOnly && (
              <p className="mt-1 text-xs text-white/60">
                Add fixtures to see them on stage
              </p>
            )}
          </div>
        </div>
      )}

      {!readOnly && fixtures.length > 0 && (
        <div className="pointer-events-none absolute bottom-7 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/60 px-3 py-1.5 text-xs whitespace-nowrap text-white/60">
          <Move className="h-3 w-3" />
          {!selected
            ? "Drag fixtures to place them, select one to aim it"
            : hasSeparateLamps(selected)
              ? "Drag a number to aim that lamp, the arrow to turn the bar"
              : "Drag the target to aim the light"}
        </div>
      )}
      <span className="pointer-events-none absolute bottom-1 left-1/2 -translate-x-1/2 text-[10px] tracking-widest text-white/40 uppercase">
        Audience
      </span>
    </div>
  )
}

function useWidth(ref: React.RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0)
  useEffect(() => {
    if (!ref.current) return
    const observer = new ResizeObserver(([entry]) =>
      setWidth(entry.contentRect.width),
    )
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [ref])
  return width
}

/** The whole stage, scaled and moved so that the frame fills the view. */
function StageLayer({
  frame,
  className,
  children,
}: {
  frame: StageFrame
  className?: string
  children: React.ReactNode
}) {
  const zoom = 100 / frame.size
  return (
    <div
      className={cn("absolute", className)}
      style={{
        left: `${-frame.x * zoom}%`,
        top: `${-frame.y * zoom}%`,
        width: `${100 * zoom}%`,
        height: `${100 * zoom}%`,
      }}
    >
      {children}
    </div>
  )
}

const inIcons = (size: number) => `calc(var(--fixture-size) * ${size})`

function FixtureBody({
  fixture,
  isSelected,
  readOnly,
  onClick,
  onMouseDown,
}: {
  fixture: DMXFixture
  isSelected: boolean
  readOnly: boolean
  onClick: () => void
  onMouseDown: (e: React.MouseEvent) => void
}) {
  const position = positionOf(fixture)
  const { lamps, size, halfWidth, halfHeight } = lampLayout(fixture)
  const isHead = isMovingHead(fixture)

  return (
    <div
      className={cn(
        "absolute -translate-x-1/2 -translate-y-1/2 rounded-lg",
        readOnly ? "pointer-events-none" : "cursor-grab active:cursor-grabbing",
        isSelected && "z-10 outline-2 outline-offset-4 outline-primary",
      )}
      style={{
        left: `${position.x}%`,
        top: `${position.y}%`,
        width: inIcons(2 * halfWidth),
        height: inIcons(2 * halfHeight),
      }}
      onMouseDown={onMouseDown}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
    >
      {lamps.map((lamp) => (
        <div
          key={lamp.id}
          className={cn(
            "absolute -translate-x-1/2 -translate-y-1/2 border-2 border-white/30 bg-[#1b1d24]",
            isHead ? "rounded-[35%]" : "rounded-full",
          )}
          style={{
            left: inIcons(halfWidth + lamp.x),
            top: inIcons(halfHeight + lamp.y),
            width: inIcons(size),
            height: inIcons(size),
          }}
        />
      ))}
    </div>
  )
}

function FixtureLabel({
  fixture,
  isSelected,
  program,
}: {
  fixture: DMXFixture
  isSelected: boolean
  program?: string
}) {
  const position = positionOf(fixture)
  const { halfHeight } = lampLayout(fixture)
  return (
    <div
      className={cn(
        "absolute -translate-x-1/2 rounded px-1.5 py-0.5 text-center text-[10px] font-medium whitespace-nowrap",
        isSelected ? "bg-primary text-primary-foreground" : "bg-black/60",
      )}
      style={{
        left: `${position.x}%`,
        top: `calc(${position.y}% + ${inIcons(halfHeight)} + 6px)`,
      }}
    >
      {fixture.name}
      {program && (
        // What the fixture shows on its own cannot be drawn: say so.
        <span className="block text-[9px] font-normal opacity-70">
          Plays {program}
        </span>
      )}
    </div>
  )
}

/** The point the light goes to, linked to its fixture. */
function AimHandle({
  fixture,
  onMouseDown,
}: {
  fixture: DMXFixture
  onMouseDown: (e: React.MouseEvent) => void
}) {
  const position = positionOf(fixture)
  const aim = aimOf(fixture)
  const label = isMovingHead(fixture)
    ? `Drag to choose the direction ${fixture.name} faces`
    : `Drag to aim ${fixture.name}`
  return (
    <>
      <svg className="absolute inset-0 size-full">
        <AimLine from={position} to={aim} />
      </svg>
      <Handle at={aim} label={label} onMouseDown={onMouseDown}>
        <Crosshair className="size-4" />
      </Handle>
    </>
  )
}

/** One target for each lamp of a bar, and a handle to turn the bar. */
function LampHandles({
  fixture,
  iconSize,
  onDrag,
}: {
  fixture: DMXFixture
  /** In % of the width of the stage. */
  iconSize: number
  onDrag: (e: React.MouseEvent, change: DragChange) => void
}) {
  const layout = lampLayout(fixture)
  const position = positionOf(fixture)

  const targets = lampRays(fixture, layout, iconSize).map((ray) => {
    const { from, to } = ray
    const distance = Math.hypot(to.x - from.x, ((to.y - from.y) * 9) / 16)
    if (distance >= iconSize) return ray
    // Straight down, the target would hide the lamp and the fixture could not
    // be moved: it is shown next to it.
    const { x, y } = facing(ray)
    return {
      from,
      to: { x: from.x + x * iconSize, y: from.y + (y * iconSize * 16) / 9 },
    }
  })

  const aimLamp = (index: number) => (point: Point) => ({
    lampAims: layout.lamps.map((_, i) =>
      i === index ? point : (fixture.lampAims?.[i] ?? null),
    ),
  })

  // Past the end of the bar that is nearest to the middle of the stage.
  const angle = (layout.rotation * Math.PI) / 180
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
  const length =
    Math.max(...layout.lamps.map(({ x, y }) => Math.abs(x * cos + y * sin))) +
    layout.size / 2 +
    0.8
  const ends = [1, -1].map((side) => ({
    side,
    x: position.x + side * cos * length * iconSize,
    y: position.y + (side * sin * length * iconSize * 16) / 9,
  }))
  const toCenter = ({ x, y }: Point) => Math.hypot(x - 50, y - 50)
  const end = toCenter(ends[1]) < toCenter(ends[0]) ? ends[1] : ends[0]

  return (
    <>
      <svg className="absolute inset-0 size-full">
        {targets.map(({ from, to }, i) => (
          <AimLine key={i} from={from} to={to} />
        ))}
      </svg>
      <Handle
        at={end}
        label={`Drag to turn ${fixture.name}`}
        onMouseDown={(e) =>
          onDrag(e, (point) => ({
            rotation: turnedTo(position, point, end.side < 0),
          }))
        }
      >
        <RotateCw className="size-3.5" />
      </Handle>
      {targets.map(({ to }, i) => (
        <Handle
          key={i}
          at={to}
          label={`Drag to aim lamp ${i + 1} of ${fixture.name}`}
          onMouseDown={(e) => onDrag(e, aimLamp(i))}
        >
          <span className="text-xs font-semibold">{i + 1}</span>
        </Handle>
      ))}
    </>
  )
}

function AimLine({ from, to }: { from: Point; to: Point }) {
  return (
    <line
      x1={`${from.x}%`}
      y1={`${from.y}%`}
      x2={`${to.x}%`}
      y2={`${to.y}%`}
      stroke="white"
      strokeOpacity={0.5}
      strokeDasharray="4 4"
    />
  )
}

function Handle({
  at,
  label,
  onMouseDown,
  children,
}: {
  at: Point
  label: string
  onMouseDown: (e: React.MouseEvent) => void
  children: React.ReactNode
}) {
  return (
    <div
      role="button"
      aria-label={label}
      title={label}
      className="pointer-events-auto absolute flex size-7 -translate-x-1/2 -translate-y-1/2 cursor-grab items-center justify-center rounded-full border border-white/70 bg-black/60 select-none active:cursor-grabbing"
      style={{ left: `${at.x}%`, top: `${at.y}%` }}
      onMouseDown={onMouseDown}
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  )
}
