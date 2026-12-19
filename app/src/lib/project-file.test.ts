/// <reference types="node" />
import { MEASURED_FROM, measureFixture } from "@/lib/stage-measure"
import {
  CURRENT_SCHEMA_VERSION,
  ProjectFileError,
  parseProjectFile,
  serializeBackup,
  serializeProject,
} from "@/lib/project-file"
import type { SceneGraph } from "@/lib/scene-graph"
import type { Project } from "@/lib/types"
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

// Two made-up shows in the old formats: demo-v2 has its media on a network
// share, demo-v1 (no `schemaVersion`) has them on the C: drive.
const readFixture = (name: string) =>
  readFileSync(
    new URL(`../../tests/fixtures/${name}`, import.meta.url),
    "utf-8",
  )

const FIXTURES = [
  {
    name: "demo-v2.theatre",
    version: 2,
    counts: { fixtures: 3, presets: 11, scenes: 9, mediaAssets: 32 },
    cueList: [
      "go:1",
      "line:2",
      "line:2 line:3 line:0",
      "line:1",
      "line:2",
      "line:3",
      "line:1",
      "line:3",
      "line:3",
    ],
  },
  {
    name: "demo-v1.theatre",
    version: 1,
    counts: { fixtures: 3, presets: 2, scenes: 4, mediaAssets: 4 },
    cueList: ["go:2 line:2", "line:0 +5:1", "line:2", "+0:1 go:1"],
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

describe.each(FIXTURES)(
  "project $name",
  ({ name, version, counts, cueList }) => {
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
      expect(saved.schemaVersion).toBe(CURRENT_SCHEMA_VERSION)
    })

    it("keeps everything but its scenes and its places", () => {
      const { project } = parseProjectFile(text, OTHER_DRIVE)
      const saved = JSON.parse(serializeProject(project, OTHER_DRIVE))
      // Older channel groups get the id they lacked.
      const expected = withGroupIdsFrom(saved, structuredClone(raw)) as {
        fixtures: unknown[]
      }
      expect(saved).toEqual({
        ...expected,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        fixtures: expected.fixtures.map(measureFixture),
        stage: MEASURED_FROM.stage,
        setPieces: [],
        scenes: project.scenes,
      })
    })

    it("converts every node that does something to an action", () => {
      const { project, conversion } = parseProjectFile(text, OTHER_DRIVE)
      // Nothing to check but the fades of the sounds, which had no effect.
      for (const note of conversion!.notes) {
        expect(note).toMatch(/the fades set on its sounds .* are now applied/)
      }
      const graphs = raw.scenes as SceneGraph[]
      project.scenes.forEach((scene, i) => {
        const { id, name, nodes } = graphs[i]
        expect(scene).toMatchObject({ id, name })
        const actions = scene.cues.flatMap((cue) => cue.actions)
        const played = nodes.filter(
          ({ data }) => !["start", "delay", "trigger"].includes(data.type),
        )
        expect(new Set(actions.map((a) => a.id))).toEqual(
          new Set(played.map((n) => n.id)),
        )
        for (const action of actions) {
          const { label: _, ...settings } = played.find(
            (n) => n.id === action.id,
          )!.data
          expect(action).toMatchObject(settings)
        }
      })
    })

    it("makes one list of cues, without the GO that only ended a scene", () => {
      const { project } = parseProjectFile(text, OTHER_DRIVE)
      const summary = project.scenes.map(({ cues }) =>
        cues
          .map(({ trigger, actions }) => {
            const when =
              trigger.type === "follow"
                ? `+${trigger.delay}`
                : trigger.line
                  ? "line"
                  : "go"
            return `${when}:${actions.length}`
          })
          .join(" "),
      )
      expect(summary).toEqual(cueList)
    })

    it("gives back the same project after save → load", () => {
      const { project } = parseProjectFile(text, OTHER_DRIVE)
      const reloaded = parseProjectFile(
        serializeProject(project, OTHER_DRIVE),
        OTHER_DRIVE,
      )
      expect(reloaded.project).toEqual(project)
      expect(reloaded.warnings).toEqual([])
      // Converted once: a file with cues is opened as it is.
      expect(reloaded.conversion).toBeUndefined()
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
  },
)

describe("media paths of a project", () => {
  // The media of demo-v1 are under C:\Users\Demo (Music, Videos, Pictures).
  const text = readFixture("demo-v1.theatre")
  const original = localUrls(parseProjectFile(text, OTHER_DRIVE).project)
  const showPath = "C:\\Users\\Demo\\Shows\\demo-v1.theatre"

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
    // The C:\Users\Demo folder copied as is to E:\Backup\Demo.
    const moved = parseProjectFile(
      saved,
      "E:\\Backup\\Demo\\Shows\\demo-v1.theatre",
    )
    expect(localUrls(moved.project)).toEqual(
      original.map((url) => url.replace("C:\\Users\\Demo", "E:\\Backup\\Demo")),
    )
  })

  it("stay absolute on a network share", () => {
    const { project } = parseProjectFile(
      readFixture("demo-v2.theatre"),
      OTHER_DRIVE,
    )
    const saved = JSON.parse(serializeProject(project, OTHER_DRIVE)) as Project
    for (const url of localUrls(saved)) {
      expect(url).toMatch(/^\\\\nas\.example\\/)
    }
  })
})

