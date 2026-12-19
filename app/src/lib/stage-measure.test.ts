import { parseProjectFile } from "@/lib/project-file"
import { describe, expect, it } from "vitest"
import { describePlace, measureFixture, metres } from "./stage-measure"

describe("files with places in %", () => {
  it("become metres, at the same place", () => {
    expect(
      measureFixture({
        id: "a",
        stagePosition: { x: 20, y: 100 },
        aim: { x: 75, y: 0 },
        lampAims: [{ x: 50, y: 50 }, null],
      }),
    ).toEqual({
      id: "a",
      stagePosition: { x: -3, y: 0, z: 4 },
      aim: { x: 2.5, y: -5.62 },
      lampAims: [{ x: 0, y: -2.81 }, null],
    })
  })

  it("keep the fixtures that were in the middle without a place", () => {
    expect(measureFixture({})).toMatchObject({
      stagePosition: { x: 0, y: -2.81, z: 4 },
      aim: { x: 0, y: -2.81 },
    })
  })

  it("open with the stage they were drawn on", () => {
    const open = (file: object) =>
      parseProjectFile(
        JSON.stringify({ id: "p", name: "Show", ...file }),
        "C:\\shows\\show.theatre",
      ).project
    const old = open({ schemaVersion: 5 })
    expect(old.stage).toMatchObject({ width: 10, depth: 5.6 })
    expect(old.setPieces).toEqual([])
    const stage = { width: 7, depth: 5, wings: 1, house: 4 }
    expect(open({ schemaVersion: 6, stage }).stage).toEqual(stage)
  })
})

describe("measures", () => {
  it("are said as on a stage", () => {
    expect(describePlace({ x: -1.2, y: -3 })).toBe("1.2 m left, 3 m upstage")
    expect(describePlace({ x: 2, y: 4.5 })).toBe(
      "2 m right, 4.5 m in the house",
    )
    expect(describePlace({ x: 0, y: 0 })).toBe("On centre, at the edge")
    expect(metres(0.1 + 0.2)).toBe("0.3 m")
  })
})
