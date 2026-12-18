import { overlappingFixtures } from "@/lib/dmx-utils"
import { fixtureHasEffect } from "@/lib/fixture-channels"
import { fitsInUniverse, type PatchValues } from "@/lib/fixture-patch"
import type { DMXFixture, FixtureDefinition } from "@/lib/types"
import { Controller, useFormContext, useWatch } from "react-hook-form"
import { Input } from "../ui/input"
import { Label } from "../ui/label"
import { NumberInput } from "../ui/number-input"

/** Name, address and beam of a fixture. Reads a form with `PatchValues`. */
export function PatchFields({
  channels,
  channelCount,
  fixtures,
}: {
  channels: FixtureDefinition["channels"]
  channelCount: number
  /** The other fixtures of the project. */
  fixtures: DMXFixture[]
}) {
  const { control, register } = useFormContext<PatchValues>()
  const startChannel = useWatch({ control, name: "startChannel" })
  const lastChannel = startChannel + channelCount - 1
  const overlapping = overlappingFixtures(fixtures, startChannel, channelCount)

  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="fixture-name">Fixture Name</Label>
        <Input
          id="fixture-name"
          placeholder="Front Wash 1"
          {...register("name")}
        />
      </div>
      <div className="flex gap-3">
        <div className="grid flex-1 gap-2">
          <Label htmlFor="fixture-address">Start Channel (1-512)</Label>
          <Controller
            control={control}
            name="startChannel"
            render={({ field }) => (
              <NumberInput id="fixture-address" min={1} max={512} {...field} />
            )}
          />
        </div>
        {/* A zoom channel sets it, and the field would have no effect. */}
        {!fixtureHasEffect({ channels }, "zoom") && (
          <div className="grid flex-1 gap-2">
            <Label htmlFor="fixture-beam">Beam angle (°)</Label>
            <Controller
              control={control}
              name="beamAngle"
              render={({ field }) => (
                <NumberInput id="fixture-beam" min={1} max={170} {...field} />
              )}
            />
          </div>
        )}
      </div>
      {!fitsInUniverse(startChannel, channelCount) ? (
        <p className="text-xs text-destructive">
          Not enough room: it would end at channel {lastChannel}.
        </p>
      ) : overlapping.length > 0 ? (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          Same channels as {overlapping.map(({ name }) => name).join(", ")}:
          they will move together.
        </p>
      ) : (
        startChannel > 0 && (
          <p className="text-xs text-muted-foreground">
            Will use channels {startChannel} - {lastChannel}
          </p>
        )
      )}
    </>
  )
}
