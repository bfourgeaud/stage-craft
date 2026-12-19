import { DmxOutputReader } from "@/lib/dmx-output"
import { fixtureState, type FixtureState } from "@/lib/fixture-state"
import {
  advance,
  currentLight,
  isMoving,
  startMotion,
  type LampMotion,
} from "@/lib/lamp-motion"
import { fixtureHasEffect } from "@/lib/fixture-channels"
import type { StageFrame } from "@/lib/stage-frame"
import {
  beamOf,
  fixtureIconSize,
  lampLayout,
  hasSeparateLamps,
  lampRays,
  positionOf,
} from "@/lib/stage-light"
import {
  StageRenderer,
  type DrawnLamp,
  type DrawnOutline,
  type LightPlane,
} from "@/lib/stage-render"
import type { DMXFixture } from "@/lib/types"
import { cn } from "@/lib/utils"
import { useEffect, useRef } from "react"

/** After a pause (window hidden), what moves goes on from where it was. */
const MAX_STEP_S = 0.1
const MAX_PIXEL_RATIO = 2

/** Name of the built-in program each fixture plays, by fixture id. */
export type RunningPrograms = Record<string, string>

interface StageLightsProps {
  fixtures: DMXFixture[]
  /** In the shape of the view. */
  frame: StageFrame
  plane: LightPlane
  /** The edge of its beams is drawn even when it is dark. */
  selectedFixtureId?: string
  onProgramsChange?: (programs: RunningPrograms) => void
  className?: string
}

/**
 * The light of the fixtures on the stage, from the values on the DMX line.
 * Transparent, to put over the fixtures.
 */
export function StageLights({
  fixtures,
  frame,
  plane,
  selectedFixtureId,
  onProgramsChange,
  className,
}: StageLightsProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const latest = useRef({
    fixtures,
    frame,
    plane,
    selectedFixtureId,
    onProgramsChange,
  })
  // Before the next frame is drawn, without restarting the loop.
  useEffect(() => {
    latest.current = {
      fixtures,
      frame,
      plane,
      selectedFixtureId,
      onProgramsChange,
    }
  })

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext("2d")
    if (!canvas || !ctx) return

    const reader = new DmxOutputReader()
    const renderer = new StageRenderer()
    const motions = new Map<string, LampMotion[]>()
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
    let states: { fixture: DMXFixture; state: FixtureState }[] = []
    let programs = "{}"
    let drawn: unknown[] = []
    let last = performance.now()
    let request = 0

    const draw = (now: number) => {
      request = requestAnimationFrame(draw)
      const seconds = Math.min(MAX_STEP_S, Math.max(0, (now - last) / 1000))
      last = now
      reader.refresh(now)

      const { fixtures, frame, plane, selectedFixtureId, onProgramsChange } =
        latest.current
      const { values } = reader
      const ratio = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO)
      const [width, height] = [canvas.clientWidth, canvas.clientHeight]
      if (width === 0 || height === 0) return

      if (drawn[0] !== fixtures || drawn[1] !== values) {
        states = fixtures.map((fixture) => ({
          fixture,
          state: fixtureState(fixture, values),
        }))
        for (const id of motions.keys()) {
          if (!fixtures.some((fixture) => fixture.id === id)) motions.delete(id)
        }
        const running = JSON.stringify(
          Object.fromEntries(
            states.flatMap(({ fixture, state }) =>
              state.program ? [[fixture.id, state.program]] : [],
            ),
          ),
        )
        if (running !== programs) {
          programs = running
          onProgramsChange?.(JSON.parse(running) as RunningPrograms)
        }
      }

      let isAnimated = false
      for (const { fixture, state } of states) {
        let lamps = motions.get(fixture.id)
        if (lamps?.length !== state.lamps.length) {
          lamps = state.lamps.map(startMotion)
          motions.set(fixture.id, lamps)
        }
        state.lamps.forEach((lamp, i) => {
          if (!isMoving(lamps[i], lamp)) return
          isAnimated = true
          advance(lamps[i], lamp, seconds)
        })
      }

      // Nothing new to see: a still stage costs nothing.
      const inputs = [
        fixtures,
        values,
        frame,
        plane,
        selectedFixtureId,
        width,
        height,
        ratio,
        reducedMotion.matches,
      ]
      if (!isAnimated && inputs.every((input, i) => input === drawn[i])) return
      drawn = inputs

      if (
        canvas.width !== Math.round(width * ratio) ||
        canvas.height !== Math.round(height * ratio)
      ) {
        canvas.width = Math.round(width * ratio)
        canvas.height = Math.round(height * ratio)
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)

      const scale = width / frame.width
      const icon = fixtureIconSize(scale)
      const lamps: DrawnLamp[] = []
      const outlines: DrawnOutline[] = []
      for (const { fixture, state } of states) {
        const layout = lampLayout(fixture)
        const rays = lampRays(fixture, layout, icon / scale)
        const isSelected = fixture.id === selectedFixtureId
        const sharp = fixtureHasEffect(fixture, "gobo", "iris")
        const drawnLamps = state.lamps.flatMap((lamp, i): DrawnLamp[] => {
          const ray = rays[i]
          const motion = motions.get(fixture.id)?.[i]
          if (!ray || !motion) return []
          return [
            {
              radius: (icon * layout.size) / 2,
              light: currentLight(lamp, motion, reducedMotion.matches),
              beam: beamOf(ray, lamp, motion, fixture.standing),
              sharp,
              frost: lamp.frost,
              gobo: lamp.gobo ? motion.gobo : null,
              prism: lamp.prism,
            },
          ]
        })
        lamps.push(...drawnLamps)

        if (hasSeparateLamps(fixture)) {
          for (const { beam, light } of drawnLamps)
            outlines.push({ beam, light, isSelected })
        } else if (drawnLamps.length > 0) {
          // The lamps of a solid block make one beam, from its middle.
          const brightest = drawnLamps.reduce((best, lamp) =>
            Math.max(...lamp.light) > Math.max(...best.light) ? lamp : best,
          )
          outlines.push({
            beam: { ...brightest.beam, from: positionOf(fixture) },
            light: brightest.light,
            isSelected,
          })
        }
      }
      renderer.draw(ctx, lamps, outlines, {
        width,
        height,
        frame,
        scale,
        plane,
      })
    }

    request = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(request)
  }, [])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-0 size-full mix-blend-plus-lighter",
        className,
      )}
    />
  )
}
