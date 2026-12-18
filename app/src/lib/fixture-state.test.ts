import { FIXTURE_TEMPLATES } from "@/lib/constants"
import type {
  ChannelRange,
  DMXFixture,
  FixtureChannel,
  FixtureDefinition,
} from "@/lib/types"
import { describe, expect, it } from "vitest"
import {
  calculateNextChannel,
  masterChannels,
  overlappingFixtures,
} from "./dmx-utils"
import { lightUpValues } from "./fixture-channels"
import { fixtureState } from "./fixture-state"
import { upgradeFixture } from "./fixture-upgrade"

const patch = (
  definition: Pick<FixtureDefinition, "channels"> & Partial<DMXFixture>,
): DMXFixture => ({
  id: "fixture",
  name: "Fixture",
  startChannel: 1,
  channelCount: 8,
  layout: { type: "line", spacing: 2 },
  ...definition,
})

const channel = (
  offset: number,
  type: FixtureChannel["type"],
  ranges?: ChannelRange[],
): FixtureChannel => ({ offset, label: type, type, ...(ranges && { ranges }) })

const stateOf = (fixture: DMXFixture, ...values: number[]) => {
  const output = new Uint8Array(512)
  output.set(values)
  return fixtureState(fixture, output)
}
const lampOf = (fixture: DMXFixture, ...values: number[]) =>
  stateOf(fixture, ...values).lamps[0]

describe("light of a lamp", () => {
  it("is warm white for a plain dimmer", () => {
    const dimmer = patch(FIXTURE_TEMPLATES.dimmer)
    const [red, green, blue] = lampOf(dimmer, 255).light
    expect(red).toBe(1)
    expect(green).toBeLessThan(red)
    expect(blue).toBeLessThan(green)
    expect(lampOf(dimmer, 0).light).toEqual([0, 0, 0])
  })

  it("mixes the colours, then goes through the dimmer", () => {
    const par = patch(FIXTURE_TEMPLATES.par)
    expect(lampOf(par, 255, 255, 0, 255).light).toEqual([1, 0, 1])
    expect(lampOf(par, 51, 255, 0, 0).light[0]).toBeCloseTo(0.2)
    expect(lampOf(par, 0, 255, 255, 255).light).toEqual([0, 0, 0])
  })

  it("takes light away with cyan, magenta and yellow filters", () => {
    const spot = patch({
      channels: [
        channel(0, "intensity"),
        channel(1, "cyan"),
        channel(2, "magenta"),
        channel(3, "yellow"),
      ],
      physical: { lampKelvin: 6600 },
    })
    const open = lampOf(spot, 255).light
    expect(Math.min(...open)).toBeGreaterThan(0.95)
    const [red, green, blue] = lampOf(spot, 255, 0, 255, 255).light
    expect(red).toBeGreaterThan(0.95)
    expect([green, blue]).toEqual([0, 0])
  })

  it("puts a preset colour in place of the mix, and a wheel in front of it", () => {
    const red = { kind: "color" as const, colors: ["#ff0000"] }
    const ranges = (filter: boolean): ChannelRange[] => [
      { from: 0, to: 9, label: "Off" },
      { from: 10, to: 255, label: "Red", effect: { ...red, filter } },
    ]
    const preset = patch({
      channels: [
        channel(0, "red"),
        channel(1, "green"),
        channel(2, "blue"),
        channel(3, "color", ranges(false)),
      ],
    })
    expect(lampOf(preset, 0, 255, 0, 0).light).toEqual([0, 1, 0])
    expect(lampOf(preset, 0, 255, 0, 100).light).toEqual([1, 0, 0])

    const wheel = patch({
      channels: [channel(0, "intensity"), channel(1, "color", ranges(true))],
    })
    expect(lampOf(wheel, 255, 100).light).toEqual([1, 0, 0])
  })

  it("follows the own dimmer of each lamp under that of the fixture", () => {
    const group = (id: string, offset: number, instances: number) => ({
      id,
      label: id,
      type: "group" as const,
      instances,
      channels: [channel(offset, "intensity")],
    })
    const bar = patch({
      channels: [channel(0, "intensity"), group("a", 1, 2), group("b", 2, 1)],
    })
    const { lamps } = stateOf(bar, 255, 255, 0)
    expect(lamps.map(({ light }) => light[0])).toEqual([1, 1, 0])
    expect(stateOf(bar, 0, 255, 255).lamps[0].light[0]).toBe(0)
  })

  it("is dark for a fixture without light", () => {
    expect(lampOf(patch({ channels: [channel(0, "fog")] }), 255).light).toEqual(
      [0, 0, 0],
    )
  })
})

