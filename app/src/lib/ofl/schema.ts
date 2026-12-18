import { z } from "zod"

// The part of the Open Fixture Library format the app uses, see
// https://github.com/OpenLightingProject/open-fixture-library/blob/master/docs/fixture-format.md
// Objects are loose: the rest is ignored, and may change without breaking us.

const capability = z.looseObject({
  type: z.string(),
  dmxRange: z.tuple([z.number(), z.number()]).optional(),
  comment: z.string().optional(),
  switchChannels: z.record(z.string(), z.string().nullable()).optional(),
})
export type OflCapability = z.infer<typeof capability>

const channel = z.looseObject({
  name: z.string().optional(),
  fineChannelAliases: z.array(z.string()).optional(),
  dmxValueResolution: z.string().optional(),
  defaultValue: z.union([z.number(), z.string()]).optional(),
  capability: capability.optional(),
  capabilities: z.array(capability).optional(),
})
export type OflChannel = z.infer<typeof channel>

const wheelSlot = z.looseObject({
  type: z.string(),
  name: z.string().optional(),
  colors: z.array(z.string()).optional(),
  colorTemperature: z.string().optional(),
})
export type OflWheelSlot = z.infer<typeof wheelSlot>

const physical = z.looseObject({
  bulb: z.looseObject({ colorTemperature: z.number().optional() }).optional(),
  lens: z
    .looseObject({
      degreesMinMax: z.tuple([z.number(), z.number()]).optional(),
    })
    .optional(),
  focus: z
    .looseObject({
      panMax: z.union([z.number(), z.string()]).optional(),
      tiltMax: z.union([z.number(), z.string()]).optional(),
    })
    .optional(),
})

const constraint = z.looseObject({
  x: z.array(z.string()).optional(),
  y: z.array(z.string()).optional(),
  z: z.array(z.string()).optional(),
  name: z.array(z.string()).optional(),
})

const pixelCount = z.int().min(1).max(512)
const matrix = z.looseObject({
  pixelCount: z.tuple([pixelCount, pixelCount, pixelCount]).optional(),
  pixelKeys: z.array(z.array(z.array(z.string().nullable()))).optional(),
  pixelGroups: z
    .record(
      z.string(),
      z.union([z.literal("all"), z.array(z.string()), constraint]),
    )
    .optional(),
})
export type OflMatrix = z.infer<typeof matrix>

const matrixInsert = z.looseObject({
  insert: z.literal("matrixChannels"),
  repeatFor: z.union([z.string(), z.array(z.string())]),
  channelOrder: z.enum(["perPixel", "perChannel"]),
  templateChannels: z.array(z.string().nullable()),
})

const mode = z.looseObject({
  name: z.string(),
  shortName: z.string().optional(),
  physical: physical.optional(),
  channels: z.array(z.union([z.string(), z.null(), matrixInsert])).min(1),
})
export type OflMode = z.infer<typeof mode>

export const oflFixtureSchema = z.looseObject({
  name: z.string(),
  shortName: z.string().optional(),
  categories: z.array(z.string()).default([]),
  physical: physical.optional(),
  matrix: matrix.optional(),
  wheels: z
    .record(z.string(), z.looseObject({ slots: z.array(wheelSlot) }))
    .optional(),
  availableChannels: z.record(z.string(), channel).optional(),
  templateChannels: z.record(z.string(), channel).optional(),
  modes: z.array(mode).min(1),
})
export type OflFixture = z.infer<typeof oflFixtureSchema>
