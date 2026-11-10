import {
  DMXFixture,
  FixtureChannel,
  FixtureChannelGroup,
  RenderPoint,
} from "./types"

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

export const calculateNextChannel = (fixtures: DMXFixture[]): number => {
  if (!fixtures || fixtures.length === 0) return 1

  // On crée une liste de tous les canaux occupés
  const occupied = new Set<number>()
  fixtures.forEach((f) => {
    for (let i = 0; i < f.channelCount; i++) {
      occupied.add(f.startChannel + i)
    }
  })

  // On cherche le premier trou
  for (let i = 1; i <= 512; i++) {
    if (!occupied.has(i)) return i
  }

  return 512
}

/** Last DMX channel to send. Without any patch, the whole universe. */
export const highestPatchedChannel = (fixtures: DMXFixture[] = []): number => {
  if (fixtures.length === 0) return 512
  return Math.min(
    512,
    Math.max(...fixtures.map((f) => f.startChannel + f.channelCount - 1)),
  )
}

export const generateRenderPoints = (fixture: DMXFixture): RenderPoint[] => {
  const points: RenderPoint[] = []

  // Si pas de groupes (ex: Par White), on crée 1 source par défaut
  if (!fixture.channels.some((c) => c.type === "group")) {
    points.push({
      id: `${fixture.id}-default`,
      sourceId: fixture.id, // Réfère à la fixture entière
      label: fixture.name,
    })
    return points
  }

  // Si groupes (ex: Barre LED)
  fixture.channels.forEach((item) => {
    if (item.type === "group") {
      // On crée X instances pour ce groupe
      for (let i = 0; i < item.instances; i++) {
        points.push({
          id: `${item.id}-${i}`,
          sourceId: item.id, // Réfère au groupe DMX (pour la couleur)
          label: `${item.label} (${i + 1})`,
        })
      }
    }
  })

  return points
}

export const getSourceValues = (
  fixture: DMXFixture,
  sourceId: string,
  universe: Uint8Array,
) => {
  // On cherche soit le groupe, soit la fixture elle-même
  const source = fixture.channels.find(
    (c) => (c.type === "group" && c.id === sourceId) || fixture.id === sourceId,
  )

  // Si c'est un groupe, on regarde ses sous-canaux
  const subChannels: FixtureChannel[] =
    source?.type === "group"
      ? source.channels
      : fixture.channels.filter((c) => c.type !== "group")

  const values = mapChannelValues(subChannels, fixture.startChannel, universe)

  // Extraction (exemple simplifié, à adapter selon tes données DMX réelles)
  const r = values.red?.value ?? 0
  const g = values.green?.value ?? 0
  const b = values.blue?.value ?? 0

  // Si on a du RGB, on convertit en Hex, sinon blanc
  //const hasRGB = [r, g, b].every((c) => c !== undefined)

  const intensity = values.intensity?.value ?? Math.max(r, g, b)
  const strobe = values.strobe?.value ?? 0

  return {
    intensity,
    color: `rgb(${r}, ${g}, ${b})`,
    strobe,
  }
}

export const mapChannelValues = (
  channels: FixtureChannel[],
  startChannel: number,
  universe: Uint8Array,
) =>
  channels.reduce(
    (acc, curr) => {
      const addr = startChannel + curr.offset
      return {
        ...acc,
        [curr.type]: {
          addr,
          value: universe[addr - 1],
        },
      }
    },
    {} as Partial<
      Record<FixtureChannel["type"], { addr: number; value: number }>
    >,
  )

export const getFixtureIntensityChannels = (
  fixture: DMXFixture,
): FixtureChannel[] => {
  // 1. Chercher d'abord un Master Intensity à la racine uniquement
  const rootIntensity = fixture.channels.find(
    (ch) => ch.type === "intensity",
  ) as FixtureChannel | undefined

  let targetChannels: FixtureChannel[] = []

  if (rootIntensity) {
    targetChannels = [rootIntensity]
  } else {
    // Sinon, on cherche récursivement dans les groupes (Intensités ou RGBW)
    const colorTypes = ["intensity", "red", "green", "blue", "white"]

    const collect = (
      items: (FixtureChannel | FixtureChannelGroup)[],
    ): FixtureChannel[] =>
      items.reduce((acc, item) => {
        if (item.type === "group") {
          acc.push(...collect(item.channels))
        } else if (colorTypes.includes(item.type)) {
          acc.push(item)
        }
        return acc
      }, [] as FixtureChannel[])

    targetChannels = collect(fixture.channels)
  }

  return targetChannels
}
