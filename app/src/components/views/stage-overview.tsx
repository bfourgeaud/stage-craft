import {
  StageLights,
  type RunningPrograms,
} from "@/components/blocks/stage-lights"
import { StagePlan, StageRulers } from "@/components/blocks/stage-plan"
import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import { isMovingHead } from "@/lib/fixture-state"
import { aimHeightAt } from "@/lib/set-pieces"
import { contentFrame, fitFrame, grown, wholeFrame } from "@/lib/stage-frame"
import {
  aimOf,
  facing,
  fixtureIconSize,
  hasSeparateLamps,
  lampLayout,
  lampRays,
  positionOf,
  targetsOf,
  throwOf,
  turnedTo,
  type Point,
} from "@/lib/stage-light"
import { DEFAULT_STAGE, describePlace, metres } from "@/lib/stage-measure"
import type { LightPlane } from "@/lib/stage-render"
import { useProjectStore } from "@/lib/stores/project-store"
import type { DMXFixture, Place, SetPiece } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Crosshair, Lightbulb, Move, RotateCw } from "lucide-react"
import React, { useEffect, useMemo, useRef, useState } from "react"

interface StageOverviewProps {
  readOnly?: boolean
  onFixtureSelect?: (fixture: DMXFixture) => void
  selectedFixtureId?: string | null
  onPieceSelect?: (piece: SetPiece) => void
  selectedPieceId?: string | null
  className?: string
}

/** What is being dragged. The store only changes at the end of the drag. */
type Drag = {
  /** What to say about it while it moves. */
  measure: string
} & (
  | { kind: "fixture"; id: string; changes: Partial<DMXFixture> }
  | { kind: "piece"; id: string; changes: Partial<SetPiece> }
)

/** What a drag does, from where the mouse is, and where it was at first. */
type DragChange = (point: Point, start: Point) => Drag

const NO_FIXTURES: DMXFixture[] = []
const NO_PIECES: SetPiece[] = []

const PLANES: { value: LightPlane; label: string; help: string }[] = [
  { value: "floor", label: "Floor", help: "Show the light on the floor" },
  {
    value: "faces",
    label: "Faces",
    help: "Show the light on people standing on the stage, 1.5 m high",
  },
]

/** For the icon and the name of a fixture at the edge of the area, in metres. */
const EDGE_MARGIN = 0.7

/** Pixels per metre under which the names overlap. */
const MIN_NAMES_SCALE = 25

/** To 5 cm: no one places a light closer than that with the mouse. */
const snap = (value: number) => Math.round(value * 20) / 20

const moved = (place: Place, point: Point, start: Point) => ({
  x: snap(place.x + point.x - start.x),
  y: snap(place.y + point.y - start.y),
})

const measureAim = (fixture: DMXFixture, to: Place) => {
  const { distance, angle } = throwOf({
    from: positionOf(fixture),
    to: { ...to, z: to.z ?? 0 },
  })
  const height = to.z ? `, ${metres(to.z)} high` : ""
  return `${describePlace(to)}${height} · throw ${distance.toFixed(1)} m · ${Math.round(angle)}° from straight down`
}

/**
 * The stage seen from above, lit by the values on the DMX line. Fills its
 * parent.
 */
