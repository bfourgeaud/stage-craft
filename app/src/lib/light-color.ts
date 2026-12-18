import type { EmitterColor } from "@/lib/types"

/**
 * Red, green and blue as amounts of light (linear), 0 to 1. Lights add up in
 * these values; a screen needs them encoded (`toScreen`).
 */
export type Light = [red: number, green: number, blue: number]

const GAMMA = 2.2

export const toScreen = (value: number) =>
  Math.round(255 * Math.pow(Math.min(1, Math.max(0, value)), 1 / GAMMA))

const fromScreen = (value: number) => Math.pow(value / 255, GAMMA)

export const hexToLight = (hex: string): Light => {
  const value = Number.parseInt(hex.replace("#", ""), 16)
  if (Number.isNaN(value)) return [1, 1, 1]
  return [
    fromScreen((value >> 16) & 255),
    fromScreen((value >> 8) & 255),
    fromScreen(value & 255),
  ]
}

/** Colour of a lamp at this temperature: orange when warm, bluish when cold. */
export const kelvinToLight = (kelvin: number): Light => {
  // Tanner Helland's approximation, which gives screen values.
  const t = Math.min(20000, Math.max(1000, kelvin)) / 100
  const clamp = (value: number) => Math.min(255, Math.max(0, value))
  const red = t <= 66 ? 255 : 329.7 * Math.pow(t - 60, -0.1332)
  const green =
    t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * Math.pow(t - 60, -0.0755)
  const blue = t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04
  return [
    fromScreen(clamp(red)),
    fromScreen(clamp(green)),
    fromScreen(clamp(blue)),
  ]
}

/** Light of each LED colour at full. */
export const EMITTER_LIGHT: Record<EmitterColor, Light> = {
  red: [1, 0, 0],
  green: [0, 1, 0],
  blue: [0, 0, 1],
  white: [1, 1, 1],
  "warm-white": kelvinToLight(2900),
  "cold-white": kelvinToLight(7500),
  amber: [1, 0.35, 0],
  // Hardly visible by itself.
  uv: [0.12, 0, 0.45],
  lime: [0.5, 1, 0.05],
  indigo: [0.12, 0, 1],
  cyan: [0, 1, 1],
  magenta: [1, 0, 1],
  yellow: [1, 0.85, 0],
}

/** Adds lights up. Past the maximum, the hue is kept rather than clipped. */
export const mixLight = (parts: [Light, number][]): Light => {
  const sum: Light = [0, 0, 0]
  for (const [light, level] of parts) {
    sum[0] += light[0] * level
    sum[1] += light[1] * level
    sum[2] += light[2] * level
  }
  const max = Math.max(1, ...sum)
  return [sum[0] / max, sum[1] / max, sum[2] / max]
}

export const averageColor = (colors: string[]): Light => {
  if (colors.length === 0) return [1, 1, 1]
  const sum = colors
    .map(hexToLight)
    .reduce<Light>(
      (total, light) => [
        total[0] + light[0],
        total[1] + light[1],
        total[2] + light[2],
      ],
      [0, 0, 0],
    )
  return [
    sum[0] / colors.length,
    sum[1] / colors.length,
    sum[2] / colors.length,
  ]
}
