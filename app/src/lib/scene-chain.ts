// Scenes of project files up to version 3: each one had its own list of cues,
// and `autoFollow` said whether it started after the scene before it or on a GO
// of its own. Only used to turn them into the single list of cues of version 4.

import { cue } from "@/lib/project-schema"
import type { Cue, CueTrigger, Scene } from "@/lib/types"
import { v4 as uuid } from "uuid"
import { z } from "zod"

/** A scene of version 3. */
export interface SeparateScene extends Scene {
  autoFollow: boolean
}

const separateScene: z.ZodType<SeparateScene> = z.looseObject({
  id: z.string(),
  name: z.string(),
  autoFollow: z.boolean(),
  stopMedia: z.boolean(),
  instructions: z.string().optional(),
  cues: z.array(cue),
})

export const separateScenesSchema = z.object({
  scenes: z.array(separateScene),
})

const isFollow = (cue: Cue | undefined, immediate: boolean) =>
  cue?.trigger.type === "follow" && cue.trigger.delay > 0 !== immediate

/** A GO that does nothing on stage: it was there to start the next scene. */
const isEmptyGo = (cue: Cue | undefined) =>
  cue?.trigger.type === "go" && cue.actions.length === 0

/**
 * Turns separate scenes into one list of cues that plays the same way.
 *
 * 1. The start of a scene was an event of its own. It becomes the trigger of
 *    its first cue when both happened together, or else an empty cue before it.
 * 2. A scene often ended with a GO that did nothing but let the next one
 *    start: that GO, and its line, now belong to the first cue of that scene.
 */
export function chainScenes(separate: SeparateScene[]): {
  scenes: Scene[]
  notes: string[]
} {
  const notes: string[] = []
  const scenes = separate.map(({ autoFollow, ...scene }, index): Scene => {
    // Nothing comes before the first scene: GO started it, whatever it said.
    const trigger: CueTrigger =
      autoFollow && index > 0 ? { type: "follow", delay: 0 } : { type: "go" }
    const [first, ...others] = scene.cues

    if (isFollow(first, true)) {
      return { ...scene, cues: [{ ...first, trigger }, ...others] }
    }
    // Two GO in a row, the first one only opening the scene.
    if (trigger.type === "go" && first?.trigger.type === "go") {
      notes.push(
        `Scene "${scene.name}": it took one GO to open it and another for its first cue. One GO now does both${
          scene.stopMedia && index > 0
            ? ", so the sounds and the projection stop with that cue"
            : ""
        }.`,
      )
      return scene
    }
    // Nothing happened at the start of the scene: its first cue says it all.
    if (trigger.type === "follow" && !scene.stopMedia) return scene
    return {
      ...scene,
      cues: [{ id: uuid(), trigger, actions: [] }, ...scene.cues],
    }
  })

  scenes.forEach((scene, index) => {
    const last = scene.cues.at(-1)
    // A scene with nothing else keeps it.
    if (!last || !isEmptyGo(last) || scene.cues.length < 2) return
    const following = scenes[index + 1]
    if (!following) {
      // It ended the last scene, after which nothing plays.
      scene.cues = scene.cues.slice(0, -1)
      return
    }
    const [first, ...others] = following.cues
    if (isFollow(first, true)) {
      scene.cues = scene.cues.slice(0, -1)
      const label = first.label ?? last.label
      following.cues = [
        { ...first, ...(label ? { label } : {}), trigger: last.trigger },
        ...others,
      ]
    } else if (isFollow(first, false)) {
      // The delay counts from that GO, which keeps a cue of its own.
      scene.cues = scene.cues.slice(0, -1)
      following.cues = [last, ...following.cues]
    }
  })
  return { scenes, notes }
}
