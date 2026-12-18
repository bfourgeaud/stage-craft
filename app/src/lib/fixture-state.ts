import {
  activeRange,
  DEFAULT_BEAM_ANGLE,
  fixtureHasEffect,
  hasEffect,
  rangesOf,
} from "@/lib/fixture-channels"
import {
  averageColor,
  EMITTER_LIGHT,
  hexToLight,
  kelvinToLight,
  mixLight,
  type Light,
} from "@/lib/light-color"
import type {
  ChannelEffect,
  DMXFixture,
  EmitterColor,
  FixtureChannel,
  Span,
  StrobeShape,
} from "@/lib/types"

/** What one lamp of a fixture shows for the DMX values sent to it. */
export interface LampState {
  /** Linear light, 0 to 1 for each of red, green and blue. */
  light: Light
  strobe: { shape: StrobeShape; hz: number } | null
  /** Degrees from the centre of the movement. `null` for a lamp that cannot. */
  pan: number | null
  /** Degrees from the middle: 0 is straight down. */
  tilt: number | null
  panRpm: number
  tiltRpm: number
  /** Opening of the beam, in degrees. */
  beamAngle: number
  /** 0 for a sharp edge, 1 for full frost. */
  frost: number
  /** A pattern in the beam, turning at `rpm`. */
  gobo: { rpm: number } | null
  prism: boolean
  /** Colours passing one after the other. */
  cycle: { colors: Light[]; rpm: number } | null
}

export interface FixtureState {
  lamps: LampState[]
  /** Built-in program in progress, which cannot be shown. */
  program: string | null
}

const DEFAULT_STROBE_HZ = 10
const DEFAULT_LAMP_KELVIN = 3200
const DARK: Light = [0, 0, 0]

const at = ([from, to]: Span, position: number) => from + (to - from) * position

interface ActiveEffect {
  channel: FixtureChannel
  effect: ChannelEffect
  label: string
  /** 0 to 1 in the range. */
  position: number
}

/** Coarse channels with a fine one next to them: a head turns by 2° without it. */
const FINE_TYPES = { pan: "pan-fine", tilt: "tilt-fine" } as const

function activeEffects(
  channels: FixtureChannel[],
  valueAt: (offset: number) => number,
): ActiveEffect[] {
  return channels.flatMap((channel) => {
    const range = activeRange(channel, valueAt)
    if (!range?.effect) return []
    const fineType = FINE_TYPES[channel.type as keyof typeof FINE_TYPES]
    const fine =
      fineType &&
      channels.find((c) => c.type === fineType && c.offset > channel.offset)
    const value =
      valueAt(channel.offset) + (fine ? valueAt(fine.offset) / 256 : 0)
    const length = range.to - range.from
    return [
      {
        channel,
        effect: range.effect,
        label: range.label,
        position: length > 0 ? Math.min(1, (value - range.from) / length) : 0,
      },
    ]
  })
}

/** `output`: the 512 values on the DMX line. */
export function fixtureState(
  fixture: DMXFixture,
  output: Uint8Array,
): FixtureState {
  const valueAt = (offset: number) =>
    output[fixture.startChannel + offset - 1] ?? 0

  const own = fixture.channels.filter((c) => c.type !== "group")
  const groups = fixture.channels.filter((c) => c.type === "group")
  const ownEffects = activeEffects(own, valueAt)

  const program = (effects: ActiveEffect[]) =>
    effects.find(({ effect }) => effect.kind === "program")?.label

  if (groups.length === 0) {
    return {
      lamps: [lampState(fixture, [{ channels: own, effects: ownEffects }])],
      program: program(ownEffects) ?? null,
    }
  }

  let running = program(ownEffects)
  const lamps = groups.flatMap((group) => {
    const effects = activeEffects(group.channels, valueAt)
    running ??= program(effects)
    const state = lampState(fixture, [
      { channels: own, effects: ownEffects },
      { channels: group.channels, effects },
    ])
    return Array.from({ length: group.instances }, () => state)
  })
  return { lamps, program: running ?? null }
}

interface Level {
  channels: FixtureChannel[]
  effects: ActiveEffect[]
}