export function StageOverview({
  className,
  readOnly = false,
  onFixtureSelect,
  selectedFixtureId,
  onPieceSelect,
  selectedPieceId,
}: StageOverviewProps) {
  const savedFixtures = useProjectStore(
    (s) => s.project?.fixtures ?? NO_FIXTURES,
  )
  const savedPieces = useProjectStore((s) => s.project?.setPieces ?? NO_PIECES)
  const stage = useProjectStore((s) => s.project?.stage ?? DEFAULT_STAGE)
  const updateFixture = useProjectStore((s) => s.updateFixture)
  const updateSetPiece = useProjectStore((s) => s.updateSetPiece)
  const stageRef = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [programs, setPrograms] = useState<RunningPrograms>({})
  const [plane, setPlane] = useState<LightPlane>("floor")
  const { width, height } = useSize(stageRef)

  // Position during a drag only: the store stays the source of truth, so undo
  // and redo move the fixture too.
  const fixtures = useMemo(
    () =>
      savedFixtures.map((fixture) =>
        drag?.kind === "fixture" && fixture.id === drag.id
          ? { ...fixture, ...drag.changes }
          : fixture,
      ),
    [savedFixtures, drag],
  )
  const pieces = savedPieces.map((piece) =>
    drag?.kind === "piece" && piece.id === drag.id
      ? { ...piece, ...drag.changes }
      : piece,
  )

  // Read only, the view closes in on the fixtures. Editing shows the whole
  // stage and the room around it, where a fixture can be moved anywhere.
  const frame = useMemo(
    () =>
      readOnly
        ? contentFrame(stage, savedFixtures)
        : wholeFrame(stage, savedFixtures, savedPieces),
    [readOnly, stage, savedFixtures, savedPieces],
  )
  const view = useMemo(
    () =>
      fitFrame(
        readOnly ? frame : grown(frame, EDGE_MARGIN),
        width > 0 && height > 0 ? width / height : 16 / 9,
      ),
    [readOnly, frame, width, height],
  )
  const scale = width / view.width
  const iconSize = fixtureIconSize(scale)
  // In a small preview, the names would hide the light.
  const showNames = !readOnly || scale >= MIN_NAMES_SCALE
  const toView: ToView = ({ x, y }) => ({
    x: (x - view.x) * scale,
    y: (y - view.y) * scale,
  })
  const selected = readOnly
    ? undefined
    : fixtures.find(({ id }) => id === selectedFixtureId)
  const selectedPiece = readOnly
    ? undefined
    : pieces.find(({ id }) => id === selectedPieceId)

  const startDrag = (e: React.MouseEvent, change: DragChange) => {
    if (readOnly || e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()

    const pointAt = (event: { clientX: number; clientY: number }) => {
      const rect = stageRef.current?.getBoundingClientRect()
      const clamp = (value: number, from: number, size: number) =>
        Math.max(from, Math.min(from + size, value))
      return {
        x: clamp(
          view.x + (event.clientX - (rect?.left ?? 0)) / scale,
          frame.x,
          frame.width,
        ),
        y: clamp(
          view.y + (event.clientY - (rect?.top ?? 0)) / scale,
          frame.y,
          frame.height,
        ),
      }
    }
    const start = pointAt(e)
    let result: Drag | null = null

    const handleMouseMove = (move: MouseEvent) => {
      result = change(pointAt(move), start)
      setDrag(result)
    }
    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove)
      window.removeEventListener("mouseup", handleMouseUp)
      // A plain click never moved: no write, so no undo step or dirty flag.
      if (result?.kind === "fixture") updateFixture(result.id, result.changes)
      if (result?.kind === "piece") updateSetPiece(result.id, result.changes)
      setDrag(null)
    }
    window.addEventListener("mousemove", handleMouseMove)
    window.addEventListener("mouseup", handleMouseUp)
  }

  const moveFixture =
    (fixture: DMXFixture): DragChange =>
    (point, start) => {
      const position = positionOf(fixture)
      const stagePosition = { ...position, ...moved(position, point, start) }
      return {
        kind: "fixture",
        id: fixture.id,
        changes: { stagePosition },
        measure: `${describePlace(stagePosition)}, ${metres(position.z)} high`,
      }
    }

  /** Dropped on a set piece, a light is aimed at its top. */
  const targetAt = (from: Place, point: Point) => {
    const to = { x: snap(point.x), y: snap(point.y) }
    return { ...to, z: aimHeightAt(savedPieces, from, to) }
  }

  const aimFixture =
    (fixture: DMXFixture): DragChange =>
    (point) => {
      const aim = targetAt(aimOf(fixture), point)
      return {
        kind: "fixture",
        id: fixture.id,
        changes: { aim },
        measure: isMovingHead(fixture)
          ? `Faces: ${describePlace(aim)}`
          : measureAim(fixture, aim),
      }
    }

  const aimLamp =
    (fixture: DMXFixture, index: number): DragChange =>
    (point) => {
      const targets = targetsOf(fixture)
      const aim = targetAt(targets[index], point)
      return {
        kind: "fixture",
        id: fixture.id,
        changes: {
          lampAims: targets.map((_, i) =>
            i === index ? aim : (fixture.lampAims?.[i] ?? null),
          ),
        },
        measure: `Lamp ${index + 1}: ${measureAim(fixture, aim)}`,
      }
    }

  const turnFixture =
    (fixture: DMXFixture, isFirstEnd: boolean): DragChange =>
    (point) => {
      const rotation = turnedTo(positionOf(fixture), point, isFirstEnd)
      return {
        kind: "fixture",
        id: fixture.id,
        changes: { rotation },
        measure: `${rotation}°`,
      }
    }

  const movePiece =
    (piece: SetPiece): DragChange =>
    (point, start) => {
      const changes = moved(piece, point, start)
      return {
        kind: "piece",
        id: piece.id,
        changes,
        measure: describePlace(changes),
      }
    }

  const turnPiece =
    (piece: SetPiece): DragChange =>
    (point) => {
      const rotation = turnedTo(piece, point, false)
      return {
        kind: "piece",
        id: piece.id,
        changes: { rotation },
        measure: `${rotation}°`,
      }
    }

  const hint = !selected
    ? "Drag fixtures to place them, select one to aim it"
    : hasSeparateLamps(selected)
      ? "Drag a number to aim that lamp, the arrow to turn the bar"
      : "Drag the target to aim the light"

  return (
    // Dark in both themes: on white, light could not be seen.
    <div
      ref={stageRef}
      className={cn(
        "relative isolate size-full overflow-hidden rounded-lg border-2 bg-[#08090c] text-white",
        className,
      )}
      style={{ "--fixture-size": `${iconSize}px` } as React.CSSProperties}
    >
      {width > 0 && (
        <>
          <StagePlan
            stage={stage}
            pieces={pieces}
            view={view}
            scale={scale}
            readOnly={readOnly}
            selectedPieceId={selectedPiece?.id}
            onPieceMouseDown={(e, piece) => startDrag(e, movePiece(piece))}
            onPieceClick={(piece) => onPieceSelect?.(piece)}
          />
          {fixtures.map((fixture) => (
            <FixtureBody
              key={fixture.id}
              fixture={fixture}
              at={toView(positionOf(fixture))}
              isSelected={selected?.id === fixture.id}
              readOnly={readOnly}
              onMouseDown={(e) => startDrag(e, moveFixture(fixture))}
              onClick={() => onFixtureSelect?.(fixture)}
            />
          ))}
        </>
      )}

      <StageLights
        fixtures={fixtures}
        frame={view}
        plane={plane}
        selectedFixtureId={selected?.id}
        onProgramsChange={setPrograms}
      />

      {/* Over the light, so that the names stay readable. */}
      {width > 0 && (
        <div className="pointer-events-none absolute inset-0">
          {!readOnly && <StageRulers view={view} scale={scale} />}
          {!readOnly &&
            pieces.map((piece) => (
              <span
                key={piece.id}
                className="absolute -translate-x-1/2 -translate-y-1/2 text-[10px] whitespace-nowrap text-white/60"
                style={placed(toView(piece))}
              >
                {piece.name}
              </span>
            ))}
          {showNames &&
            fixtures.map((fixture) => (
              <FixtureLabel
                key={fixture.id}
                fixture={fixture}
                at={toView(positionOf(fixture))}
                isSelected={selected?.id === fixture.id}
                showHeight={!readOnly}
                program={programs[fixture.id]}
              />
            ))}
          {selectedPiece && !selectedPiece.locked && (
            <PieceHandle
              piece={selectedPiece}
              scale={scale}
              toView={toView}
              onMouseDown={(e) => startDrag(e, turnPiece(selectedPiece))}
            />
          )}
          {selected &&
            (hasSeparateLamps(selected) ? (
              <LampHandles
                fixture={selected}
                iconSize={iconSize / scale}
                toView={toView}
                onAim={(e, i) => startDrag(e, aimLamp(selected, i))}
                onTurn={(e, isFirstEnd) =>
                  startDrag(e, turnFixture(selected, isFirstEnd))
                }
              />
            ) : (
              <AimHandle
                fixture={selected}
                toView={toView}
                onMouseDown={(e) => startDrag(e, aimFixture(selected))}
              />
            ))}
        </div>
      )}

      {fixtures.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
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

      {!readOnly && (
        <div className="dark absolute top-6 right-2 flex items-center gap-2">
          <span className="text-xs text-white/60">Show light on</span>
          <ButtonGroup aria-label="Show light on">
            {PLANES.map(({ value, label, help }) => (
              <Button
                key={value}
                variant={plane === value ? "default" : "secondary"}
                aria-pressed={plane === value}
                title={help}
                className="h-6 px-2 text-xs"
                onClick={() => setPlane(value)}
              >
                {label}
              </Button>
            ))}
          </ButtonGroup>
        </div>
      )}

      {!readOnly && (fixtures.length > 0 || drag) && (
        <div className="pointer-events-none absolute top-6 left-7 flex items-center gap-2 rounded-full bg-black/70 px-3 py-1.5 text-xs whitespace-nowrap text-white/70 tabular-nums">
          <Move className="h-3 w-3" />
          {drag ? drag.measure : hint}
        </div>
      )}
      <span className="pointer-events-none absolute bottom-1 left-1/2 -translate-x-1/2 text-[10px] tracking-widest text-white/40 uppercase">
        Audience
      </span>
    </div>
  )
}

