import {
  CHANNEL_TYPE_VALUES,
  EMITTER_COLORS,
  SET_PIECE_KINDS,
  type FixtureDefinition,
  type Project,
} from "@/lib/types"
import { DEFAULT_STAGE } from "@/lib/stage-measure"
import { v4 as uuid } from "uuid"
import { z } from "zod"

// Objects are "loose": a field this version does not know about (one written by
// a newer version, or a legacy one) is kept and saved back rather than dropped.

export const transition = z.looseObject({
  duration: z.number().min(0),
  easing: z.enum(["linear", "ease-in", "ease-out", "ease-in-out"]),
})

const dmxValue = z.int().min(0).max(255)
const span = z.tuple([z.number(), z.number()])
const channelEffect = z.discriminatedUnion("kind", [
  z.looseObject({ kind: z.literal("dimmer"), level: span }),
  z.looseObject({
    kind: z.literal("emitter"),
    color: z.enum(EMITTER_COLORS),
    level: span,
  }),
  z.looseObject({ kind: z.literal("shutter"), open: z.boolean() }),
  z.looseObject({
    kind: z.literal("strobe"),
    shape: z.enum([
      "strobe",
      "pulse",
      "ramp-up",
      "ramp-down",
      "ramp",
      "random",
    ]),
    hz: span.optional(),
  }),
  z.looseObject({ kind: z.literal("strobe-speed"), hz: span }),
  z.looseObject({
    kind: z.literal("color"),
    colors: z.array(z.string()),
    colorsEnd: z.array(z.string()).optional(),
    filter: z.boolean().optional(),
  }),
  z.looseObject({
    kind: z.literal("color-cycle"),
    colors: z.array(z.string()),
    rpm: span,
  }),
  z.looseObject({ kind: z.literal("color-temperature"), kelvin: span }),
  z.looseObject({ kind: z.enum(["pan", "tilt"]), angle: span }),
  z.looseObject({ kind: z.enum(["pan-spin", "tilt-spin"]), rpm: span }),
  z.looseObject({ kind: z.literal("zoom"), angle: span }),
  z.looseObject({ kind: z.literal("iris"), open: span }),
  z.looseObject({ kind: z.literal("frost"), amount: span }),
  z.looseObject({ kind: z.literal("gobo"), rpm: span.optional() }),
  z.looseObject({ kind: z.literal("gobo-spin"), rpm: span }),
  z.looseObject({ kind: z.literal("prism") }),
  z.looseObject({ kind: z.literal("program") }),
])

const channelRange = z.looseObject({
  from: dmxValue,
  to: dmxValue,
  label: z.string(),
  effect: channelEffect.optional(),
  when: z
    .array(
      z.looseObject({ offset: z.int().min(0), from: dmxValue, to: dmxValue }),
    )
    .optional(),
})

const fixtureChannel = z.looseObject({
  offset: z.int().min(0),
  label: z.string(),
  type: z.enum(CHANNEL_TYPE_VALUES),
  ranges: z.array(channelRange).optional(),
  defaultValue: dmxValue.optional(),
})

const point = z.looseObject({ x: z.number(), y: z.number() })

const fixtureChannelGroup = z.looseObject({
  // Some older files have groups without an id, and rendering relies on it.
  id: z.string().default(() => uuid()),
  label: z.string(),
  type: z.literal("group"),
  instances: z.int().min(0),
  channels: z.array(fixtureChannel),
  positions: z.array(point).optional(),
})

const definitionFields = {
  name: z.string(),
  channelCount: z.int().min(0),
  layout: z.looseObject({
    type: z.enum(["line", "grid", "circle"]),
    spacing: z.number(),
    columns: z.int().min(1).optional(),
  }),
  channels: z.array(
    z.discriminatedUnion("type", [fixtureChannel, fixtureChannelGroup]),
  ),
  physical: z
    .looseObject({
      beamAngle: z.number().optional(),
      lampKelvin: z.number().optional(),
      separateLamps: z.boolean().optional(),
    })
    .optional(),
  source: z
    .looseObject({
      library: z.literal("open-fixture-library"),
      key: z.string(),
      mode: z.string(),
    })
    .optional(),
}

