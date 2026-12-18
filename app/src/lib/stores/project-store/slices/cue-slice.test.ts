import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }))

const { useProjectStore } = await import("@/lib/stores/project-store")

const store = () => useProjectStore.getState()
const cues = () => store().project!.scenes[0].cues

beforeEach(() => {
  store().setProject(
    {
      id: "p",
      name: "Show",
      description: "",
      createdAt: "",
      updatedAt: "",
      fixtures: [],
      presets: [],
      mediaAssets: [],
      scenes: [
        { id: "s", name: "One", autoFollow: true, stopMedia: true, cues: [] },
      ],
    },
    "C:/show.theatre",
  )
})

describe("editing the cues", () => {
  it("adds, reorders and removes cues", () => {
    const a = store().addCue("s", { trigger: { type: "go" }, actions: [] })
    const b = store().addCue("s", {
      trigger: { type: "follow", delay: 2 },
      actions: [],
    })
    expect(cues().map((c) => c.id)).toEqual([a, b])
    store().moveCue("s", b, -1)
    expect(cues().map((c) => c.id)).toEqual([b, a])
    // Already first, already last: nothing moves.
    store().moveCue("s", b, -1)
    store().moveCue("s", a, 1)
    expect(cues().map((c) => c.id)).toEqual([b, a])
    store().removeCue("s", b)
    expect(cues().map((c) => c.id)).toEqual([a])
    expect(store().isDirty).toBe(true)
  })

  it("changes what starts a cue without touching its actions", () => {
    const cue = store().addCue("s", { trigger: { type: "go" }, actions: [] })
    store().addAction("s", cue, { type: "light-preset", presetId: "x" })
    store().updateCue("s", cue, { trigger: { type: "go", line: "To be" } })
    expect(cues()[0]).toMatchObject({
      trigger: { type: "go", line: "To be" },
      actions: [{ presetId: "x" }],
    })
  })

  it("replaces an action: a setting taken away does not stay", () => {
    const cue = store().addCue("s", { trigger: { type: "go" }, actions: [] })
    const id = store().addAction("s", cue, {
      type: "light-preset",
      presetId: "x",
      transition: { duration: 2, easing: "linear" },
    })
    store().setAction("s", cue, { id, type: "light-preset", presetId: "y" })
    expect(cues()[0].actions).toEqual([
      { id, type: "light-preset", presetId: "y" },
    ])
    store().removeAction("s", cue, id)
    expect(cues()[0].actions).toEqual([])
  })
})