/** From metres to pixels of the view. */
type ToView = (point: Point) => Point

const placed = ({ x, y }: Point) => ({ left: x, top: y })

function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    if (!ref.current) return
    const observer = new ResizeObserver(([{ contentRect }]) =>
      setSize({ width: contentRect.width, height: contentRect.height }),
    )
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [ref])
  return size
}

const inIcons = (size: number) => `calc(var(--fixture-size) * ${size})`

function FixtureBody({
  fixture,
  at,
  isSelected,
  readOnly,
  onClick,
  onMouseDown,
}: {
  fixture: DMXFixture
  at: Point
  isSelected: boolean
  readOnly: boolean
  onClick: () => void
  onMouseDown: (e: React.MouseEvent) => void
}) {
  const { lamps, size, halfWidth, halfHeight } = lampLayout(fixture)
  const isHead = isMovingHead(fixture)

  return (
    <div
      className={cn(
        "absolute -translate-x-1/2 -translate-y-1/2 rounded-lg",
        readOnly ? "pointer-events-none" : "cursor-grab active:cursor-grabbing",
        isSelected && "outline-2 outline-offset-4 outline-primary",
      )}
      style={{
        ...placed(at),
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
  at,
  isSelected,
  showHeight,
  program,
}: {
  fixture: DMXFixture
  at: Point
  isSelected: boolean
  showHeight: boolean
  program?: string
}) {
  const { halfHeight } = lampLayout(fixture)
  return (
    <div
      className={cn(
        "absolute -translate-x-1/2 rounded px-1.5 py-0.5 text-center text-[10px] font-medium whitespace-nowrap",
        isSelected ? "bg-primary text-primary-foreground" : "bg-black/60",
      )}
      style={{
        left: at.x,
        top: `calc(${at.y}px + ${inIcons(halfHeight)} + 6px)`,
      }}
    >
      {fixture.name}
      {showHeight && (
        <span className="ml-1 font-normal opacity-70">
          ↑{metres(positionOf(fixture).z)}
        </span>
      )}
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
  toView,
  onMouseDown,
}: {
  fixture: DMXFixture
  toView: ToView
  onMouseDown: (e: React.MouseEvent) => void
}) {
  const aim = toView(aimOf(fixture))
  const label = isMovingHead(fixture)
    ? `Drag to choose the direction ${fixture.name} faces`
    : `Drag to aim ${fixture.name}`
  return (
    <>
      <svg className="absolute inset-0 size-full">
        <AimLine from={toView(positionOf(fixture))} to={aim} />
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
  toView,
  onAim,
  onTurn,
}: {
  fixture: DMXFixture
  /** In metres. */
  iconSize: number
  toView: ToView
  onAim: (e: React.MouseEvent, index: number) => void
  onTurn: (e: React.MouseEvent, isFirstEnd: boolean) => void
}) {
  const layout = lampLayout(fixture)
  const position = positionOf(fixture)

  const targets = lampRays(fixture, layout, iconSize).map(
    ({ from, to }): { from: Point; to: Point } => {
      if (Math.hypot(to.x - from.x, to.y - from.y) >= iconSize)
        return { from, to }
      // Straight down, the target would hide the lamp and the fixture could
      // not be moved: it is shown next to it.
      const { x, y } = facing({ from, to })
      return {
        from,
        to: { x: from.x + x * iconSize, y: from.y + y * iconSize },
      }
    },
  )

  // Past the end of the bar that is nearest to the centre line.
  const angle = (layout.rotation * Math.PI) / 180
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
  const length =
    Math.max(...layout.lamps.map(({ x, y }) => Math.abs(x * cos + y * sin))) +
    layout.size / 2 +
    0.8
  const [right, left] = [1, -1].map((side) => ({
    side,
    x: position.x + side * cos * length * iconSize,
    y: position.y + side * sin * length * iconSize,
  }))
  const end = Math.abs(left.x) < Math.abs(right.x) ? left : right

  return (
    <>
      <svg className="absolute inset-0 size-full">
        {targets.map(({ from, to }, i) => (
          <AimLine key={i} from={toView(from)} to={toView(to)} />
        ))}
      </svg>
      <Handle
        at={toView(end)}
        label={`Drag to turn ${fixture.name}`}
        onMouseDown={(e) => onTurn(e, end.side < 0)}
      >
        <RotateCw className="size-3.5" />
      </Handle>
      {targets.map(({ to }, i) => (
        <Handle
          key={i}
          at={toView(to)}
          label={`Drag to aim lamp ${i + 1} of ${fixture.name}`}
          onMouseDown={(e) => onAim(e, i)}
        >
          <span className="text-xs font-semibold">{i + 1}</span>
        </Handle>
      ))}
    </>
  )
}

/** Turns a set piece, from past its right end. */
function PieceHandle({
  piece,
  scale,
  toView,
  onMouseDown,
}: {
  piece: SetPiece
  scale: number
  toView: ToView
  onMouseDown: (e: React.MouseEvent) => void
}) {
  const angle = (piece.rotation * Math.PI) / 180
  const length = (piece.width / 2) * scale + 22
  const { x, y } = toView(piece)
  return (
    <Handle
      at={{ x: x + Math.cos(angle) * length, y: y + Math.sin(angle) * length }}
      label={`Drag to turn ${piece.name}`}
      onMouseDown={onMouseDown}
    >
      <RotateCw className="size-3.5" />
    </Handle>
  )
}

function AimLine({ from, to }: { from: Point; to: Point }) {
  return (
    <line
      x1={from.x}
      y1={from.y}
      x2={to.x}
      y2={to.y}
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
      style={placed(at)}
      onMouseDown={onMouseDown}
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  )
}
