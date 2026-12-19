import { flatChannels } from "@/lib/fixture-channels"
import { fixtureState } from "@/lib/fixture-state"
import { fixtureDefinitionSchema } from "@/lib/project-schema"
import { lampCount } from "@/lib/stage-light"
import type { DMXFixture, FixtureDefinition } from "@/lib/types"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import {
  libraryModes,
  readLibrary,
  readLibraryFile,
  searchLibrary,
} from "./library"
import { readMatrix, repeatedKeys } from "./matrix"

const library = readLibrary(
  JSON.parse(
    gunzipSync(
      readFileSync("public/open-fixture-library/fixtures.bin"),
    ).toString(),
  ),
)

const modeOf = (key: string, name: string): FixtureDefinition => {
  const entry = library.entries.find((e) => e.key === key)
  if (!entry) throw new Error(`${key} is not in the library`)
  const mode = libraryModes(entry).find((m) => m.name === name)
  if (!mode) throw new Error(`${key} has no mode ${name}`)
  return mode.definition
}

const patch = (definition: FixtureDefinition): DMXFixture => ({
  ...definition,
  id: "fixture",
  startChannel: 1,
})

describe("spots on a bar", () => {
  it("are aimed separately, in all the modes", () => {
    const key = "stairville/stage-tri-led"
    for (const mode of ["RGB", "Split", "Individual", "Complete"]) {
      const bar = patch(modeOf(key, mode))
      expect(bar.physical?.separateLamps).toBe(true)
      expect(lampCount(bar)).toBe(4)
    }
  })

  it("are not mistaken for the pixels of an LED bar", () => {
    const bar = modeOf("stairville/led-bar-240-8", "24-channel")
    expect(bar.physical?.separateLamps).toBeUndefined()
  })
})

describe("every fixture of the library", () => {
  it("converts to a valid definition, in all its modes", () => {
    expect(library.entries.length).toBeGreaterThan(600)
    const problems: string[] = []

    for (const entry of library.entries) {
      for (const { name, definition } of libraryModes(entry)) {
        const where = `${entry.key} [${name}]`
        const result = fixtureDefinitionSchema.safeParse(definition)
        if (!result.success) {
          problems.push(`${where}: ${result.error.issues[0].message}`)
          continue
        }
        const channels = flatChannels(definition.channels)
        const offsets = channels.map(({ offset }) => offset)
        if (
          offsets.length !== definition.channelCount ||
          new Set(offsets).size !== offsets.length
        ) {
          problems.push(`${where}: channels missing or doubled`)
        }
        for (const { label, ranges = [] } of channels) {
          if (ranges.some(({ from, to }) => from > to)) {
            problems.push(`${where}: ${label} has a range upside down`)
          }
        }
        // Whatever is sent, there is something to draw.
        for (const value of [0, 127, 255]) {
          const { lamps } = fixtureState(
            patch(definition),
            new Uint8Array(512).fill(value),
          )
          const numbers = lamps.flatMap(({ light, beamAngle, pan, tilt }) => [
            ...light,
            beamAngle,
            pan ?? 0,
            tilt ?? 0,
          ])
          if (numbers.some((number) => !Number.isFinite(number))) {
            problems.push(`${where}: not a number at ${value}`)
          }
          if (
            lamps.some(({ light }) => light.some((v) => v < 0 || v > 1.001))
          ) {
            problems.push(`${where}: light out of bounds at ${value}`)
          }
        }
      }
    }
    expect(problems).toEqual([])
  })
})

