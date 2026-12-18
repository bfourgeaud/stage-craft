import { describe, expect, it } from "vitest"
import { cuesBefore, findPosition, previousGo, triggerOf } from "./cue-nav"
import type { Cue, Scene } from "./types"

const cues = (...triggers: ("go" | "follow")[]): Cue[] =>
  triggers.map((type, i) => ({
    id: `c${i}`,
    trigger: type === "go" ? { type } : { type, delay: 0 },
    actions: [],
  }))

const scene = (id: string, ...triggers: ("go" | "follow")[]): Scene => ({
  id,
  name: id,
  stopMedia: false,
  cues: cues(...triggers),
})
const at = (sceneId: string, cueIndex: number) => ({ sceneId, cueIndex })

describe("previousGo", () => {
  const show = [
    scene("empty"),
    scene("a", "follow", "follow", "go", "follow"),
    scene("b", "follow", "go"),
  ]

  it("is the last GO before the next cue, over the scenes", () => {
    expect(previousGo(show, null)).toEqual(at("b", 1))
    expect(previousGo(show, at("b", 1))).toEqual(at("a", 2))
    expect(previousGo(show, at("b", 0))).toEqual(at("a", 2))
  })

  it("is the first cue of the show in the end, then nothing", () => {
    // Whatever its trigger: GO starts the show.
    expect(previousGo(show, at("a", 2))).toEqual(at("a", 0))
    expect(previousGo(show, at("a", 0))).toBeNull()
    expect(previousGo([], null)).toBeNull()
  })
})

describe("the order of the cues", () => {
  it("lists those played before a cue", () => {
    const show = [scene("a", "go", "go"), scene("b", "go", "go")]
    expect(cuesBefore(show, at("b", 1))).toEqual([
      at("a", 0),
      at("a", 1),
      at("b", 0),
    ])
    expect(cuesBefore(show, null)).toHaveLength(4)
  })

  it("starts the show on GO, and the other scenes on their own trigger", () => {
    const show = [scene("a", "follow"), scene("b", "follow")]
    expect(triggerOf(show, at("a", 0))).toEqual({ type: "go" })
    expect(triggerOf(show, at("b", 0))).toEqual({ type: "follow", delay: 0 })
  })
})

describe("findPosition", () => {
  const scenes = [scene("s", "go", "go", "go")]

  it("follows a cue that moved", () => {
    expect(
      findPosition(scenes, { sceneId: "s", cueIndex: 0, cueId: "c2" }),
    ).toEqual({ sceneId: "s", cueIndex: 2 })
  })

  it("stays in the scene when the cue is gone or the show was over", () => {
    expect(
      findPosition(scenes, { sceneId: "s", cueIndex: 9, cueId: "gone" }),
    ).toEqual({ sceneId: "s", cueIndex: 3 })
    expect(
      findPosition(scenes, { sceneId: "s", cueIndex: 1, cueId: null }),
    ).toEqual({ sceneId: "s", cueIndex: 3 })
  })

  it("finds nothing in a scene removed", () => {
    expect(
      findPosition(scenes, { sceneId: "gone", cueIndex: 0, cueId: "c0" }),
    ).toBeNull()
  })
})