const place = z.looseObject({
  x: z.number(),
  y: z.number(),
  z: z.number().optional(),
})

const size = z.number().positive()

const stageArea = z.looseObject({
  width: size,
  depth: size,
  wings: z.number().min(0),
  house: z.number().min(0),
})

const setPiece = z.looseObject({
  id: z.string(),
  name: z.string(),
  kind: z.enum(SET_PIECE_KINDS),
  shape: z.enum(["rectangle", "round"]),
  x: z.number(),
  y: z.number(),
  width: size,
  depth: size,
  height: z.number().min(0),
  rotation: z.number(),
  locked: z.boolean(),
})

const fixture = z.looseObject({
  ...definitionFields,
  id: z.string(),
  startChannel: z.int().min(1).max(512),
  stagePosition: place.optional(),
  aim: place.optional(),
  standing: z.boolean().optional(),
  lampAims: z.array(place.nullable()).optional(),
  rotation: z.number().optional(),
})

/** A fixture of the library of the user, saved outside of the projects. */
export const fixtureDefinitionSchema: z.ZodType<FixtureDefinition> =
  z.looseObject({
    ...definitionFields,
    isBuiltIn: z.boolean().optional(),
    manufacturer: z.string().optional(),
  })

const preset = z.looseObject({
  id: z.string(),
  label: z.string(),
  // Sparse universe: 0-based channel index -> value (see compressUniverse).
  universe: z.record(
    z
      .string()
      .refine(
        (key) => /^\d+$/.test(key) && Number(key) < 512,
        "is not a DMX channel index (0 to 511)",
      ),
    dmxValue,
  ),
})

const mediaAsset = z.looseObject({
  id: z.string(),
  name: z.string(),
  type: z.enum(["audio", "video", "image"]),
  source: z.enum(["local", "url"]),
  url: z.string(),
  duration: z.number().optional(),
})

const volume = z.number().min(0).max(1)
const mediaAction = z.enum(["play", "pause", "resume", "stop"])

const cueAction = z.discriminatedUnion("type", [
  z.looseObject({
    type: z.literal("light-preset"),
    id: z.string(),
    label: z.string().optional(),
    presetId: z.string().optional(),
    transition: transition.optional(),
  }),
  z.looseObject({
    type: z.literal("audio"),
    id: z.string(),
    label: z.string().optional(),
    assetId: z.string().optional(),
    volume,
    loop: z.boolean(),
    action: mediaAction,
    transition: transition.optional(),
  }),
  z.looseObject({
    type: z.literal("video"),
    id: z.string(),
    label: z.string().optional(),
    mode: z.enum(["video", "image", "color"]).optional(),
    assetId: z.string().optional(),
    color: z.string().optional(),
    volume,
    loop: z.boolean(),
    action: mediaAction,
    transition: transition.optional(),
  }),
])

const cueTrigger = z.discriminatedUnion("type", [
  z.looseObject({ type: z.literal("go"), line: z.string().optional() }),
  z.looseObject({ type: z.literal("follow"), delay: z.number().min(0) }),
])

export const cue = z.looseObject({
  id: z.string(),
  label: z.string().optional(),
  trigger: cueTrigger,
  actions: z.array(cueAction),
})

const scene = z.looseObject({
  id: z.string(),
  name: z.string(),
  stopMedia: z.boolean(),
  instructions: z.string().optional(),
  cues: z.array(cue),
})

const timestamp = z.string().default(() => new Date().toISOString())

/** What a `.theatre` file must contain. Typed so it cannot drift from `Project`. */
export const projectSchema: z.ZodType<Project> = z.looseObject({
  id: z.string(),
  name: z.string(),
  description: z.string().default(""),
  createdAt: timestamp,
  updatedAt: timestamp,
  stage: stageArea.default(() => ({ ...DEFAULT_STAGE })),
  setPieces: z.array(setPiece).default([]),
  fixtures: z.array(fixture).default([]),
  presets: z.array(preset).default([]),
  scenes: z.array(scene).default([]),
  mediaAssets: z.array(mediaAsset).default([]),
})