describe("shutter, strobe and movement", () => {
  it("flashes faster as the strobe channel goes up", () => {
    const par = patch(FIXTURE_TEMPLATES.par)
    expect(lampOf(par, 255, 255, 0, 0, 0, 0).strobe).toBeNull()
    expect(lampOf(par, 255, 255, 0, 0, 0, 10).strobe?.hz).toBeCloseTo(1)
    expect(lampOf(par, 255, 255, 0, 0, 0, 255).strobe?.hz).toBeCloseTo(20)
  })

  it("is dark behind a closed shutter", () => {
    const spot = patch({
      channels: [
        channel(0, "intensity"),
        channel(1, "strobe", [
          {
            from: 0,
            to: 31,
            label: "Closed",
            effect: { kind: "shutter", open: false },
          },
          {
            from: 32,
            to: 255,
            label: "Open",
            effect: { kind: "shutter", open: true },
          },
        ]),
      ],
    })
    expect(lampOf(spot, 255, 0).light).toEqual([0, 0, 0])
    expect(lampOf(spot, 255, 255).light[0]).toBe(1)
  })

  it("measures pan and tilt from the centre, with the fine channels", () => {
    const head = patch(FIXTURE_TEMPLATES["moving-head"])
    expect(lampOf(head, 0, 0, 0, 0)).toMatchObject({ pan: -270, tilt: -135 })
    const centered = lampOf(head, 127, 128, 127, 128)
    expect(centered.pan).toBeCloseTo(0)
    expect(centered.tilt).toBeCloseTo(0)
    expect(lampOf(patch(FIXTURE_TEMPLATES.dimmer), 255).pan).toBeNull()
  })

  it("opens the beam with the zoom, narrows it with the iris", () => {
    const spot = patch({
      channels: [
        channel(0, "intensity"),
        channel(1, "zoom"),
        channel(2, "iris"),
      ],
    })
    expect(lampOf(spot, 255, 0, 0).beamAngle).toBe(10)
    expect(lampOf(spot, 255, 255, 0).beamAngle).toBe(50)
    expect(lampOf(spot, 255, 255, 255).beamAngle).toBeLessThan(5)
  })

  it("uses a channel for the job another one selects", () => {
    const when = (from: number, to: number) => [{ offset: 0, from, to }]
    const fixture = patch({
      channels: [
        channel(0, "mode", [
          { from: 0, to: 99, label: "Manual" },
          {
            from: 100,
            to: 255,
            label: "Show 1",
            effect: { kind: "program" },
          },
        ]),
        channel(1, "intensity", [
          {
            from: 0,
            to: 255,
            label: "Dimmer",
            effect: { kind: "dimmer", level: [0, 1] },
            when: when(0, 99),
          },
          { from: 0, to: 255, label: "Speed", when: when(100, 255) },
        ]),
      ],
    })
    expect(lampOf(fixture, 0, 0).light).toEqual([0, 0, 0])
    expect(stateOf(fixture, 0, 0).program).toBeNull()
    expect(lampOf(fixture, 200, 0).light[0]).toBe(1)
    expect(stateOf(fixture, 200, 0).program).toBe("Show 1")
  })
})

describe("lightUpValues", () => {
  it("lights a fixture without strobe, program or movement", () => {
    const values = lightUpValues(FIXTURE_TEMPLATES["moving-head"])
    const at = (offset: number) =>
      values.find((value) => value.offset === offset)?.value
    expect([4, 5, 6, 7, 8].map(at)).toEqual([255, 255, 255, 255, 255])
    expect([9, 10, 12, 15].map(at)).toEqual([0, 0, 0, 0])
    expect([0, 1, 2, 3].map(at)).toEqual(Array(4).fill(undefined))
  })

  it("stays in the dimmer part of a dimmer and strobe channel", () => {
    const fixture = {
      channels: [
        channel(0, "intensity", [
          {
            from: 0,
            to: 189,
            label: "Dimmer",
            effect: { kind: "dimmer", level: [0, 1] },
          },
          {
            from: 190,
            to: 255,
            label: "Strobe",
            effect: { kind: "strobe", shape: "strobe" },
          },
        ]),
      ],
    }
    expect(lightUpValues(fixture)).toEqual([{ offset: 0, value: 189 }])
    expect(masterChannels(patch(fixture))).toEqual([
      { channel: 1, zero: 0, full: 189 },
    ])
  })
})

describe("masterChannels", () => {
  const channelsOf = (fixture: DMXFixture) =>
    masterChannels(fixture).map(({ channel }) => channel)

  it("dims the dimmer alone, or every colour without one", () => {
    expect(channelsOf(patch(FIXTURE_TEMPLATES.par))).toEqual([1])
    expect(channelsOf(patch(FIXTURE_TEMPLATES.rgbw))).toEqual([1, 2, 3, 4])
    expect(
      channelsOf(patch({ channels: [channel(0, "red"), channel(1, "amber")] })),
    ).toEqual([1, 2])
  })
})

describe("addresses", () => {
  const at = (startChannel: number, channelCount: number) =>
    patch({ channels: [], startChannel, channelCount })

  it("finds the first place with enough room", () => {
    const fixtures = [at(1, 4), at(7, 10)]
    expect(calculateNextChannel([], 16)).toBe(1)
    expect(calculateNextChannel(fixtures, 2)).toBe(5)
    expect(calculateNextChannel(fixtures, 3)).toBe(17)
    expect(calculateNextChannel([at(1, 510)], 16)).toBe(511)
  })

  it("tells which fixtures share channels", () => {
    const fixtures = [at(1, 4), at(5, 4)]
    expect(overlappingFixtures(fixtures, 4, 1)).toEqual([fixtures[0]])
    expect(overlappingFixtures(fixtures, 4, 2)).toEqual(fixtures)
    expect(overlappingFixtures(fixtures, 9, 8)).toEqual([])
  })
})

describe("upgradeFixture", () => {
  it("gives a type to the channels that only had a name", () => {
    const old = {
      name: "Head",
      channels: [
        { offset: 0, label: "Pan Fine", type: "custom" },
        { offset: 1, label: "My channel", type: "custom" },
        {
          type: "group",
          channels: [{ offset: 2, label: "Dimmer fine", type: "custom" }],
        },
      ],
    }
    expect(upgradeFixture(old)).toMatchObject({
      channels: [
        { type: "pan-fine" },
        { type: "custom" },
        { channels: [{ type: "fine" }] },
      ],
    })
    expect(upgradeFixture(null)).toBeNull()
  })
})
