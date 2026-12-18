import {
  addLayer,
  clearLayers,
  coverLayers,
  cssEasing,
  ease,
  removeLayer,
  type Layer,
} from "@/lib/projection-layers"
import type { EasingType, Transition } from "@/lib/types"
import { describe, expect, it } from "vitest"

const fade: Transition = { duration: 2, easing: "linear" }
const pile = (...ids: number[]) =>
  ids.reduce<Layer<string>[]>(
    (layers, id) => addLayer(layers, { id, content: `media ${id}` }),
    [],
  )
const show = (layers: Layer<string>[]) =>
  layers.map(({ id, leaving }) => (leaving ? `${id} ${leaving.kind}` : `${id}`))

describe("layers of the projection", () => {
  it("keeps the media before until the new one hides it: no black between", () => {
    expect(show(pile(1, 2))).toEqual(["1", "2"])
    expect(show(coverLayers(pile(1, 2), 2, fade))).toEqual(["1 covered", "2"])
  })

  it("replaces at once without a fade, or with a fade of no length", () => {
    expect(show(coverLayers(pile(1, 2), 2, null))).toEqual(["2"])
    expect(show(coverLayers(pile(1, 2), 2, { ...fade, duration: 0 }))).toEqual([
      "2",
    ])
  })

  it("a layer loaded late does not remove a newer one", () => {
    expect(show(coverLayers(pile(1, 2, 3), 2, null))).toEqual(["2", "3"])
  })

  it("fades everything to black, also what was being covered", () => {
    const layers = coverLayers(pile(1, 2), 2, fade)
    expect(show(clearLayers(layers, fade))).toEqual(["1 fading", "2 fading"])
  })

  it("a cut wins over a fade, except at the start of a scene", () => {
    const layers = addLayer(clearLayers(pile(1), fade), {
      id: 2,
      content: "media 2",
    })
    expect(show(clearLayers(layers, null, true))).toEqual(["1 fading"])
    expect(clearLayers(layers, null)).toEqual([])
  })

  it("forgets a layer that is gone", () => {
    expect(show(removeLayer(pile(1, 2), 1))).toEqual(["2"])
  })

  it("has the curves of the lights", () => {
    const at = (easing: EasingType) =>
      [0, 0.25, 0.5, 1].map((t) => ease(t, easing))
    expect(at("linear")).toEqual([0, 0.25, 0.5, 1])
    expect(at("ease-in")).toEqual([0, 0.0625, 0.25, 1])
    expect(at("ease-out")).toEqual([0, 0.4375, 0.75, 1])
    expect(at("ease-in-out")).toEqual([0, 0.125, 0.5, 1])
    expect(cssEasing("ease-in", 2)).toBe("linear(0.0000, 0.2500, 1.0000)")
  })
})
