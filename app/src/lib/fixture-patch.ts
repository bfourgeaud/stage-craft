import {
  HANGING_HEIGHT,
  middleOf,
  nextStagePosition,
  STAND_HEIGHT,
} from "@/lib/stage-light"
import type { DMXFixture, FixtureDefinition, StageArea } from "@/lib/types"
import { z } from "zod"

/** What is chosen for each fixture, whatever its model. */
export const patchSchema = z.object({
  name: z.string().min(1, "Give it a name"),
  startChannel: z.int().min(1).max(512),
  beamAngle: z.number().min(1).max(170),
})
export type PatchValues = z.infer<typeof patchSchema>

/** False when its last channels would be out of the universe. */
export const fitsInUniverse = (startChannel: number, channelCount: number) =>
  startChannel + channelCount - 1 <= 512

/** A fixture of the project, from its definition. */
export const withPatch = (
  definition: FixtureDefinition,
  { name, startChannel, beamAngle }: PatchValues,
  fixtures: DMXFixture[],
  stage: StageArea,
): Omit<DMXFixture, "id"> => {
  const { layout, channels, channelCount, physical, source } = definition
  return {
    name,
    startChannel,
    channelCount,
    layout,
    channels,
    physical: { ...physical, beamAngle },
    ...(source && { source }),
    stagePosition: {
      ...nextStagePosition(fixtures, stage),
      // Spots on a bar are usually on a stand.
      z: physical?.separateLamps ? STAND_HEIGHT : HANGING_HEIGHT,
    },
    aim: middleOf(stage),
  }
}
