import { lampCount } from "@/lib/stage-light"
import type {
  ChannelCondition,
  ChannelEffect,
  ChannelRange,
  ChannelType,
  FixtureChannel,
  FixtureChannelGroup,
  FixtureDefinition,
} from "@/lib/types"
import { v4 as uuid } from "uuid"
import {
  convertCapability,
  readPhysical,
  type CapabilityContext,
  type Physical,
} from "./effects"
import type { Matrix } from "./matrix"
import {
  capabilitiesOf,
  resolveMode,
  type CoarseChannel,
  type ResolvedChannel,
} from "./resolve"
import type { OflCapability, OflChannel, OflFixture, OflMode } from "./schema"

/** Above this, the lamps of a matrix driven as one are drawn as one. */
const MAX_LAMPS_AS_ONE = 64

interface Context {
  fixture: OflFixture
  physical: Physical
  channels: Map<string, ResolvedChannel>
  offsets: Map<string, number>
}

/** Definition of one mode of a fixture, in the model of the app. */
export function convertOflFixture(
  fixture: OflFixture,
  mode: OflMode,
  { key, manufacturer }: { key: string; manufacturer: string },
): FixtureDefinition {
  const { matrix, keys, channels } = resolveMode(fixture, mode)
  const offsets = new Map<string, number>()
  keys.forEach((channelKey, offset) => {
    if (channelKey !== null && !offsets.has(channelKey)) {
      offsets.set(channelKey, offset)
    }
  })
  const physical = readPhysical(fixture, mode)
  const context: Context = { fixture, physical, channels, offsets }

  const items: FixtureDefinition["channels"] = []
  const groups = new Map<string, FixtureChannelGroup>()
  keys.forEach((channelKey, offset) => {
    const channel = convertChannel(channelKey, offset, context)
    const pixel =
      channelKey === null ? undefined : channels.get(channelKey)?.pixel
    if (pixel === undefined) {
      items.push(channel)
      return
    }
    let group = groups.get(pixel)
    if (!group) {
      group = lampGroup(matrix, pixel, matrix?.groups.get(pixel) ?? [pixel])
      groups.set(pixel, group)
      items.push(group)
    }
    group.channels.push(channel)
  })

  // All the lamps follow the same channels: nothing but their number is known.
  const pixels = matrix?.pixels ?? []
  if (
    groups.size === 0 &&
    pixels.length > 1 &&
    pixels.length <= MAX_LAMPS_AS_ONE
  ) {
    items.push(lampGroup(matrix, "Lamps", pixels))
  }

  const { beamAngle, lampKelvin } = physical
  // Spots on a bar, each with its own bracket.
  const separateLamps =
    fixture.categories.includes("Stand") && lampCount({ channels: items }) > 1
  return {
    name: fixture.name,
    manufacturer,
    channelCount: keys.length,
    layout: { type: "line", spacing: 2 },
    channels: items,
    physical: {
      beamAngle: (beamAngle[0] + beamAngle[1]) / 2,
      ...(lampKelvin !== undefined && { lampKelvin }),
      ...(separateLamps && { separateLamps }),
    },
    source: { library: "open-fixture-library", key, mode: mode.name },
  }
}

function lampGroup(
  matrix: Matrix | null,
  label: string,
  pixels: string[],
): FixtureChannelGroup {
  const positions = pixels.flatMap((pixel) => {
    const position = matrix?.positions.get(pixel)
    // Seen flat: a depth is drawn as rows.
    return position
      ? [{ x: position[0], y: position[1] + position[2] - 1 }]
      : []
  })
  return {
    id: uuid(),
    label,
    type: "group",
    instances: Math.max(1, pixels.length),
    channels: [],
    ...(positions.length === pixels.length && { positions }),
  }
}

function convertChannel(
  key: string | null,
  offset: number,
  context: Context,
): FixtureChannel {
  const resolved = key === null ? undefined : context.channels.get(key)
  if (key === null || !resolved) {
    return { offset, label: "Not used", type: "empty" }
  }
  switch (resolved.kind) {
    case "coarse":
      return coarseChannel(resolved, offset, context)
    case "fine":
      return fineChannel(key, resolved, offset, context)
    case "switching":
      return switchingChannel(key, resolved.trigger, offset, context)
  }
}

const coarseOf = (context: Context, key: string | null | undefined) => {
  const channel = key ? context.channels.get(key) : undefined
  return channel?.kind === "coarse" ? channel : undefined
}

function fineChannel(
  key: string,
  { coarse, level }: { coarse: string; level: number },
  offset: number,
  context: Context,
): FixtureChannel {
  const refined = coarseOf(context, coarse)
  const type = refined && coarseChannel(refined, offset, context).type
  return {
    offset,
    label: key,
    type:
      level === 1 && (type === "pan" || type === "tilt")
        ? `${type}-fine`
        : "fine",
  }
}

