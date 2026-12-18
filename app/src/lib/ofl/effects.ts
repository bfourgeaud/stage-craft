import { kelvinToLight, toScreen } from "@/lib/light-color"
import type {
  ChannelEffect,
  ChannelRange,
  EmitterColor,
  Span,
  StrobeShape,
} from "@/lib/types"
import { PIXEL } from "./resolve"
import type { OflCapability, OflFixture, OflMode, OflWheelSlot } from "./schema"
import {
  angleSpan,
  hertzSpan,
  kelvinOf,
  kelvinSpan,
  levelSpan,
  openingSpan,
  rpmSpan,
  slotSpan,
} from "./units"

export interface Physical {
  beamAngle: Span
  lampKelvin?: number
  panMax: number
  tiltMax: number
}

export function readPhysical(fixture: OflFixture, mode: OflMode): Physical {
  const physical = { ...fixture.physical, ...mode.physical }
  const degrees = (value: unknown, usual: number) =>
    typeof value === "number" && value > 0 ? value : usual
  const [narrow, wide] = physical.lens?.degreesMinMax ?? [0, 0]
  return {
    // Some fixtures say 0 when it is unknown.
    beamAngle: wide > 0 ? [narrow || wide, wide] : [25, 25],
    lampKelvin: physical.bulb?.colorTemperature,
    panMax: degrees(physical.focus?.panMax, 540),
    tiltMax: degrees(physical.focus?.tiltMax, 270),
  }
}

export interface CapabilityContext {
  fixture: OflFixture
  physical: Physical
  channelKey: string
  channelLabel: string
  pixel?: string
}

/** What a capability does, on the DMX values `from` to `to`. */
export function convertCapability(
  capability: OflCapability,
  from: number,
  to: number,
  context: CapabilityContext,
): ChannelRange[] {
  if (capability.type.startsWith("Wheel")) {
    return wheelRanges(capability, from, to, context)
  }
  return [
    range(
      from,
      to,
      labelOf(capability, context.channelLabel),
      effectOf(capability, context.physical),
    ),
  ]
}

const range = (
  from: number,
  to: number,
  label: string,
  effect?: ChannelEffect,
): ChannelRange => ({ from, to, label, ...(effect && { effect }) })

const EMITTERS: Record<string, EmitterColor> = {
  Red: "red",
  Green: "green",
  Blue: "blue",
  Cyan: "cyan",
  Magenta: "magenta",
  Yellow: "yellow",
  Amber: "amber",
  White: "white",
  "Warm White": "warm-white",
  "Cold White": "cold-white",
  UV: "uv",
  Lime: "lime",
  Indigo: "indigo",
}

const STROBES: Record<string, StrobeShape> = {
  Strobe: "strobe",
  Pulse: "pulse",
  RampUp: "ramp-up",
  RampDown: "ramp-down",
  RampUpDown: "ramp",
  Lightning: "random",
  Spikes: "random",
  Burst: "random",
}

function effectOf(
  capability: OflCapability,
  physical: Physical,
): ChannelEffect | undefined {
  const level = (): Span => levelSpan(capability, "brightness") ?? [0, 1]

  switch (capability.type) {
    case "Intensity":
      return { kind: "dimmer", level: level() }
    case "ColorIntensity": {
      const color = EMITTERS[String(capability.color)]
      return color && { kind: "emitter", color, level: level() }
    }
    case "ShutterStrobe": {
      const effect = String(capability.shutterEffect)
      if (effect === "Open") return { kind: "shutter", open: true }
      if (effect === "Closed") return { kind: "shutter", open: false }
      const hz = hertzSpan(capability)
      const shape = capability.randomTiming
        ? "random"
        : (STROBES[effect] ?? "strobe")
      return { kind: "strobe", shape, ...(hz && { hz }) }
    }
    case "StrobeSpeed": {
      const hz = hertzSpan(capability)
      return hz && { kind: "strobe-speed", hz }
    }
    case "ColorPreset":
      return presetEffect(capability)
    case "ColorTemperature": {
      const kelvin = kelvinSpan(capability)
      return kelvin && { kind: "color-temperature", kelvin }
    }
    case "Pan":
      return {
        kind: "pan",
        angle: angleSpan(capability, physical.panMax) ?? [0, physical.panMax],
      }
    case "Tilt":
      return {
        kind: "tilt",
        angle: angleSpan(capability, physical.tiltMax) ?? [0, physical.tiltMax],
      }
    case "PanContinuous":
    case "TiltContinuous": {
      const rpm = rpmSpan(capability)
      const kind =
        capability.type === "PanContinuous" ? "pan-spin" : "tilt-spin"
      return rpm && { kind, rpm }
    }
    case "Zoom":
    case "BeamAngle": {
      const angle = openingSpan(capability, physical.beamAngle)
      return angle && { kind: "zoom", angle }
    }
    case "Iris": {
      const open = levelSpan(capability, "openPercent")
      return open && { kind: "iris", open }
    }
    case "Frost":
      return {
        kind: "frost",
        amount: levelSpan(capability, "frostIntensity") ?? [0, 1],
      }
    case "Prism":
      return { kind: "prism" }
    case "Effect":
      return { kind: "program" }
    default:
      return undefined
  }
}

