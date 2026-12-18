// What the projection window shows: a pile of layers, the newest on top.
// Pure rules; `projection.tsx` draws them.

import type { EasingType, Transition } from "@/lib/types"

/** How a layer leaves. Without it, the layer is there to stay. */
export type Leaving =
  /** Stays as it is under the new layer, until that one hides it. */
  | { kind: "covered"; fade: Transition }
  /** Goes down to black. */
  | { kind: "fading"; fade: Transition }

export interface Layer<T> {
  id: number
  content: T
  leaving?: Leaving
}

/** A new layer covers the ones there. */
export const addLayer = <T>(layers: Layer<T>[], layer: Layer<T>) => [
  ...layers,
  layer,
]

/**
 * The layer can be drawn (its file is loaded): it appears over `fade`, and the
 * ones under it go once it hides them. At once without a fade.
 */
export const coverLayers = <T>(
  layers: Layer<T>[],
  id: number,
  fade: Transition | null | undefined,
): Layer<T>[] => {
  const isUnder = (layer: Layer<T>) => layer.id < id
  if (!hasLength(fade)) return layers.filter((layer) => !isUnder(layer))
  return layers.map((layer) =>
    isUnder(layer) && !layer.leaving
      ? { ...layer, leaving: { kind: "covered", fade } }
      : layer,
  )
}

/**
 * To black: over `fade`, or at once. `keepFades` leaves alone what already
 * fades to black: a new scene does not cut the end of the one before.
 */
export const clearLayers = <T>(
  layers: Layer<T>[],
  fade: Transition | null | undefined,
  keepFades = false,
): Layer<T>[] => {
  const isFading = (layer: Layer<T>) => layer.leaving?.kind === "fading"
  if (!hasLength(fade)) return keepFades ? layers.filter(isFading) : []
  return layers.map((layer) =>
    isFading(layer) ? layer : { ...layer, leaving: { kind: "fading", fade } },
  )
}

export const removeLayer = <T>(layers: Layer<T>[], id: number) =>
  layers.filter((layer) => layer.id !== id)

const hasLength = (fade: Transition | null | undefined): fade is Transition =>
  !!fade && fade.duration > 0

/** Same curves as `apply_easing` in `dmx.rs`: light, sound and image together. */
export const ease = (t: number, easing: EasingType) => {
  switch (easing) {
    case "ease-in":
      return t * t
    case "ease-out":
      return t * (2 - t)
    case "ease-in-out":
      return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t)
    default:
      return t
  }
}

/** The same curve for the browser, which draws it without this thread. */
export const cssEasing = (easing: EasingType, points = 20) =>
  `linear(${Array.from({ length: points + 1 }, (_, i) =>
    ease(i / points, easing).toFixed(4),
  ).join(", ")})`
