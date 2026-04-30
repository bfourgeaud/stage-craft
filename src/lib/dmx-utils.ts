// Transforme [0, 255, 0, 128...] en { "1": 255, "3": 128 }
export const compressUniverse = (universe: Uint8Array) => {
  return universe.reduce(
    (acc, val, index) => {
      if (val > 0) acc[index] = val
      return acc
    },
    {} as Record<number, number>,
  )
}

// Transforme { "1": 255, "3": 128 } en [0, 255, 0, 128...]
export const decompressUniverse = (
  sparseUniverse: Record<number, number>,
): Uint8Array => {
  const universe = new Uint8Array(512)
  Object.entries(sparseUniverse).forEach(([index, value]) => {
    const idx = parseInt(index)
    if (idx >= 0 && idx < 512) {
      universe[idx] = value
    }
  })
  return universe
}
