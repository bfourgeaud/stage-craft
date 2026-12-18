import { chainScenes, type SeparateScene } from "@/lib/scene-chain"
import type { Cue, CueAction } from "@/lib/types"
import { describe, expect, it } from "vitest"

const action = (id: string): CueAction => ({ type: "light-preset", id })

/** "+0 a b", "go" or "go(line) a": the trigger, then the actions. */
const cue = (text: string): Cue => {
  const [when, ...actions] = text.split(" ")
  const line = /\((.*)\)/.exec(when)?.[1]
  return {
    id: text,
    trigger: when.startsWith("+")
      ? { type: "follow", delay: Number(when) }
      : { type: "go", ...(line ? { line } : {}) },
    actions: actions.map(action),
  }
}

const scene = (
  cues: string[],
  { autoFollow = true, stopMedia = false } = {},
): SeparateScene => ({
  id: cues.join(),
  name: "Scene",
  autoFollow,
  stopMedia,
  cues: cues.map(cue),
})

const chain = (...scenes: SeparateScene[]) => {
  const result = chainScenes(scenes)
  return {
    notes: result.notes,
    cues: result.scenes.map(({ cues }) =>
      cues.map(({ trigger, actions }) =>
        [
          trigger.type === "follow"
            ? `+${trigger.delay}`
            : trigger.line
              ? `go(${trigger.line})`
              : "go",
          ...actions.map((a) => a.id),
        ].join(" "),
      ),
    ),
  }
}

describe("conversion of separate scenes to one list of cues", () => {
  it("gives the GO that ended a scene, and its line, to the next one", () => {
    const { cues, notes } = chain(
      scene(["+0 dawn", "go(Wait)", "go(Night)"]),
      scene(["+0 dark", "go(End)"], { stopMedia: true }),
    )
    expect(cues).toEqual([["go dawn", "go(Wait)"], ["go(Night) dark"]])
    expect(notes).toEqual([])
  })

  it("keeps a GO before a delay as a cue of its own", () => {
    expect(chain(scene(["+0 a", "go(Now)"]), scene(["+5 b"])).cues).toEqual([
      ["go a"],
      ["go(Now)", "+5 b"],
    ])
    expect(chain(scene(["+3 a"])).cues).toEqual([["go", "+3 a"]])
  })

  it("lets a scene follow on its own, or wait for the GO that started it", () => {
    expect(
      chain(
        scene(["+0 a"]),
        scene(["+0 b"]),
        scene(["+0 c"], { autoFollow: false }),
        scene(["go d"]),
      ).cues,
    ).toEqual([["go a"], ["+0 b"], ["go c"], ["go d"]])
  })

  it("stops the sounds when the scene started, not at its first GO", () => {
    expect(
      chain(scene(["+0 a"]), scene(["go b"], { stopMedia: true })).cues,
    ).toEqual([["go a"], ["+0", "go b"]])
    expect(
      chain(scene(["+0 a", "go(x)"]), scene(["go b"], { stopMedia: true }))
        .cues,
    ).toEqual([["go a"], ["go(x)", "go b"]])
  })

  it("takes one GO where two were needed, and says so", () => {
    const { cues, notes } = chain(
      scene(["go a"]),
      scene(["go b"], { autoFollow: false, stopMedia: true }),
    )
    expect(cues).toEqual([["go a"], ["go b"]])
    expect(notes).toHaveLength(2)
    expect(notes[0]).not.toMatch(/projection/)
    expect(notes[1]).toMatch(/projection stop with that cue/)
  })

  it("never empties a scene", () => {
    expect(chain(scene(["go(x)"]), scene(["+0 a"])).cues).toEqual([
      ["go(x)"],
      ["+0 a"],
    ])
  })
})
