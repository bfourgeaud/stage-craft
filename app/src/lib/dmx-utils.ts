import { rangesOf } from "./fixture-channels"
import type { ChannelType, DMXFixture, FixtureChannel } from "./types"

// Transforme [0, 255, 0, 128...] en { "1": 255, "3": 128 }
export const compressUniverse = (universe: Uint8Array) => {
  return universe.reduce(
    (acc, val, index) => {
      if (val > 0) acc[index] = val
      return acc
    },
    {} as Record<number, number>,
  )
}

// Transforme { "1": 255, "3": 128 } en [0, 255, 0, 128...]
export const decompressUniverse = (
  sparseUniverse: Record<number, number>,
): Uint8Array => {
  const universe = new Uint8Array(512)
  Object.entries(sparseUniverse).forEach(([index, value]) => {
    const idx = parseInt(index)
    if (idx >= 0 && idx < 512) {
      universe[idx] = value
    }
  })
  return universe
}

/**
 * First address with room for `size` channels. Without any, the first one that
 * is free: `overlappingFixtures` tells what is in the way.
 */
export const calculateNextChannel = (
  fixtures: DMXFixture[],
  size = 1,
): number => {
  const isFree = (channel: number) =>
    fixtures.every(
      (f) =>
        channel < f.startChannel || channel >= f.startChannel + f.channelCount,
    )
  let firstFree: number | null = null
  let run = 0
  for (let channel = 1; channel <= 512; channel++) {
    if (!isFree(channel)) {
      run = 0
      continue
    }
    firstFree ??= channel
    run++
    if (run === size) return channel - size + 1
  }
  return firstFree ?? 512
}

/** Fixtures that would answer to the same channels. */
export const overlappingFixtures = (
  fixtures: DMXFixture[],
  startChannel: number,
  size: number,
) =>
  fixtures.filter(
    (f) =>
      startChannel < f.startChannel + f.channelCount &&
      f.startChannel < startChannel + size,
  )

/** Last DMX channel to send. Without any patch, the whole universe. */
export const highestPatchedChannel = (fixtures: DMXFixture[] = []): number => {
  if (fixtures.length === 0) return 512
  return Math.min(
    512,
    Math.max(...fixtures.map((f) => f.startChannel + f.channelCount - 1)),
  )
}

/** A channel the light master dims, on the values that set a level. */
export interface MasterChannel {
  channel: number
  zero: number
  full: number
}

/**
 * What to turn down to dim a fixture: its dimmers, otherwise its colours.
 * Never both, or the light would go down twice.
 */
export const masterChannels = (fixture: DMXFixture): MasterChannel[] => {
  const levels = (
    channels: FixtureChannel[],
    ...kinds: ("dimmer" | "emitter")[]
  ): MasterChannel[] => {
    // Cyan, magenta and yellow filters: less of them is more light.
    const isFiltered = !channels.some(({ type }) => type === "red")
    return channels.flatMap((channel) => {
      if (isFiltered && FILTER_COLORS.has(channel.type)) return []
      const ranges = rangesOf(channel).flatMap(({ effect, from, to }) =>
        (effect?.kind === "dimmer" || effect?.kind === "emitter") &&
        kinds.includes(effect.kind) &&
        effect.level[0] !== effect.level[1]
          ? [{ from, to, isInverted: effect.level[0] > effect.level[1] }]
          : [],
      )
      if (ranges.length === 0) return []
      const widest = ranges.reduce((a, b) =>
        b.to - b.from > a.to - a.from ? b : a,
      )
      const { from, to, isInverted } = widest
      return [
        {
          channel: fixture.startChannel + channel.offset,
          zero: isInverted ? to : from,
          full: isInverted ? from : to,
        },
      ]
    })
  }

  const own = fixture.channels.filter((item) => item.type !== "group")
  const dimmers = levels(own, "dimmer")
  if (dimmers.length > 0) return dimmers

  const groups = fixture.channels.filter((item) => item.type === "group")
  return [own, ...groups.map(({ channels }) => channels)].flatMap(
    (channels) => {
      const dimmers = levels(channels, "dimmer")
      return dimmers.length > 0 ? dimmers : levels(channels, "emitter")
    },
  )
}

/** The channels that set a fixture to a level, from 0 to 1. */
export const fadeFixture = (fixture: DMXFixture, level: number) =>
  masterChannels(fixture).map(({ channel, zero, full }) => ({
    channel,
    value: Math.round(zero + (full - zero) * level),
  }))

const FILTER_COLORS = new Set<ChannelType>(["cyan", "magenta", "yellow"])
