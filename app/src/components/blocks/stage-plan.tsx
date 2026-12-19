import type { StageFrame } from "@/lib/stage-frame"
import type { SetPiece, StageArea } from "@/lib/types"
import { cn } from "@/lib/utils"
import type { MouseEvent } from "react"

interface PlanView {
  view: StageFrame
  /** Pixels per metre. */
  scale: number
}

/** The multiples of `step` from `from`, over `size`. */
const marks = (from: number, size: number, step: number) => {
  const first = Math.ceil(from / step)
  const count = Math.floor((from + size) / step) - first + 1
  return Array.from(
    { length: Math.max(0, count) },
    (_, i) => (first + i) * step,
  )
}

/** The smallest round number of metres that takes at least `pixels`. */
const stepOf = (scale: number, pixels: number) =>
  [1, 2, 5, 10, 20].find((step) => step * scale >= pixels) ?? 50

/** Under the light: the floor, one square per metre, and the set pieces. */
export function StagePlan({
  stage,
  view,
  scale,
  pieces,
  readOnly,
  selectedPieceId,
  onPieceMouseDown,
  onPieceClick,
}: PlanView & {
  stage: StageArea
  pieces: SetPiece[]
  readOnly: boolean
  selectedPieceId?: string
  onPieceMouseDown: (e: MouseEvent, piece: SetPiece) => void
  onPieceClick: (piece: SetPiece) => void
}) {
  const x = (metres: number) => (metres - view.x) * scale
  const y = (metres: number) => (metres - view.y) * scale
  const [width, height] = [view.width * scale, view.height * scale]
  const step = stepOf(scale, 12)
  const floor = {
    x: x(-stage.width / 2),
    y: y(-stage.depth),
    width: stage.width * scale,
    height: stage.depth * scale,
  }

  return (
    <svg className="absolute inset-0 size-full">
      <rect {...floor} fill="#13151c" />
      <g stroke="white" strokeOpacity={readOnly ? 0.03 : 0.06}>
        {marks(view.x, view.width, step).map((m) => (
          <line key={m} x1={x(m)} x2={x(m)} y1={0} y2={height} />
        ))}
        {marks(view.y, view.height, step).map((m) => (
          <line key={m} x1={0} x2={width} y1={y(m)} y2={y(m)} />
        ))}
      </g>
      {!readOnly && (
        <line
          x1={x(0)}
          x2={x(0)}
          y1={0}
          y2={height}
          stroke="white"
          strokeOpacity={0.2}
          strokeDasharray="10 4 2 4"
        />
      )}
      <rect
        {...floor}
        fill="none"
        stroke="white"
        strokeOpacity={readOnly ? 0.15 : 0.35}
      />
      {pieces.map((piece) => {
        const isSelected = piece.id === selectedPieceId
        const [w, h] = [piece.width * scale, piece.depth * scale]
        return (
          <g
            key={piece.id}
            transform={`translate(${x(piece.x)} ${y(piece.y)}) rotate(${piece.rotation})`}
            className={cn(
              readOnly || piece.locked
                ? "pointer-events-none"
                : "cursor-grab active:cursor-grabbing",
              isSelected ? "stroke-primary" : "stroke-white/30",
            )}
            fill={readOnly ? "none" : "rgb(255 255 255 / 0.07)"}
            strokeWidth={isSelected ? 2 : 1}
            strokeOpacity={readOnly ? 0.5 : 1}
            onMouseDown={(e) => onPieceMouseDown(e, piece)}
            onClick={() => onPieceClick(piece)}
          >
            {piece.shape === "round" ? (
              <ellipse rx={w / 2} ry={h / 2} />
            ) : (
              <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={2} />
            )}
          </g>
        )
      })}
    </svg>
  )
}

/**
 * Over the light: metres from the centre line along the top, from the edge of
 * the stage along the left, and a scale.
 */
export function StageRulers({ view, scale }: PlanView) {
  const step = stepOf(scale, 34)
  const bar = stepOf(scale, 70)
  const x = (metres: number) => (metres - view.x) * scale
  const y = (metres: number) => (metres - view.y) * scale
  // Away from the corner, where the two rulers would overlap.
  const columns = marks(view.x, view.width, step).filter(
    (m) => x(m) > 28 && x(m) < view.width * scale - 10,
  )
  const rows = marks(view.y, view.height, step).filter(
    (m) => y(m) > 22 && y(m) < view.height * scale - 30,
  )
  return (
    <div className="absolute inset-0 text-[10px] text-white/50 tabular-nums">
      <div className="absolute inset-x-0 top-0 h-4 bg-black/50" />
      <div className="absolute inset-y-0 left-0 w-5 bg-black/50" />
      {columns.map((m) => (
        <span
          key={m}
          className="absolute top-0 -translate-x-1/2"
          style={{ left: x(m) }}
        >
          {Math.abs(m)}
        </span>
      ))}
      {rows.map((m) => (
        <span
          key={m}
          className="absolute left-0 w-5 -translate-y-1/2 text-center"
          style={{ top: y(m) }}
        >
          {Math.abs(m)}
        </span>
      ))}
      <div className="absolute bottom-1.5 left-7">
        <span>{bar} m</span>
        <div
          className="h-1.5 border-x border-b border-white/60"
          style={{ width: bar * scale }}
        />
      </div>
    </div>
  )
}