describe("convertOflFixture", () => {
  it("repeats the channels of a matrix for each pixel", () => {
    const definition = modeOf("stairville/stage-tri-led", "Individual")
    const groups = definition.channels.filter((c) => c.type === "group")
    expect(groups).toHaveLength(4)
    expect(groups[1].channels.map(({ type }) => type)).toEqual([
      "red",
      "green",
      "blue",
    ])
  })

  it("marks the fine channels of a moving head", () => {
    const entry = library.entries.find(({ json }) =>
      JSON.stringify(json).includes('"Pan fine"'),
    )
    expect(entry).toBeDefined()
    const types = libraryModes(entry!).flatMap(({ definition }) =>
      flatChannels(definition.channels).map(({ type }) => type),
    )
    expect(types).toContain("pan-fine")
    expect(types).toContain("tilt-fine")
  })

  it("gives a channel with several jobs the one its trigger selects", () => {
    const definition = modeOf("stairville/stage-tri-led", "Program")
    const [program, speed] = flatChannels(definition.channels)
    expect(program.ranges?.length).toBeGreaterThan(5)
    const jobs = new Set(speed.ranges?.map(({ when }) => when?.[0].offset))
    expect([...jobs]).toEqual([program.offset])
    expect(speed.ranges?.length).toBeGreaterThan(1)
  })

  it("draws the lamps that follow the same channels", () => {
    const definition = modeOf("stairville/stage-tri-led", "RGB")
    const { lamps } = fixtureState(
      patch(definition),
      new Uint8Array(512).fill(255, 0, 1),
    )
    expect(lamps).toHaveLength(4)
    expect(lamps.every(({ light }) => light[0] === 1 && light[1] === 0)).toBe(
      true,
    )
  })
})

describe("matrix", () => {
  it("names and orders the pixels like the library", () => {
    const matrix = readMatrix({ pixelCount: [3, 2, 1] })
    expect(repeatedKeys(matrix, "eachPixelXYZ")).toEqual([
      "(1, 1)",
      "(2, 1)",
      "(3, 1)",
      "(1, 2)",
      "(2, 2)",
      "(3, 2)",
    ])
    expect(repeatedKeys(matrix, "eachPixelYXZ").slice(0, 3)).toEqual([
      "(1, 1)",
      "(1, 2)",
      "(2, 1)",
    ])
  })

  it("builds groups from constraints", () => {
    const { groups } = readMatrix({
      pixelCount: [6, 1, 1],
      pixelGroups: {
        Master: "all",
        Left: { x: ["<=3"] },
        Odd: { x: ["odd"] },
        Third: { x: ["3n"] },
        Named: { name: ["^[12]$"] },
      },
    })
    expect(groups.get("Master")).toHaveLength(6)
    expect(groups.get("Left")).toEqual(["1", "2", "3"])
    expect(groups.get("Odd")).toEqual(["1", "3", "5"])
    expect(groups.get("Third")).toEqual(["3", "6"])
    expect(groups.get("Named")).toEqual(["1", "2"])
  })
})

describe("searchLibrary", () => {
  it("finds a fixture from any of its words", () => {
    const found = searchLibrary(library.entries, "tri stairville stage")
    expect(found.map(({ key }) => key)).toContain("stairville/stage-tri-led")
  })

  it("finds nothing for an unknown name", () => {
    expect(searchLibrary(library.entries, "no such projector")).toEqual([])
  })
})

describe("readLibraryFile", () => {
  it("reads a fixture downloaded from the website", () => {
    const text = JSON.stringify({
      name: "New PAR",
      categories: ["Color Changer"],
      availableChannels: { Dimmer: { capability: { type: "Intensity" } } },
      modes: [{ name: "1-channel", channels: ["Dimmer"] }],
    })
    const entry = readLibraryFile(text, "new-par.json")
    expect(entry.key).toBe("file/new-par")
    expect(libraryModes(entry)[0].definition.channels).toMatchObject([
      { offset: 0, label: "Dimmer", type: "intensity" },
    ])
  })

  it("refuses anything else", () => {
    expect(() => readLibraryFile("{}", "a.json")).toThrow(/not an Open/)
    expect(() => readLibraryFile("<html>", "a.json")).toThrow(/not an Open/)
  })
})