/** A channel whose job depends on the value of another: one set of ranges each. */
function switchingChannel(
  key: string,
  triggerKey: string,
  offset: number,
  context: Context,
): FixtureChannel {
  const trigger = coarseOf(context, triggerKey)
  const triggerOffset = context.offsets.get(triggerKey)

  const jobs: { channel: FixtureChannel; when?: ChannelCondition }[] = []
  for (const { capability, from, to } of scaledCapabilities(trigger?.json)) {
    const target = coarseOf(context, capability.switchChannels?.[key])
    if (!target) continue
    const channel = coarseChannel(target, offset, context)
    const previous = jobs.at(-1)
    // The same job over neighbouring values of the trigger is one job.
    if (
      previous?.when?.to === from - 1 &&
      previous.channel.label === channel.label
    ) {
      previous.when.to = to
    } else {
      jobs.push({
        channel,
        ...(triggerOffset !== undefined && {
          when: { offset: triggerOffset, from, to },
        }),
      })
    }
  }

  const main =
    jobs.find(({ channel }) => channel.ranges?.some(({ effect }) => effect)) ??
    jobs[0]
  return {
    offset,
    label: key,
    type: main?.channel.type ?? "custom",
    ranges: jobs.flatMap(({ channel, when }) =>
      (channel.ranges ?? []).map((range) => ({
        ...range,
        label:
          range.label === channel.label
            ? range.label
            : `${channel.label}: ${range.label}`,
        ...(when && { when: [when] }),
      })),
    ),
  }
}

/** Number of bytes the values of a channel are written for. */
const bytesOf = (json: OflChannel) =>
  json.dmxValueResolution
    ? Number.parseInt(json.dmxValueResolution, 10) / 8
    : 1 + (json.fineChannelAliases?.length ?? 0)

const firstByte = (json: OflChannel, value: number) =>
  Math.min(255, Math.max(0, Math.floor(value / 256 ** (bytesOf(json) - 1))))

const scaledCapabilities = (json: OflChannel | undefined) =>
  json
    ? capabilitiesOf(json).map((capability) => ({
        capability,
        from: capability.dmxRange ? firstByte(json, capability.dmxRange[0]) : 0,
        to: capability.dmxRange ? firstByte(json, capability.dmxRange[1]) : 255,
      }))
    : []

function coarseChannel(
  { key, json, pixel }: CoarseChannel,
  offset: number,
  { fixture, physical }: Context,
): FixtureChannel {
  const label = json.name ?? key
  const context: CapabilityContext = {
    fixture,
    physical,
    channelKey: key,
    channelLabel: label,
    pixel,
  }
  const ranges = scaledCapabilities(json).flatMap(({ capability, from, to }) =>
    convertCapability(capability, from, to, context),
  )
  const defaultValue = defaultOf(json)
  // Hue and saturation are described as intensities, which they are not.
  const isColorSetting = /\b(hue|saturation|balancing)\b/i.test(label)
  return {
    offset,
    label,
    type: isColorSetting ? "custom" : typeOf(capabilitiesOf(json), ranges),
    ranges: isColorSetting
      ? ranges.map(({ from, to, label }) => ({ from, to, label }))
      : ranges,
    ...(defaultValue > 0 && { defaultValue }),
  }
}

const defaultOf = (json: OflChannel) => {
  if (typeof json.defaultValue === "string") {
    const percent = Number.parseFloat(json.defaultValue)
    return Number.isNaN(percent) ? 0 : Math.round((percent / 100) * 255)
  }
  return firstByte(json, json.defaultValue ?? 0)
}

const TYPES: Record<string, ChannelType> = {
  ColorPreset: "color",
  ColorTemperature: "color-temperature",
  ShutterStrobe: "strobe",
  StrobeSpeed: "strobe",
  StrobeDuration: "strobe",
  Pan: "pan",
  PanContinuous: "pan",
  Tilt: "tilt",
  TiltContinuous: "tilt",
  Zoom: "zoom",
  BeamAngle: "zoom",
  Iris: "iris",
  IrisEffect: "iris",
  Frost: "frost",
  FrostEffect: "frost",
  Focus: "focus",
  Prism: "prism",
  PrismRotation: "prism",
  PanTiltSpeed: "speed",
  EffectSpeed: "speed",
  Speed: "speed",
  Fog: "fog",
  FogOutput: "fog",
  Effect: "mode",
  Maintenance: "mode",
}

/** What the channel is mostly used for. */
function typeOf(
  capabilities: OflCapability[],
  ranges: ChannelRange[],
): ChannelType {
  const effects = ranges.flatMap(({ effect }) => effect ?? [])
  // A dimmer with a strobe at the end is a dimmer first.
  const emitter = effects.find((effect) => effect.kind === "emitter")
  if (emitter) return emitter.color
  if (effects.some(({ kind }) => kind === "dimmer")) return "intensity"

  const counts = new Map<ChannelType, number>()
  for (const { type } of capabilities) {
    if (type === "NoFunction") continue
    const channelType = type.startsWith("Wheel")
      ? wheelType(effects)
      : (TYPES[type] ?? "custom")
    counts.set(channelType, (counts.get(channelType) ?? 0) + 1)
  }
  const [most] = [...counts].sort(([, a], [, b]) => b - a)
  return most?.[0] ?? "custom"
}

const wheelType = (effects: ChannelEffect[]): ChannelType => {
  const kinds = new Set(effects.map(({ kind }) => kind))
  if (kinds.has("color") || kinds.has("color-cycle")) return "color"
  if (kinds.has("gobo")) return "gobo"
  if (kinds.has("gobo-spin")) return "gobo-rotation"
  if (kinds.has("prism")) return "prism"
  return "custom"
}