/** `levels`: the channels of the whole fixture, then those of the lamp. */
function lampState(fixture: DMXFixture, levels: Level[]): LampState {
  const channels = levels.flatMap((level) => level.channels)
  const effects = levels.flatMap((level) => level.effects)

  const find = <K extends ChannelEffect["kind"]>(kind: K) =>
    // The channels of the lamp itself come last and win.
    effects.findLast((e) => e.effect.kind === kind) as
      | (ActiveEffect & { effect: Extract<ChannelEffect, { kind: K }> })
      | undefined

  // A master dimmer and that of the lamp multiply. Two dimmers at the same
  // level drive two light sources: the brightest is seen.
  const dimmer = levels.reduce((total, { effects }) => {
    const dimmers = effects.flatMap(({ effect, position }) =>
      effect.kind === "dimmer" ? [at(effect.level, position)] : [],
    )
    return dimmers.length > 0 ? total * Math.max(...dimmers) : total
  }, 1)

  const isShut = effects.some(
    ({ effect }) => effect.kind === "shutter" && !effect.open,
  )
  // A fog machine or a dimmer-less relay has no light to show.
  const isLight = channels.some((channel) =>
    hasEffect(channel, "dimmer", "emitter", "color", "shutter", "strobe"),
  )

  const color =
    isLight && !isShut ? lampColor(fixture, channels, effects) : DARK
  const scale = Math.min(1, Math.max(0, dimmer))

  const strobe = find("strobe")
  const strobeSpeed = find("strobe-speed")
  const zoom = find("zoom")
  const iris = find("iris")
  const frost = find("frost")
  const gobo = find("gobo")
  const goboSpin = find("gobo-spin")
  const cycle = find("color-cycle")
  const beamAngle = zoom
    ? at(zoom.effect.angle, zoom.position)
    : (fixture.physical?.beamAngle ?? DEFAULT_BEAM_ANGLE)

  return {
    light: [color[0] * scale, color[1] * scale, color[2] * scale],
    strobe: strobe
      ? {
          shape: strobe.effect.shape,
          hz: Math.max(
            0,
            strobe.effect.hz
              ? at(strobe.effect.hz, strobe.position)
              : strobeSpeed
                ? at(strobeSpeed.effect.hz, strobeSpeed.position)
                : DEFAULT_STROBE_HZ,
          ),
        }
      : null,
    pan: angleFromCenter(channels, find("pan")),
    tilt: angleFromCenter(channels, find("tilt")),
    panRpm: spin(find("pan-spin")),
    tiltRpm: spin(find("tilt-spin")),
    beamAngle:
      beamAngle *
      (iris ? Math.max(0.05, at(iris.effect.open, iris.position)) : 1),
    frost: frost ? at(frost.effect.amount, frost.position) : 0,
    gobo: gobo
      ? {
          rpm: gobo.effect.rpm
            ? at(gobo.effect.rpm, gobo.position)
            : spin(goboSpin),
        }
      : null,
    prism: find("prism") !== undefined,
    cycle: cycle
      ? {
          colors: cycle.effect.colors.map((hex) =>
            scaleLight(hexToLight(hex), isShut ? 0 : scale),
          ),
          rpm: at(cycle.effect.rpm, cycle.position),
        }
      : null,
  }
}

const scaleLight = (light: Light, scale: number): Light => [
  light[0] * scale,
  light[1] * scale,
  light[2] * scale,
]

const spin = (active?: { effect: { rpm: Span }; position: number }) =>
  active ? at(active.effect.rpm, active.position) : 0

function angleFromCenter(
  channels: FixtureChannel[],
  active?: ActiveEffect & { effect: { angle: Span } },
): number | null {
  if (!active) return null
  // The centre of the whole movement, which may be split into several ranges.
  const angles = channels
    .filter((channel) => channel === active.channel)
    .flatMap(rangesOf)
    .flatMap(({ effect }) =>
      effect?.kind === active.effect.kind && "angle" in effect
        ? effect.angle
        : [],
    )
  const center = (Math.min(...angles) + Math.max(...angles)) / 2
  return at(active.effect.angle, active.position) - center
}

function lampColor(
  fixture: DMXFixture,
  channels: FixtureChannel[],
  effects: ActiveEffect[],
): Light {
  const mixes = (color: EmitterColor) =>
    channels.some((channel) =>
      rangesOf(channel).some(
        ({ effect }) => effect?.kind === "emitter" && effect.color === color,
      ),
    )
  const isFilterColor = (color: EmitterColor) =>
    color === "cyan" || color === "magenta" || color === "yellow"
  // Cyan, magenta and yellow alone are filters in front of a white lamp; next
  // to red, green or blue, they are LEDs like the others.
  const isSubtractive =
    mixes("cyan") && mixes("magenta") && mixes("yellow") && !mixes("red")

  const temperature = effects.findLast(
    ({ effect }) => effect.kind === "color-temperature",
  )
  const lamp = kelvinToLight(
    temperature?.effect.kind === "color-temperature"
      ? at(temperature.effect.kelvin, temperature.position)
      : (fixture.physical?.lampKelvin ?? DEFAULT_LAMP_KELVIN),
  )

  const levels: Partial<Record<EmitterColor, number>> = {}
  for (const { effect, position } of effects) {
    if (effect.kind !== "emitter") continue
    levels[effect.color] = Math.max(
      levels[effect.color] ?? 0,
      at(effect.level, position),
    )
  }

  const hasEmitters = channels.some((channel) =>
    rangesOf(channel).some(
      ({ effect }) =>
        effect?.kind === "emitter" &&
        !(isSubtractive && isFilterColor(effect.color)),
    ),
  )
  let light: Light = hasEmitters
    ? mixLight(
        Object.entries(levels).map(([color, level]) => [
          EMITTER_LIGHT[color as EmitterColor],
          level,
        ]),
      )
    : lamp

  for (const { effect, position } of effects) {
    if (effect.kind !== "color") continue
    const start = averageColor(effect.colors)
    const end = effect.colorsEnd ? averageColor(effect.colorsEnd) : start
    const color = start.map(
      (value, i) => value + (end[i] - value) * position,
    ) as Light
    light = effect.filter
      ? (light.map((value, i) => value * color[i]) as Light)
      : color
  }

  if (isSubtractive) {
    light = [
      light[0] * (1 - (levels.cyan ?? 0)),
      light[1] * (1 - (levels.magenta ?? 0)),
      light[2] * (1 - (levels.yellow ?? 0)),
    ]
  }
  return light
}

/** A head that can be turned from the desk: it is not aimed by hand. */
export const isMovingHead = (fixture: Pick<DMXFixture, "channels">) =>
  fixtureHasEffect(fixture, "pan", "tilt", "pan-spin", "tilt-spin")
