import type { Span } from "@/lib/types"
import type { OflCapability } from "./schema"

// Values are written with their unit ("12Hz", "50%") or as a keyword ("fast").

const PERCENT: Record<string, number> = {
  off: 0,
  closed: 0,
  stop: 0,
  instant: 0,
  low: 1,
  dark: 1,
  slow: 1,
  narrow: 1,
  short: 1,
  small: 1,
  high: 100,
  bright: 100,
  fast: 100,
  wide: 100,
  open: 100,
  long: 100,
  "slow CW": 1,
  "fast CW": 100,
  "slow CCW": -1,
  "fast CCW": -100,
  "slow reverse": -1,
  "fast reverse": -100,
}

const KELVIN: Record<string, number> = {
  warm: 2700,
  CTO: 3200,
  default: 5600,
  cold: 7500,
  CTB: 8000,
}

interface Quantity {
  value: number
  unit: string
}

const read = (text: unknown): Quantity | null => {
  if (typeof text !== "string") return null
  if (text in PERCENT) return { value: PERCENT[text], unit: "%" }
  if (text in KELVIN) return { value: KELVIN[text], unit: "K" }
  const match = /^(-?\d+(?:\.\d+)?)\s*(.*)$/.exec(text)
  return match ? { value: Number(match[1]), unit: match[2] } : null
}

/** The start and end of a property, `undefined` when it is not given. */
function span(
  capability: OflCapability,
  property: string,
  convert: (quantity: Quantity) => number | null,
): Span | undefined {
  const fixed = read(capability[property])
  const start = fixed ?? read(capability[`${property}Start`])
  const end = fixed ?? read(capability[`${property}End`])
  if (!start || !end) return undefined
  const from = convert(start)
  const to = convert(end)
  return from === null || to === null ? undefined : [from, to]
}

/** 0 to 1. Lumens have no known maximum, so they are read as full. */
export const levelSpan = (capability: OflCapability, property: string) =>
  span(capability, property, ({ value, unit }) =>
    unit === "%" ? value / 100 : 1,
  )

/** Rates given as a percentage are relative to a fast strobe. */
const FAST_STROBE_HZ = 20

export const hertzSpan = (capability: OflCapability) =>
  span(capability, "speed", ({ value, unit }) => {
    const rate = Math.abs(value)
    if (unit === "Hz") return rate
    if (unit === "bpm") return rate / 60
    // "slow" is still a visible strobe.
    return rate === 0 ? 0 : 1 + (rate / 100) * (FAST_STROBE_HZ - 1)
  }) ??
  span(capability, "duration", ({ value, unit }) => {
    const seconds = unit === "ms" ? value / 1000 : unit === "s" ? value : null
    return seconds && seconds > 0 ? Math.min(25, 1 / seconds) : null
  })

const FAST_ROTATION_RPM = 60

export const rpmSpan = (capability: OflCapability) =>
  span(capability, "speed", ({ value, unit }) => {
    if (unit === "rpm") return value
    if (unit === "Hz") return value * 60
    return (value / 100) * FAST_ROTATION_RPM
  })

export const angleSpan = (capability: OflCapability, fullAngle: number) =>
  span(capability, "angle", ({ value, unit }) =>
    unit === "deg" ? value : (value / 100) * fullAngle,
  )

/** Percentages of an opening go from the narrowest beam to the widest. */
export const openingSpan = (capability: OflCapability, [narrow, wide]: Span) =>
  span(capability, "angle", ({ value, unit }) =>
    unit === "deg" ? value : narrow + (value / 100) * (wide - narrow),
  )

export const kelvinSpan = (capability: OflCapability) =>
  span(capability, "colorTemperature", ({ value, unit }) =>
    unit === "K" ? value : 5600 + (value / 100) * 2400,
  )

export const kelvinOf = (text: string | undefined) => {
  const quantity = read(text)
  return quantity?.unit === "K" ? quantity.value : null
}

/** Wheel slots are plain numbers; 1.5 is halfway between the first two. */
export const slotSpan = (capability: OflCapability): Span | undefined => {
  const fixed = capability.slotNumber
  const start = fixed ?? capability.slotNumberStart
  const end = fixed ?? capability.slotNumberEnd
  return typeof start === "number" && typeof end === "number"
    ? [start, end]
    : undefined
}