describe("files that cannot be opened", () => {
  const demo = () =>
    JSON.parse(readFixture("demo-v2.theatre")) as Record<string, unknown>

  it("accepts a UTF-8 byte order mark", () => {
    const text = "\uFEFF" + readFixture("demo-v1.theatre")
    expect(() => parseProjectFile(text, OTHER_DRIVE)).not.toThrow()
  })

  it("rejects an empty file", () => {
    expectFileError(() => parseProjectFile("  \n", OTHER_DRIVE), /empty/)
  })

  it("rejects a file cut in the middle of a save", () => {
    const text = readFixture("demo-v2.theatre")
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
    const text = JSON.stringify({ ...demo(), schemaVersion: 99 })
    const error = expectFileError(
      () => parseProjectFile(text, OTHER_DRIVE),
      /newer version/,
    )
    expect(error.details).toContain("99")
  })

  it.each([0, -1, 1.5, "2"])("rejects the format version %j", (version) => {
    const text = JSON.stringify({ ...demo(), schemaVersion: version })
    expectFileError(
      () => parseProjectFile(text, OTHER_DRIVE),
      /unknown format version/,
    )
  })

  it("names the scene and node holding an invalid value in an older file", () => {
    const project = demo() as unknown as { scenes: SceneGraph[] }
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

  it("names the scene and cue holding an invalid value", () => {
    const { project } = parseProjectFile(
      readFixture("demo-v2.theatre"),
      OTHER_DRIVE,
    )
    const scene = project.scenes.find((s) => s.name === "Storm")!
    const actions = scene.cues[0].actions
    const index = actions.findIndex((a) => a.type === "audio")
    ;(actions[index] as { volume: number }).volume = 3

    const error = expectFileError(
      () =>
        parseProjectFile(serializeProject(project, OTHER_DRIVE), OTHER_DRIVE),
      /1 invalid value/,
    )
    expect(error.details).toBe(
      `Scene "Storm", cue 1, action ${index + 1}: volume must be at most 1, but is 3`,
    )
  })
})

describe("broken references", () => {
  it("are reported without preventing the project from opening", () => {
    const project = JSON.parse(readFixture("demo-v2.theatre")) as Omit<
      Project,
      "scenes"
    > & { scenes: SceneGraph[] }
    const used = project.scenes
      .flatMap((scene) => scene.nodes)
      .find((node) => node.data.type === "light-preset")!
    const { presetId } = used.data as { presetId: string }
    project.presets = project.presets.filter((p) => p.id !== presetId)

    const { warnings } = parseProjectFile(JSON.stringify(project), OTHER_DRIVE)
    expect(warnings.length).toBeGreaterThan(0)
    expect(warnings[0]).toMatch(/cue 1 uses a preset that no longer exists/)
  })
})