function presetEffect(capability: OflCapability): ChannelEffect | undefined {
  const colors = capability.colors ?? capability.colorsStart
  const { colorsEnd } = capability
  if (isColors(colors)) {
    return {
      kind: "color",
      colors,
      ...(isColors(colorsEnd) && { colorsEnd }),
    }
  }
  const kelvin = kelvinSpan(capability)
  if (kelvin) {
    return {
      kind: "color",
      colors: [kelvinHex(kelvin[0])],
      colorsEnd: [kelvinHex(kelvin[1])],
    }
  }
  // A colour only named in a comment.
  return undefined
}

const isColors = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((color) => typeof color === "string")

const kelvinHex = (kelvin: number) =>
  `#${kelvinToLight(kelvin)
    .map((value) => toScreen(value).toString(16).padStart(2, "0"))
    .join("")}`

function wheelRanges(
  capability: OflCapability,
  from: number,
  to: number,
  context: CapabilityContext,
): ChannelRange[] {
  const slots = slotsOf(capability, context)
  const rpm = rpmSpan(capability)
  const numbers = slotSpan(capability)

  if (!numbers) {
    const label = labelOf(capability, context.channelLabel)
    return [range(from, to, label, rpm && turnEffect(capability, slots, rpm))]
  }

  const slotRange = (start: number, end: number, number: number) => {
    const near = [...new Set([Math.floor(number), Math.ceil(number)])].flatMap(
      (n) => slots[(n - 1) % slots.length] ?? [],
    )
    const names = near.map(({ name, type }) => name ?? type).join(" / ")
    return range(
      start,
      end,
      capability.comment ?? (names || `Slot ${number}`),
      slotEffect(near, rpm),
    )
  }

  const [first, last] = numbers
  if (first === last || slots.length === 0) return [slotRange(from, to, first)]

  // The wheel turns along the range: one part for each slot it shows.
  const steps = Math.min(Math.floor(Math.abs(last - first)) + 1, to - from + 1)
  const width = (to - from + 1) / steps
  return Array.from({ length: steps }, (_, i) =>
    slotRange(
      from + Math.round(i * width),
      from + Math.round((i + 1) * width) - 1,
      first + i * Math.sign(last - first),
    ),
  )
}

/** The wheel is named by the capability, or after its channel. */
function slotsOf(
  { wheel }: OflCapability,
  { fixture, channelKey, pixel }: CapabilityContext,
): OflWheelSlot[] {
  const name = String(Array.isArray(wheel) ? wheel[0] : (wheel ?? channelKey))
  // The wheels of the pixels share that of their template.
  const template = pixel && name.replaceAll(pixel, PIXEL)
  const found =
    fixture.wheels?.[name] ?? (template && fixture.wheels?.[template])
  return found ? found.slots : []
}

function turnEffect(
  { type }: OflCapability,
  slots: OflWheelSlot[],
  rpm: Span,
): ChannelEffect | undefined {
  const hasGobos = slots.some(isGobo)
  if (type === "WheelRotation") {
    const colors = slots.flatMap((slot) => slotColors(slot) ?? [])
    if (slots.some((slot) => slot.type === "Color") && colors.length > 0) {
      return { kind: "color-cycle", colors, rpm }
    }
    return hasGobos ? { kind: "gobo", rpm } : undefined
  }
  return !hasGobos && slots.some(isPrism)
    ? undefined
    : { kind: "gobo-spin", rpm }
}

const isGobo = ({ type }: OflWheelSlot) =>
  type === "Gobo" || type === "AnimationGoboStart"
const isPrism = ({ type }: OflWheelSlot) => type === "Prism"

const slotColors = (slot: OflWheelSlot): string[] | undefined => {
  if (slot.type === "Open") return ["#ffffff"]
  if (slot.type !== "Color") return undefined
  if (slot.colors) return slot.colors
  const kelvin = kelvinOf(slot.colorTemperature)
  return kelvin === null ? undefined : [kelvinHex(kelvin)]
}

function slotEffect(
  slots: OflWheelSlot[],
  rpm: Span | undefined,
): ChannelEffect | undefined {
  if (slots.some(isGobo)) return { kind: "gobo", ...(rpm && { rpm }) }
  if (slots.some(isPrism)) return { kind: "prism" }
  if (slots.some(({ type }) => type === "Closed")) {
    return { kind: "shutter", open: false }
  }
  if (slots.some(({ type }) => type === "Color")) {
    const colors = slots.flatMap((slot) => slotColors(slot) ?? [])
    if (colors.length > 0) return { kind: "color", colors, filter: true }
  }
  return undefined
}

const MEASURED = [
  "speed",
  "duration",
  "angle",
  "colorTemperature",
  "openPercent",
  "frostIntensity",
]

/** What the app shows next to a slider while the channel is in this range. */
function labelOf(capability: OflCapability, channelLabel: string): string {
  const text = (property: string) => {
    const value = capability[property]
    return typeof value === "string" ? value : undefined
  }
  // "Strobe (1Hz to 20Hz)"
  const measure = MEASURED.map((property) => {
    const start = text(`${property}Start`)
    const end = text(`${property}End`)
    return text(property) ?? (start && end ? `${start} to ${end}` : undefined)
  }).find(Boolean)

  const { type, comment } = capability
  const name =
    text("effectName") ??
    text("effectPreset") ??
    comment ??
    text("shutterEffect") ??
    (type === "NoFunction" ? "No function" : undefined) ??
    (type === "Maintenance" ? "Maintenance" : undefined) ??
    channelLabel
  return measure ? `${name} (${measure})` : name
}
