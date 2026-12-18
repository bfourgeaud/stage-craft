import type { ChannelType } from "@/lib/types"

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** Channels that only had a name before the types below existed. */
const TYPES_BY_NAME: [RegExp, ChannelType][] = [
  [/^pan\s*fine$/i, "pan-fine"],
  [/^tilt\s*fine$/i, "tilt-fine"],
  [/\bfine$/i, "fine"],
  [/^gobo$/i, "gobo"],
  [/^gobo\s*rotation$/i, "gobo-rotation"],
  [/^prism$/i, "prism"],
  [/^focus$/i, "focus"],
  [/^speed$/i, "speed"],
]

const upgradeChannel = (channel: unknown): unknown => {
  if (!isObject(channel)) return channel
  if (channel.type === "group" && Array.isArray(channel.channels)) {
    return { ...channel, channels: channel.channels.map(upgradeChannel) }
  }
  if (channel.type !== "custom" || typeof channel.label !== "string") {
    return channel
  }
  const label = channel.label.trim()
  const type = TYPES_BY_NAME.find(([pattern]) => pattern.test(label))?.[1]
  return type ? { ...channel, type } : channel
}

/**
 * Brings a fixture, or its definition, from project version 4 to version 5:
 * "custom" channels whose name says what they do get a type of their own.
 * Values that make no sense are left for the schema to report.
 */
export const upgradeFixture = (fixture: unknown): unknown =>
  isObject(fixture) && Array.isArray(fixture.channels)
    ? { ...fixture, channels: fixture.channels.map(upgradeChannel) }
    : fixture
