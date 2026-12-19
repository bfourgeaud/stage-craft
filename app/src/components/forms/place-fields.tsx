import { CommitInput } from "@/components/blocks/commit-input"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { isMovingHead } from "@/lib/fixture-state"
import {
  aimedAt,
  aimOf,
  hasSeparateLamps,
  positionOf,
  targetsOf,
  throwOf,
} from "@/lib/stage-light"
import { describePlace, FACE_HEIGHT } from "@/lib/stage-measure"
import { useProjectStore } from "@/lib/stores/project-store"
import type { DMXFixture, Place } from "@/lib/types"
import { useId } from "react"

/** A number saved when the field is left, kept within its limits. */
export function MeasureField({
  label,
  unit = "m",
  value,
  min,
  max,
  title,
  onCommit,
}: {
  label: string
  unit?: string
  value: number
  min: number
  max: number
  title?: string
  onCommit: (value: number) => void
}) {
  const id = useId()
  return (
    <div className="min-w-0 space-y-1" title={title}>
      <Label
        htmlFor={id}
        className="gap-1 text-[11px] font-normal whitespace-nowrap"
      >
        {label}
        <span className="text-muted-foreground">{unit}</span>
      </Label>
      <CommitInput
        id={id}
        inputMode="decimal"
        className="h-7 px-2 text-xs tabular-nums"
        value={String(value)}
        onCommit={(text) => {
          // A French keypad types a comma.
          const number = parseFloat(text.replace(",", "."))
          if (Number.isFinite(number))
            onCommit(Math.min(max, Math.max(min, number)))
        }}
      />
    </div>
  )
}

/** Further than any theatre: only catches typing mistakes. */
const MAX_DISTANCE = 60

/** The two distances measured on the stage, from its centre line and edge. */
export function PlaceFields({
  place,
  onChange,
}: {
  place: Place
  onChange: (place: Partial<Place>) => void
}) {
  return (
    <>
      <MeasureField
        label="Centre"
        title="From the centre line: negative to the left, as seen by the audience"
        value={place.x}
        min={-MAX_DISTANCE}
        max={MAX_DISTANCE}
        onCommit={(x) => onChange({ x })}
      />
      <MeasureField
        label="Edge"
        title="From the front edge of the stage: negative in the house"
        // Not -0 on the edge.
        value={0 - place.y}
        min={-MAX_DISTANCE}
        max={MAX_DISTANCE}
        onCommit={(value) => onChange({ y: 0 - value })}
      />
    </>
  )
}

export function FixturePlaceFields({ fixture }: { fixture: DMXFixture }) {
  const updateFixture = useProjectStore((s) => s.updateFixture)
  const standingId = useId()
  const position = positionOf(fixture)
  const aim = aimOf(fixture)
  const update = (changes: Partial<DMXFixture>) =>
    updateFixture(fixture.id, changes)

  const { distance, angle } = throwOf({ from: position, to: aim })
  const heights = new Set(targetsOf(fixture).map(({ z }) => z))

  return (
    <div className="mb-1 space-y-2 border-b border-border pb-3">
      <div className="grid grid-cols-3 gap-2">
        <PlaceFields
          place={position}
          onChange={(place) =>
            update({ stagePosition: { ...position, ...place } })
          }
        />
        <MeasureField
          label="Height"
          title="Of the lamps, above the floor of the stage (not that of the house)"
          value={position.z}
          min={-10}
          max={30}
          onCommit={(z) => update({ stagePosition: { ...position, z } })}
        />
      </div>
      <p className="text-[11px] text-muted-foreground">
        {describePlace(position)}. Heights are above the stage floor.
      </p>

      {isMovingHead(fixture) ? (
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={standingId} className="text-xs">
            Stands on its base, head up
          </Label>
          <Switch
            id={standingId}
            checked={fixture.standing ?? false}
            onCheckedChange={(standing) => update({ standing })}
          />
        </div>
      ) : (
        <>
          <div className="flex items-end gap-2">
            <div className="w-20 shrink-0">
              <MeasureField
                label="Aims at"
                title="Height of the target, above the floor of the stage"
                value={heights.size === 1 ? [...heights][0] : aim.z}
                min={0}
                max={30}
                onCommit={(z) => update(aimedAt(fixture, z))}
              />
            </div>
            {[
              { label: "Floor", height: 0 },
              { label: "Faces", height: FACE_HEIGHT },
            ].map(({ label, height }) => (
              <Button
                key={label}
                size="sm"
                variant={
                  heights.size === 1 && heights.has(height)
                    ? "secondary"
                    : "outline"
                }
                className="h-7 flex-1 text-xs"
                title={`Aim at a height of ${height} m`}
                onClick={() => update(aimedAt(fixture, height))}
              >
                {label}
              </Button>
            ))}
          </div>
          {!hasSeparateLamps(fixture) && (
            <p className="text-[11px] text-muted-foreground">
              Throw {distance.toFixed(1)} m, {Math.round(angle)}° from straight
              down
            </p>
          )}
        </>
      )}
    </div>
  )
}
