import type { LampState } from "@/lib/fixture-state"
import type { Light } from "@/lib/light-color"
import type { StrobeShape } from "@/lib/types"

/**
 * What changes in a lamp while its DMX values do not: the flashes, the turns,
 * and a head on its way to the position it was given.
 */
export interface LampMotion {
  pan: number
  tilt: number
  /** In turns of the effect: 1.5 is the middle of the second one. */
  strobe: number
  gobo: number
  cycle: number
}

/** Usual speed of a moving head, in degrees per second. */
const PAN_SPEED = 240
const TILT_SPEED = 180

export const startMotion = (lamp: LampState): LampMotion => ({
  pan: lamp.pan ?? 0,
  tilt: lamp.tilt ?? 0,
  strobe: 0,
  gobo: 0,
  cycle: 0,
})

const towards = (current: number, target: number, step: number) =>
  Math.abs(target - current) <= step
    ? target
    : current + Math.sign(target - current) * step

/** Moves `motion` by `seconds`. */
export function advance(
  motion: LampMotion,
  lamp: LampState,
  seconds: number,
): void {
  const turn = (rpm: number) => (rpm / 60) * seconds
  motion.pan =
    lamp.panRpm !== 0
      ? motion.pan + turn(lamp.panRpm) * 360
      : towards(motion.pan, lamp.pan ?? 0, PAN_SPEED * seconds)
  motion.tilt =
    lamp.tiltRpm !== 0
      ? motion.tilt + turn(lamp.tiltRpm) * 360
      : towards(motion.tilt, lamp.tilt ?? 0, TILT_SPEED * seconds)
  // Every flash starts with light when the strobe comes on.
  motion.strobe = lamp.strobe ? motion.strobe + lamp.strobe.hz * seconds : 0
  motion.gobo += turn(lamp.gobo?.rpm ?? 0)
  motion.cycle = lamp.cycle ? motion.cycle + turn(lamp.cycle.rpm) : 0
}

/** The lamp has something to show at the next frame, with the same DMX. */
export const isMoving = (motion: LampMotion, lamp: LampState) =>
  (lamp.strobe !== null && lamp.strobe.hz > 0) ||
  lamp.panRpm !== 0 ||
  lamp.tiltRpm !== 0 ||
  (lamp.gobo?.rpm ?? 0) !== 0 ||
  (lamp.cycle?.rpm ?? 0) !== 0 ||
  motion.pan !== (lamp.pan ?? 0) ||
  motion.tilt !== (lamp.tilt ?? 0)

/** Longer than a real flash: a screen has too few images for a short one. */
const FLASH = 0.35

/** Part of the light a strobe lets through, 0 to 1. */
export function strobeLevel(shape: StrobeShape, turns: number): number {
  const phase = turns - Math.floor(turns)
  switch (shape) {
    case "strobe":
      return phase < FLASH ? 1 : 0
    case "pulse":
      return (1 + Math.cos(2 * Math.PI * phase)) / 2
    case "ramp-up":
      return phase
    case "ramp-down":
      return 1 - phase
    case "ramp":
      return 1 - Math.abs(2 * phase - 1)
    case "random": {
      // Any number that looks random, but is the same during the whole flash.
      const noise = Math.sin(Math.floor(turns) * 12.9898) * 43758.5453
      return phase < FLASH && noise - Math.floor(noise) > 0.45 ? 1 : 0
    }
  }
}

/** `steady`: for people who asked their system for less motion. */
export function currentLight(
  lamp: LampState,
  motion: LampMotion,
  steady = false,
): Light {
  let light = lamp.light
  if (lamp.cycle && lamp.cycle.colors.length > 0) {
    const { colors } = lamp.cycle
    const turn = steady ? 0 : motion.cycle - Math.floor(motion.cycle)
    light = colors[Math.floor(turn * colors.length) % colors.length]
  }
  const level = !lamp.strobe
    ? 1
    : steady
      ? 0.5
      : strobeLevel(lamp.strobe.shape, motion.strobe)
  return [light[0] * level, light[1] * level, light[2] * level]
}
