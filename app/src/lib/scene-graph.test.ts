import {
  convertSceneGraph,
  sceneGraphsSchema,
  type SceneGraph,
} from "@/lib/scene-graph"
import type { Cue } from "@/lib/types"
import { describe, expect, it } from "vitest"

type Data = SceneGraph["nodes"][number]["data"]

const light = (id: string) => node(id, { type: "light-preset", label: id })
const sound = (id: string, label = id) =>
  node(id, { type: "audio", label, volume: 1, loop: false, action: "play" })
const delay = (id: string, duration: number) =>
  node(id, { type: "delay", label: "Delay", duration })
const trigger = (id: string, helpText?: string, label = "Manual Trigger") =>
  node(id, { type: "trigger", label, helpText })
const start = (settings: object = {}) =>
  node("s", {
    type: "start",
    label: "Start",
    autoFollow: true,
    stopMedia: false,
    ...settings,
  })

function node(id: string, data: Data) {
  return { id, type: data.type, position: { x: 0, y: 0 }, data }
}

/** `edges` as "a>b" strings. */
const convert = (nodes: ReturnType<typeof node>[], ...edges: string[]) => {
  const { scenes } = sceneGraphsSchema.parse({
    scenes: [
      {
        id: "scene",
        name: "Scene",
        nodes,
        edges: edges.map((edge, i) => {
          const [source, target] = edge.split(">")
          return { id: `e${i}`, source, target, sourceHandle: null }
        }),
      },
    ],
  })
  return convertSceneGraph(scenes[0])
}

/** "go(line): a b" or "+2: a b", one per cue. */
const summary = (cues: Cue[]) =>
  cues.map(({ trigger, actions }) => {
    const when =
      trigger.type === "go" ? `go(${trigger.line ?? ""})` : `+${trigger.delay}`
    return [when, ...actions.map((a) => a.id)].join(" ")
  })

describe("conversion of a scene graph to cues", () => {
  it("makes one cue per GO, with everything that starts together", () => {
    const { scene, notes } = convert(
      [start(), light("l1"), sound("a1"), trigger("t", "To be"), light("l2")],
      "s>l1",
      "s>a1",
      "l1>t",
      "a1>t",
      "t>l2",
    )
    expect(summary(scene.cues)).toEqual(["+0 l1 a1", "go(To be) l2"])
    expect(notes).toEqual([])
  })

  it("keeps the settings of the start node on the scene", () => {
    const { scene } = convert([
      start({ stopMedia: true, autoFollow: false, instructions: " Wait " }),
    ])
    expect(scene).toEqual({
      id: "scene",
      name: "Scene",
      autoFollow: false,
      stopMedia: true,
      instructions: "Wait",
      cues: [],
    })
  })

  it("turns the delays into the time since the cue before", () => {
    const { scene, notes } = convert(
      [
        start(),
        sound("now"),
        delay("d2", 2),
        sound("at2"),
        delay("d5", 5),
        sound("at5"),
        trigger("t"),
      ],
      "s>now",
      "s>d2",
      "d2>at2",
      "s>d5",
      "d5>at5",
      "at2>t",
      "at5>t",
    )
    expect(summary(scene.cues)).toEqual(["+0 now", "+2 at2", "+3 at5", "go()"])
    expect(notes).toEqual([])
  })

  it("keeps a delay that only waits, before a GO or the next scene", () => {
    const { scene } = convert(
      [start(), delay("d1", 1.5), trigger("t"), delay("d2", 3)],
      "s>d1",
      "d1>t",
      "t>d2",
    )
    expect(summary(scene.cues)).toEqual(["+1.5", "go()", "+3"])
  })

  it("merges the triggers released by the same GO", () => {
    const { scene, notes } = convert(
      [start(), trigger("a", "One"), trigger("b", "Two"), light("l")],
      "s>a",
      "s>b",
      "a>l",
      "b>l",
    )
    expect(summary(scene.cues)).toEqual(["go(One / Two) l"])
    expect(notes).toEqual([])
  })

  it("says when GO was possible while a delay was running", () => {
    const { scene, notes } = convert(
      [start(), trigger("t"), light("l"), delay("d", 10), sound("a")],
      "s>t",
      "t>l",
      "s>d",
      "d>a",
    )
    expect(summary(scene.cues)).toEqual(["+10 a", "go() l"])
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatch(/one after the other/)
  })

  it("says which sounds now fade, and drops the fades that do nothing", () => {
    const fade = { transition: { duration: 2, easing: "linear" as const } }
    const storm = sound("a", "Storm")
    const pause = node("v", {
      type: "video",
      label: "Pause",
      volume: 1,
      loop: false,
      action: "pause",
      ...fade,
    })
    const { scene, notes } = convert(
      [start(), { ...storm, data: { ...storm.data, ...fade } }, pause],
      "s>a",
      "a>v",
    )
    expect(scene.cues[0].actions[0]).toMatchObject(fade)
    expect(scene.cues[0].actions[1]).not.toHaveProperty("transition")
    expect(notes).toEqual([
      "the fades set on its sounds (Storm) were ignored until now, and are now applied.",
    ])
  })

  it("leaves out what never played, and says so", () => {
    const { scene, notes } = convert(
      [start(), light("l"), sound("alone"), sound("x"), sound("y")],
      "s>l",
      "s>l",
      "l>x",
      // A loop: the old engine never got in.
      "x>y",
      "y>x",
      "deleted>l",
      "l>deleted",
    )
    expect(summary(scene.cues)).toEqual(["+0 l"])
    expect(notes).toEqual([
      '"alone", "x", "y" never played (not linked to the start) and were left out.',
    ])
  })

  it("keeps the content of a scene without a start node", () => {
    const { scene, notes } = convert([light("l"), sound("a")], "l>a")
    expect(summary(scene.cues)).toEqual(["+0 l a"])
    expect(notes[0]).toMatch(/no Start node/)
  })

  it("keeps the names given by the user, not the default ones", () => {
    const { scene } = convert(
      [
        start(),
        sound("a", "Audio Cue"),
        trigger("t", "Line", "Entrance"),
        sound("b", "Storm"),
      ],
      "s>a",
      "a>t",
      "t>b",
    )
    expect(scene.cues[0].actions[0]).not.toHaveProperty("label")
    expect(scene.cues[1]).toMatchObject({
      label: "Entrance",
      actions: [{ label: "Storm" }],
    })
  })
})
