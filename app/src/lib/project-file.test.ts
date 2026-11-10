import {
  ProjectFileError,
  parseProjectFile,
  serializeBackup,
  serializeProject,
} from "@/lib/project-file"
import type { Project } from "@/lib/types"
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

// The two real shows kept as fixtures: Passeport is a version 2 file with its
// media on a network share, PTLHQM a version 1 file (no `schemaVersion`) with
// its media on the C: drive.
const readFixture = (name: string) =>
  readFileSync(
    new URL(`../../tests/fixtures/${name}`, import.meta.url),
    "utf-8",
  )

const FIXTURES = [
  {
    name: "Passeport.theatre",
    version: 2,
    counts: { fixtures: 3, presets: 11, scenes: 9, mediaAssets: 32 },
  },
  {
    name: "PTLHQM.theatre",
    version: 1,
    counts: { fixtures: 3, presets: 2, scenes: 4, mediaAssets: 4 },
  },
]

// On a drive none of the media use: every media path stays absolute, so the
// file is written back as it was read.
const OTHER_DRIVE = "D:\\Shows\\show.theatre"

const expectFileError = (run: () => unknown, message: RegExp) => {
  let error: unknown
  try {
    run()
  } catch (caught) {
    error = caught
  }
  expect(error).toBeInstanceOf(ProjectFileError)
  expect((error as ProjectFileError).message).toMatch(message)
  return error as ProjectFileError
}

type Channels = { type?: string; id?: string; channels?: Channels }[]
type WithFixtures = { fixtures?: { channels?: Channels }[] }

/**
 * Copies into `raw` the ids generated on load for channel groups that had
 * none (files saved before groups had an id). Everything else is untouched.
 */
const withGroupIdsFrom = <T extends WithFixtures>(
  saved: WithFixtures,
  raw: T,
) => {
  const copy = (from: Channels = [], to: Channels = []) =>
    to.forEach((channel, index) => {
      if (channel.type !== "group") return
      if (channel.id === undefined) channel.id = from[index]?.id
      copy(from[index]?.channels, channel.channels)
    })
  raw.fixtures?.forEach((fixture, index) =>
    copy(saved.fixtures?.[index]?.channels, fixture.channels),
  )
  return raw
}

const localUrls = (project: Project) =>
  project.mediaAssets
    .filter((asset) => asset.source === "local")
    .map((asset) => asset.url)

describe.each(FIXTURES)("real project $name", ({ name, version, counts }) => {
  const text = readFixture(name)
  const raw = JSON.parse(text) as Record<string, unknown>

  it("is stored with the expected format version", () => {
    expect(raw.schemaVersion ?? 1).toBe(version)
  })

  it("loads without error or broken reference", () => {
    const { project, warnings } = parseProjectFile(text, OTHER_DRIVE)
    expect(warnings).toEqual([])
    expect(project.name).toBe(raw.name)
    expect(project.fixtures).toHaveLength(counts.fixtures)
    expect(project.presets).toHaveLength(counts.presets)
    expect(project.scenes).toHaveLength(counts.scenes)
    expect(project.mediaAssets).toHaveLength(counts.mediaAssets)
  })

  it("keeps the format version out of the project in memory", () => {
    const { project } = parseProjectFile(text, OTHER_DRIVE)
    expect(project).not.toHaveProperty("schemaVersion")
  })

  it("is saved in the current format version", () => {
    const { project } = parseProjectFile(text, OTHER_DRIVE)
    const saved = JSON.parse(serializeProject(project, OTHER_DRIVE))
    expect(saved.schemaVersion).toBe(2)
  })

  it("is written back unchanged when nothing was edited", () => {
    const { project } = parseProjectFile(text, OTHER_DRIVE)
    const saved = JSON.parse(serializeProject(project, OTHER_DRIVE))
    // The only change allowed: older channel groups get the id they lacked.
    const expected = withGroupIdsFrom(saved, structuredClone(raw))
    expect(saved).toEqual({ ...expected, schemaVersion: 2 })
  })

  it("gives back the same project after save → load", () => {
    const { project } = parseProjectFile(text, OTHER_DRIVE)
    const reloaded = parseProjectFile(
      serializeProject(project, OTHER_DRIVE),
      OTHER_DRIVE,
    )
    expect(reloaded.project).toEqual(project)
    expect(reloaded.warnings).toEqual([])
  })

  it("is stable over several save → load cycles", () => {
    const once = serializeProject(
      parseProjectFile(text, OTHER_DRIVE).project,
      OTHER_DRIVE,
    )
    let content = once
    for (let cycle = 0; cycle < 3; cycle++) {
      const { project } = parseProjectFile(content, OTHER_DRIVE)
      content = serializeProject(project, OTHER_DRIVE)
    }
    expect(content).toBe(once)
  })

  it("opens a backup with the same media paths", () => {
    const { project } = parseProjectFile(text, OTHER_DRIVE)
    const backup = serializeBackup(project, OTHER_DRIVE)
    const reloaded = parseProjectFile(
      backup,
      "D:\\Shows\\Backups\\show.theatre",
    )
    expect(reloaded.project).toEqual(project)
  })
})

