import { describe, expect, it } from "vitest"
import { findPosition, previousGo } from "./cue-nav"
import type { Cue, Scene } from "./types"

const cues = (...triggers: ("go" | "follow")[]): Cue[] =>
  triggers.map((type, i) => ({
    id: `c${i}`,
    trigger: type === "go" ? { type } : { type, delay: 0 },
    actions: [],
  }))

describe("previousGo", () => {
  it("is the last GO before the next cue", () => {
    const list = cues("follow", "go", "follow", "go")
    expect(previousGo(list, 4)).toBe(3)
    expect(previousGo(list, 3)).toBe(1)
    expect(previousGo(list, 2)).toBe(1)
  })

  it("is the beginning of the scene without one, then nothing", () => {
    const list = cues("follow", "go")
    expect(previousGo(list, 1)).toBe(0)
    expect(previousGo(list, 0)).toBeNull()
    expect(previousGo([], 0)).toBeNull()
  })
})

describe("findPosition", () => {
  const scenes: Scene[] = [
    {
      id: "s",
      name: "Scene",
      autoFollow: false,
      stopMedia: false,
      cues: cues("go", "go", "go"),
    },
  ]

  it("follows a cue that moved", () => {
    expect(
      findPosition(scenes, { sceneId: "s", cueIndex: 0, cueId: "c2" }),
    ).toEqual({ sceneId: "s", cueIndex: 2 })
  })

  it("stays in the scene when the cue is gone or the scene was over", () => {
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
