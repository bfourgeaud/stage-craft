import { readMatrix, repeatedKeys, type Matrix } from "./matrix"
import type { OflCapability, OflChannel, OflFixture, OflMode } from "./schema"

export type CoarseChannel = {
  kind: "coarse"
  key: string
  /** Pixel, or group of pixels, the channel belongs to. */
  pixel?: string
  json: OflChannel
}

/** A channel of the library, once the pixels of a matrix are filled in. */
export type ResolvedChannel =
  | CoarseChannel
  /** `level`: 1 for the second byte of the value, 2 for the third. */
  | { kind: "fine"; coarse: string; level: number; pixel?: string }
  /** Does the job of another channel, depending on the value of `trigger`. */
  | { kind: "switching"; trigger: string; pixel?: string }

export interface ResolvedMode {
  matrix: Matrix | null
  /** Key of each DMX channel, in order. `null` for one that is not used. */
  keys: (string | null)[]
  channels: Map<string, ResolvedChannel>
}

export const PIXEL = "$pixelKey"

export const capabilitiesOf = (json: OflChannel): OflCapability[] =>
  json.capabilities ?? (json.capability ? [json.capability] : [])

export function resolveMode(fixture: OflFixture, mode: OflMode): ResolvedMode {
  const matrix = fixture.matrix ? readMatrix(fixture.matrix) : null
  return {
    matrix,
    channels: resolveChannels(fixture, matrix),
    keys: mode.channels.flatMap((item) =>
      item === null || typeof item === "string"
        ? [item]
        : insertedKeys(item, repeatedKeys(matrix, item.repeatFor)),
    ),
  }
}

function insertedKeys(
  insert: {
    channelOrder: "perPixel" | "perChannel"
    templateChannels: (string | null)[]
  },
  pixels: string[],
): (string | null)[] {
  const fill = (template: string | null, pixel: string) =>
    template === null ? null : template.replaceAll(PIXEL, pixel)
  return insert.channelOrder === "perPixel"
    ? pixels.flatMap((pixel) =>
        insert.templateChannels.map((template) => fill(template, pixel)),
      )
    : insert.templateChannels.flatMap((template) =>
        pixels.map((pixel) => fill(template, pixel)),
      )
}

function resolveChannels(
  fixture: OflFixture,
  matrix: Matrix | null,
): ResolvedMode["channels"] {
  const channels: ResolvedMode["channels"] = new Map()
  const add = (key: string, json: OflChannel, pixel?: string) => {
    channels.set(key, { kind: "coarse", key, json, pixel })
    json.fineChannelAliases?.forEach((alias, index) =>
      channels.set(alias, {
        kind: "fine",
        coarse: key,
        level: index + 1,
        pixel,
      }),
    )
    for (const { switchChannels } of capabilitiesOf(json)) {
      for (const alias of Object.keys(switchChannels ?? {})) {
        channels.set(alias, { kind: "switching", trigger: key, pixel })
      }
    }
  }

  const pixels = matrix ? [...matrix.pixels, ...matrix.groups.keys()] : []
  for (const [key, json] of Object.entries(fixture.templateChannels ?? {})) {
    const text = JSON.stringify(json)
    for (const pixel of pixels) {
      // Names, aliases and switched channels all carry the pixel.
      const escaped = JSON.stringify(pixel).slice(1, -1)
      add(
        key.replaceAll(PIXEL, pixel),
        JSON.parse(text.replaceAll(PIXEL, escaped)) as OflChannel,
        pixel,
      )
    }
  }
  // A channel may replace that of one pixel: it still belongs to the pixel.
  for (const [key, json] of Object.entries(fixture.availableChannels ?? {})) {
    add(key, json, channels.get(key)?.pixel)
  }
  return channels
}