describe("media paths of a real project", () => {
  // PTLHQM's media are under C:\Users\Benjamin (Music, Videos, Pictures).
  const text = readFixture("PTLHQM.theatre")
  const original = localUrls(parseProjectFile(text, OTHER_DRIVE).project)
  const showPath = "C:\\Users\\Benjamin\\Shows\\PTLHQM.theatre"

  it("are relative to the project in the file", () => {
    const { project } = parseProjectFile(text, showPath)
    const saved = JSON.parse(serializeProject(project, showPath)) as Project
    const stored = localUrls(saved)
    expect(stored.length).toBeGreaterThan(0)
    for (const url of stored) {
      expect(url).toMatch(/^\.\.\//)
      expect(url).not.toContain("\\")
    }
  })

  it("are absolute again once the project is reloaded", () => {
    const { project } = parseProjectFile(text, showPath)
    const reloaded = parseProjectFile(
      serializeProject(project, showPath),
      showPath,
    )
    expect(localUrls(reloaded.project)).toEqual(original)
    expect(reloaded.project).toEqual(project)
  })

  it("follow the project when the whole folder is moved", () => {
    const { project } = parseProjectFile(text, showPath)
    const saved = serializeProject(project, showPath)
    // The C:\Users\Benjamin folder copied as is to E:\Backup\Benjamin.
    const moved = parseProjectFile(
      saved,
      "E:\\Backup\\Benjamin\\Shows\\PTLHQM.theatre",
    )
    expect(localUrls(moved.project)).toEqual(
      original.map((url) =>
        url.replace("C:\\Users\\Benjamin", "E:\\Backup\\Benjamin"),
      ),
    )
  })

  it("stay absolute on a network share", () => {
    const { project } = parseProjectFile(
      readFixture("Passeport.theatre"),
      OTHER_DRIVE,
    )
    const saved = JSON.parse(serializeProject(project, OTHER_DRIVE)) as Project
    for (const url of localUrls(saved)) {
      expect(url).toMatch(/^\\\\truenas\.home\\/)
    }
  })
})

describe("files that cannot be opened", () => {
  const passeport = () =>
    JSON.parse(readFixture("Passeport.theatre")) as Record<string, unknown>

  it("accepts a UTF-8 byte order mark", () => {
    const text = "\uFEFF" + readFixture("PTLHQM.theatre")
    expect(() => parseProjectFile(text, OTHER_DRIVE)).not.toThrow()
  })

  it("rejects an empty file", () => {
    expectFileError(() => parseProjectFile("  \n", OTHER_DRIVE), /empty/)
  })

  it("rejects a file cut in the middle of a save", () => {
    const text = readFixture("Passeport.theatre")
    expectFileError(
      () => parseProjectFile(text.slice(0, text.length / 2), OTHER_DRIVE),
      /damaged/,
    )
  })

  it("rejects JSON that is not a project", () => {
    expectFileError(
      () => parseProjectFile('{"foo": 1}', OTHER_DRIVE),
      /not a StageCraft project/,
    )
    expectFileError(
      () => parseProjectFile("[1, 2]", OTHER_DRIVE),
      /not a StageCraft project/,
    )
  })

  it("rejects a file from a newer version of the app", () => {
    const text = JSON.stringify({ ...passeport(), schemaVersion: 99 })
    const error = expectFileError(
      () => parseProjectFile(text, OTHER_DRIVE),
      /newer version/,
    )
    expect(error.details).toContain("99")
  })

  it.each([0, -1, 1.5, "2"])("rejects the format version %j", (version) => {
    const text = JSON.stringify({ ...passeport(), schemaVersion: version })
    expectFileError(
      () => parseProjectFile(text, OTHER_DRIVE),
      /unknown format version/,
    )
  })

  it("names the scene and node holding an invalid value", () => {
    const project = passeport() as unknown as Project
    const scene = project.scenes.find((s) =>
      s.nodes.some((n) => n.data.type === "audio"),
    )!
    const node = scene.nodes.find((n) => n.data.type === "audio")!
    ;(node.data as { volume: number }).volume = 3

    const error = expectFileError(
      () => parseProjectFile(JSON.stringify(project), OTHER_DRIVE),
      /1 invalid value/,
    )
    expect(error.details).toContain(`Scene "${scene.name}"`)
    expect(error.details).toContain(`node "${node.data.label}"`)
    expect(error.details).toContain("must be at most 1, but is 3")
  })
})

describe("broken references", () => {
  it("are reported without preventing the project from opening", () => {
    const project = JSON.parse(readFixture("Passeport.theatre")) as Project
    const used = project.scenes
      .flatMap((scene) => scene.nodes)
      .find((node) => node.data.type === "light-preset")!
    const presetId = (used.data as { presetId: string }).presetId
    project.presets = project.presets.filter((p) => p.id !== presetId)

    const { warnings } = parseProjectFile(JSON.stringify(project), OTHER_DRIVE)
    expect(warnings.length).toBeGreaterThan(0)
    expect(warnings[0]).toMatch(/uses a preset that no longer exists/)
  })
})
