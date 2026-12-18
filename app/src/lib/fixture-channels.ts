import type {
  ChannelCondition,
  ChannelEffect,
  ChannelRange,
  ChannelType,
  DMXFixture,
  FixtureChannel,
  FixtureChannelGroup,
} from "@/lib/types"
import { EMITTER_COLORS } from "@/lib/types"

const full = (label: string, effect: ChannelEffect): ChannelRange[] => [
  { from: 0, to: 255, label, effect },
]

/** Off at the bottom of the channel, then an effect: the most common layout. */
const offThen = (
  off: string,
  label: string,
  effect: ChannelEffect,
): ChannelRange[] => [
  { from: 0, to: 9, label: off },
  { from: 10, to: 255, label, effect },
]

/** What a channel described only by its type is taken to do. */
const USUAL_RANGES: Partial<Record<ChannelType, ChannelRange[]>> = {
  intensity: full("Intensity", { kind: "dimmer", level: [0, 1] }),
  ...Object.fromEntries(
    EMITTER_COLORS.map((color) => [
      color,
      full("Level", { kind: "emitter", color, level: [0, 1] }),
    ]),
  ),
  strobe: offThen("No strobe", "Strobe, slow to fast", {
    kind: "strobe",
    shape: "strobe",
    hz: [1, 20],
  }),
  pan: full("Pan", { kind: "pan", angle: [0, 540] }),
  tilt: full("Tilt", { kind: "tilt", angle: [0, 270] }),
  zoom: full("Narrow to wide", { kind: "zoom", angle: [10, 50] }),
  iris: full("Open to closed", { kind: "iris", open: [1, 0.05] }),
  frost: full("Frost", { kind: "frost", amount: [0, 1] }),
  gobo: offThen("Open", "Gobo", { kind: "gobo" }),
  "gobo-rotation": offThen("Stopped", "Gobo rotation, slow to fast", {
    kind: "gobo-spin",
    rpm: [1, 30],
  }),
  prism: offThen("No prism", "Prism", { kind: "prism" }),
}

const NO_RANGES: ChannelRange[] = []

export const rangesOf = (channel: FixtureChannel): ChannelRange[] =>
  channel.ranges ?? USUAL_RANGES[channel.type] ?? NO_RANGES

export const isConditionMet = (
  conditions: ChannelCondition[] | undefined,
  valueAt: (offset: number) => number,
) =>
  (conditions ?? []).every(
    ({ offset, from, to }) => valueAt(offset) >= from && valueAt(offset) <= to,
  )

/** The range a channel is in, given the values of its fixture. */
export function activeRange(
  channel: FixtureChannel,
  valueAt: (offset: number) => number,
): ChannelRange | undefined {
  const value = valueAt(channel.offset)
  return rangesOf(channel).find(
    ({ from, to, when }) =>
      value >= from && value <= to && isConditionMet(when, valueAt),
  )
}

/** Every channel of a fixture, those of its groups included. */
export const flatChannels = (
  channels: (FixtureChannel | FixtureChannelGroup)[],
): FixtureChannel[] =>
  channels.flatMap((item) => (item.type === "group" ? item.channels : [item]))

export const hasEffect = (
  channel: FixtureChannel,
  ...kinds: ChannelEffect["kind"][]
) =>
  rangesOf(channel).some(({ effect }) => effect && kinds.includes(effect.kind))

export const fixtureHasEffect = (
  fixture: Pick<DMXFixture, "channels">,
  ...kinds: ChannelEffect["kind"][]
) =>
  flatChannels(fixture.channels).some((channel) => hasEffect(channel, ...kinds))

/** Opening of the beam when nothing says it. */
export const DEFAULT_BEAM_ANGLE = 25

/**
 * The values that simply light a fixture: everything at full, shutters open,
 * no strobe, program or wheel. Pan and tilt are left out, they stay in place.
 */
export function lightUpValues(
  fixture: Pick<DMXFixture, "channels">,
): { offset: number; value: number }[] {
  return flatChannels(fixture.channels)
    .filter((channel) => !isPosition(channel))
    .map((channel) => ({ offset: channel.offset, value: lightUp(channel) }))
}

/** Channels that aim the light: switching the light off must not move it. */
export const isPosition = ({ type }: FixtureChannel) =>
  type === "pan" ||
  type === "pan-fine" ||
  type === "tilt" ||
  type === "tilt-fine"

function lightUp(channel: FixtureChannel): number {
  const ranges = rangesOf(channel).filter(({ when }) => !when)
  // The end of the range, or its start for a level written from full to zero.
  const brightest = ({ effect, from, to }: ChannelRange) =>
    effect && "level" in effect && effect.level[0] > effect.level[1] ? from : to

  // A colour filter in front of a lamp takes light away.
  if (!isSubtractive(channel)) {
    const level = ranges.find(
      ({ effect }) => effect?.kind === "dimmer" || effect?.kind === "emitter",
    )
    if (level) return brightest(level)
  }
  const open = ranges.find(
    ({ effect }) => effect?.kind === "shutter" && effect.open,
  )
  if (open) return open.from
  return channel.defaultValue ?? 0
}

const isSubtractive = ({ type }: FixtureChannel) =>
  type === "cyan" || type === "magenta" || type === "yellow"
