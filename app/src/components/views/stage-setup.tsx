import { CommitInput } from "@/components/blocks/commit-input"
import { MeasureField, PlaceFields } from "@/components/forms/place-fields"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { newSetPiece, SET_PIECE_MODELS } from "@/lib/set-pieces"
import { middleOf } from "@/lib/stage-light"
import { DEFAULT_STAGE, metres } from "@/lib/stage-measure"
import { useProjectStore } from "@/lib/stores/project-store"
import {
  SET_PIECE_KINDS,
  type SetPiece,
  type SetPieceKind,
  type StageArea,
} from "@/lib/types"
import { cn } from "@/lib/utils"
import { Armchair, Copy, Lock, Trash2 } from "lucide-react"
import { useId } from "react"

const STAGE_FIELDS: {
  key: keyof StageArea
  label: string
  title: string
  min: number
}[] = [
  { key: "width", label: "Width", title: "Width of the stage", min: 1 },
  {
    key: "depth",
    label: "Depth",
    title: "From the front edge of the stage to the back",
    min: 1,
  },
  {
    key: "wings",
    label: "Wings",
    title: "Room shown on both sides of the stage and behind it",
    min: 0,
  },
  {
    key: "house",
    label: "House",
    title: "Room shown in front of the stage, for the lights in the house",
    min: 0,
  },
]

/** Sizes of the stage, and what stands on it. */
export function StageSetup({
  selectedPieceId,
  onPieceSelect,
}: {
  selectedPieceId?: string
  onPieceSelect: (id: string | null) => void
}) {
  const stage = useProjectStore((s) => s.project?.stage ?? DEFAULT_STAGE)
  const pieces = useProjectStore((s) => s.project?.setPieces)
  const updateStage = useProjectStore((s) => s.updateStage)
  const addSetPiece = useProjectStore((s) => s.addSetPiece)

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="space-y-4 p-3">
        <div className="space-y-2">
          <p className="text-sm font-medium">Size of the stage</p>
          <div className="grid grid-cols-4 gap-2">
            {STAGE_FIELDS.map(({ key, label, title, min }) => (
              <MeasureField
                key={key}
                label={label}
                title={title}
                value={stage[key]}
                min={min}
                max={60}
                onCommit={(value) => updateStage({ [key]: value })}
              />
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">Set pieces</p>
          {pieces?.length === 0 && (
            <p className="text-xs text-muted-foreground">
              Tables, seats, scenery: to aim the lights at them.
            </p>
          )}
          <div>
            {pieces?.map((piece) => (
              <button
                key={piece.id}
                type="button"
                className={cn(
                  "flex w-full items-center gap-2 rounded-md p-2 text-left text-sm transition-colors",
                  piece.id === selectedPieceId
                    ? "bg-primary/10 text-primary"
                    : "hover:bg-muted",
                )}
                onClick={() =>
                  onPieceSelect(piece.id === selectedPieceId ? null : piece.id)
                }
              >
                <Armchair className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{piece.name}</span>
                {piece.locked && (
                  <Lock className="size-3 text-muted-foreground" />
                )}
                <span className="text-[10px] text-muted-foreground tabular-nums">
                  {metres(piece.width)} × {metres(piece.depth)}
                </span>
              </button>
            ))}
          </div>
          {/* Always empty: choosing a model adds it. */}
          <Select
            value=""
            onValueChange={(kind) =>
              onPieceSelect(
                addSetPiece(
                  newSetPiece(
                    kind as SetPieceKind,
                    middleOf(stage),
                    pieces ?? [],
                  ),
                ),
              )
            }
          >
            <SelectTrigger className="w-full" aria-label="Add a set piece">
              <SelectValue placeholder="Add a set piece…" />
            </SelectTrigger>
            <SelectContent>
              {SET_PIECE_KINDS.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {SET_PIECE_MODELS[kind].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
    </ScrollArea>
  )
}

/** The inspector of the selected set piece. */
export function SetPieceControls({
  piece,
  onSelect,
}: {
  piece: SetPiece
  onSelect: (id: string | null) => void
}) {
  const { updateSetPiece, addSetPiece, removeSetPiece } = useProjectStore()
  const lockId = useId()
  const shapeId = useId()
  const update = (changes: Partial<SetPiece>) =>
    updateSetPiece(piece.id, changes)

  return (
    <section className="flex custom-scrollbar min-h-0 flex-1 flex-col gap-3 overflow-auto border-t border-border p-3">
      <div className="flex items-center gap-1">
        <CommitInput
          aria-label="Name"
          className="h-8 min-w-0 flex-1 text-sm"
          value={piece.name}
          onCommit={(name) => {
            if (name.trim()) update({ name: name.trim() })
          }}
        />
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          title="Duplicate"
          onClick={() => {
            const { id: _, ...copy } = piece
            onSelect(
              addSetPiece({
                ...copy,
                x: piece.x + 0.5,
                y: piece.y + 0.5,
                locked: false,
              }),
            )
          }}
        >
          <Copy className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 text-destructive hover:text-destructive"
          title="Delete"
          onClick={() => {
            removeSetPiece(piece.id)
            onSelect(null)
          }}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <MeasureField
          label="Width"
          value={piece.width}
          min={0.05}
          max={60}
          onCommit={(width) => update({ width })}
        />
        <MeasureField
          label="Depth"
          value={piece.depth}
          min={0.05}
          max={60}
          onCommit={(depth) => update({ depth })}
        />
        <MeasureField
          label="Height"
          title="Its top, or its seat: a light dropped on it is aimed there"
          value={piece.height}
          min={0}
          max={30}
          onCommit={(height) => update({ height })}
        />
        <PlaceFields place={piece} onChange={update} />
        <MeasureField
          label="Turned"
          unit="°"
          title="Clockwise, seen from above"
          value={piece.rotation}
          min={-360}
          max={360}
          onCommit={(rotation) => update({ rotation: (rotation + 360) % 360 })}
        />
      </div>

      <div className="flex items-center justify-between gap-2">
        <Label className="text-xs" id={shapeId}>
          Shape
        </Label>
        <Select
          value={piece.shape}
          onValueChange={(shape) =>
            update({ shape: shape as SetPiece["shape"] })
          }
        >
          <SelectTrigger size="sm" aria-labelledby={shapeId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="rectangle">Rectangle</SelectItem>
            <SelectItem value="round">Round</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div
        className="flex items-center justify-between gap-2"
        title="Not moved by mistake while aiming the lights. Still selected from the list."
      >
        <Label htmlFor={lockId} className="text-xs">
          Lock its place
        </Label>
        <Switch
          id={lockId}
          checked={piece.locked}
          onCheckedChange={(locked) => update({ locked })}
        />
      </div>
    </section>
  )
}
