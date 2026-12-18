import type { FixtureDefinition } from "@/lib/types"
import { convertOflFixture } from "./convert"
import { oflFixtureSchema, type OflFixture } from "./schema"

/** Written by `scripts/bundle-fixtures.mjs`, so it works without internet. */
const LIBRARY_URL = "/open-fixture-library/fixtures.bin"

interface LibraryFile {
  date: string
  manufacturers: Record<string, string>
  fixtures: {
    key: string
    name: string
    shortName?: string
    categories?: string[]
    modes: { name: string }[]
  }[]
}

export interface LibraryEntry {
  /** "manufacturer/fixture" */
  key: string
  name: string
  manufacturer: string
  categories: string[]
  /** Lower case, all that a search looks at. */
  searchText: string
  /** As in the library: checked when it is chosen. */
  json: unknown
}

export interface FixtureLibrary {
  /** Day of the copy shipped with the app. */
  date: string
  entries: LibraryEntry[]
}

export interface LibraryMode {
  name: string
  definition: FixtureDefinition
}

export function readLibrary(file: LibraryFile): FixtureLibrary {
  return {
    date: file.date,
    entries: file.fixtures.map((fixture) => {
      const manufacturer =
        file.manufacturers[fixture.key.split("/")[0]] ?? "Unknown"
      const categories = fixture.categories ?? []
      return {
        key: fixture.key,
        name: fixture.name,
        manufacturer,
        categories,
        searchText: [
          manufacturer,
          fixture.name,
          fixture.shortName ?? "",
          ...categories,
        ]
          .join(" ")
          .toLowerCase(),
        json: fixture,
      }
    }),
  }
}

let loading: Promise<FixtureLibrary> | null = null

/** Read once, the first time it is needed. */
export function loadLibrary(): Promise<FixtureLibrary> {
  loading ??= fetchLibrary().catch((error: unknown) => {
    loading = null
    throw error
  })
  return loading
}

async function fetchLibrary() {
  const response = await fetch(LIBRARY_URL)
  if (!response.ok || !response.body) {
    throw new Error(`Fixture library not found (${response.status})`)
  }
  const unzipped = response.body.pipeThrough(new DecompressionStream("gzip"))
  return readLibrary((await new Response(unzipped).json()) as LibraryFile)
}

/** Fixtures matching every word, those whose name starts with it first. */
export function searchLibrary(
  entries: LibraryEntry[],
  query: string,
): LibraryEntry[] {
  const text = query.trim().toLowerCase()
  if (!text) return entries
  const words = text.split(/\s+/)
  const found = entries.filter(({ searchText }) =>
    words.every((word) => searchText.includes(word)),
  )
  const isStart = ({ name, manufacturer }: LibraryEntry) =>
    name.toLowerCase().startsWith(text) ||
    `${manufacturer} ${name}`.toLowerCase().startsWith(text)
  return [...found.filter(isStart), ...found.filter((entry) => !isStart(entry))]
}

/** The modes of a fixture, ready to be patched. */
export function libraryModes(entry: LibraryEntry): LibraryMode[] {
  return toModes(oflFixtureSchema.parse(entry.json), entry)
}

const toModes = (
  fixture: OflFixture,
  origin: { key: string; manufacturer: string },
): LibraryMode[] =>
  fixture.modes.map((mode) => ({
    name: mode.name,
    definition: convertOflFixture(fixture, mode, origin),
  }))

/**
 * Reads a fixture downloaded from the website of the library ("Open Fixture
 * Library JSON"), for one that is newer than the copy shipped with the app.
 */
export function readLibraryFile(text: string, fileName: string): LibraryEntry {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error("This file is not an Open Fixture Library fixture.")
  }
  const result = oflFixtureSchema.safeParse(json)
  if (!result.success) {
    throw new Error("This file is not an Open Fixture Library fixture.")
  }
  // The manufacturer is not in the file, only on the page of the fixture.
  const { name, categories } = result.data
  return {
    key: `file/${fileName.replace(/\.json$/i, "")}`,
    name,
    manufacturer: "From a file",
    categories,
    searchText: name.toLowerCase(),
    json,
  }
}
