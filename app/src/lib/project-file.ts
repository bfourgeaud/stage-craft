import { upgradeFixture } from "@/lib/fixture-upgrade"
import { toAbsoluteMediaPath, toRelativeMediaPath } from "@/lib/project-paths"
import { projectSchema } from "@/lib/project-schema"
import { MEASURED_FROM, measureFixture } from "@/lib/stage-measure"
import {
  chainScenes,
  separateScenesSchema,
  type SeparateScene,
} from "@/lib/scene-chain"
import { convertSceneGraph, sceneGraphsSchema } from "@/lib/scene-graph"
import type { CueAction, Project } from "@/lib/types"
import type { z } from "zod"

const MAX_LISTED_PROBLEMS = 20

/** Files without a version are version 1. */
export const CURRENT_SCHEMA_VERSION = 6

/** Each entry brings a file from its version (the key) to the next one. */
const MIGRATIONS: Record<
  number,
  (project: Json, report: ConversionReport) => Json
> = {
  // Version 2 lets media paths be relative to the project file. The absolute
  // paths of version 1 are still valid: they become relative at the next save.
  1: (project) => project,

  // Version 3 replaces the graph of nodes of a scene with a list of cues.
  2: (project, report) => {
    const result = sceneGraphsSchema.safeParse({
      scenes: project.scenes ?? [],
    })
    if (!result.success) throw invalidValues(result.error.issues, project)

    const scenes: SeparateScene[] = []
    for (const graph of result.data.scenes) {
      const { scene, notes } = convertSceneGraph(graph)
      scenes.push(scene)
      report.notes.push(
        ...notes.map((note) => `Scene "${scene.name}": ${note}`),
      )
    }
    return { ...project, scenes }
  },

  // Version 4 makes one list of the cues of all the scenes: the first cue of a
  // scene says how it starts.
  3: (project, report) => {
    const result = separateScenesSchema.safeParse({
      scenes: project.scenes ?? [],
    })
    if (!result.success) throw invalidValues(result.error.issues, project)

    const { scenes, notes } = chainScenes(result.data.scenes)
    report.notes.push(...notes)
    report.scenes = scenes.map(({ name, cues }) => ({
      name,
      cues: cues.length,
      gos: cues.filter((cue) => cue.trigger.type === "go").length,
    }))
    return { ...project, scenes }
  },

  // Version 5 describes what the channels of a fixture do, value by value, as
  // the Open Fixture Library does. A channel without it keeps the usual
  // behaviour of its type.
  4: (project) => ({
    ...project,
    ...(Array.isArray(project.fixtures) && {
      fixtures: project.fixtures.map(upgradeFixture),
    }),
  }),

  // Version 6 measures the stage in metres. It was always drawn 10 m wide, in
  // 16:9, with the places in % of it.
  5: (project) => ({
    ...project,
    stage: MEASURED_FROM.stage,
    ...(Array.isArray(project.fixtures) && {
      fixtures: project.fixtures.map(measureFixture),
    }),
  }),
}

/** What the conversion of an older file did, to show to the user. */
export interface ConversionReport {
  scenes: { name: string; cues: number; gos: number }[]
  /** What does not play exactly as before, or was left out. */
  notes: string[]
}

/** A project file that cannot be opened, with a message written for the user. */
export class ProjectFileError extends Error {
  details?: string

  constructor(message: string, details?: string) {
    super(message)
    this.name = "ProjectFileError"
    this.details = details
  }
}

export interface LoadedProject {
  project: Project
  /** Problems that do not prevent opening the project, e.g. a deleted preset. */
  warnings: string[]
  /** Set when the scenes of an older file were converted. */
  conversion?: ConversionReport
}

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** The version lives in the file only: the project in memory is always current. */
const migrateProject = ({ schemaVersion = 1, ...project }: Json) => {
  const version = schemaVersion as number
  if (!Number.isInteger(version) || version < 1) {
    throw new ProjectFileError(
      "This file has an unknown format version and was not opened.",
      `schemaVersion is ${JSON.stringify(schemaVersion)}`,
    )
  }
  if (version > CURRENT_SCHEMA_VERSION) {
    throw new ProjectFileError(
      "This project was saved by a newer version of StageCraft. Update the app to open it.",
      `File version ${version}, supported up to ${CURRENT_SCHEMA_VERSION}`,
    )
  }

  const report: ConversionReport = { scenes: [], notes: [] }
  let migrated: Json = project
  for (let from = version; from < CURRENT_SCHEMA_VERSION; from++) {
    migrated = MIGRATIONS[from](migrated, report)
  }
  return { migrated, report }
}

const invalidValues = (issues: z.core.$ZodIssue[], raw: unknown) =>
  new ProjectFileError(
    `This project has ${issues.length} invalid ${issues.length > 1 ? "values" : "value"} and was not opened. The file has not been changed.`,
    formatIssues(issues, raw),
  )

const mapLocalMedia = (project: Project, map: (url: string) => string) => ({
  ...project,
  mediaAssets: project.mediaAssets.map((asset) =>
    asset.source === "local" ? { ...asset, url: map(asset.url) } : asset,
  ),
})

/** The content of a `.theatre` file, its media paths being already as stored. */
export const stringifyProject = (project: Project) =>
  JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION, ...project }, null, 2)

/** The content to write at `projectPath`, with media paths relative to it. */
export const serializeProject = (project: Project, projectPath: string) =>
  stringifyProject(
    mapLocalMedia(project, (url) => toRelativeMediaPath(projectPath, url)),
  )

/**
 * Folder of the backups, next to the project file. Same value as
 * `BACKUP_FOLDER` in `project_file.rs`, which names and rotates the files.
 */
const BACKUP_FOLDER = "Backups"

/**
 * The content of a backup of the project saved at `projectPath`: its media
 * paths are relative to the backup folder, so a backup opens as it is.
 */
export const serializeBackup = (project: Project, projectPath: string) => {
  const separator = projectPath.includes("\\") ? "\\" : "/"
  const folder = projectPath.split(/[\\/]/).slice(0, -1)
  // Only the folder matters for relative paths: the file name is a placeholder.
  const backupPath = [...folder, BACKUP_FOLDER, "backup.theatre"].join(
    separator,
  )
  return serializeProject(project, backupPath)
}

/**
 * Builds a project from the content of the `.theatre` file at `projectPath`,
 * or explains why it cannot.
 */
export function parseProjectFile(
  text: string,
  projectPath: string,
): LoadedProject {
  const content = text.replace(/^\uFEFF/, "")
  if (!content.trim()) {
    throw new ProjectFileError(
      "This file is empty. It may have been damaged while saving.",
    )
  }

  let raw: unknown
  try {
    raw = JSON.parse(content)
  } catch (error) {
    throw new ProjectFileError(
      "This file is damaged or is not a StageCraft project: its content cannot be read.",
      error instanceof Error ? error.message : String(error),
    )
  }

  if (!isObject(raw) || !("name" in raw || "scenes" in raw)) {
    throw new ProjectFileError("This file is not a StageCraft project.")
  }

  const { migrated, report } = migrateProject(raw)
  const result = projectSchema.safeParse(migrated)
  if (!result.success) {
    throw invalidValues(result.error.issues, migrated)
  }

  return {
    project: mapLocalMedia(result.data, (url) =>
      toAbsoluteMediaPath(projectPath, url),
    ),
    warnings: findBrokenReferences(result.data),
    conversion: report.scenes.length > 0 ? report : undefined,
  }
}

const formatIssues = (issues: z.core.$ZodIssue[], raw: unknown) => {
  const lines = issues
    .slice(0, MAX_LISTED_PROBLEMS)
    .map((issue) => describeIssue(issue, raw))
  if (issues.length > MAX_LISTED_PROBLEMS) {
    lines.push(`…and ${issues.length - MAX_LISTED_PROBLEMS} more`)
  }
  return lines.join("\n")
}

const LOCATIONS: Record<string, { label: string; nameKey: string }> = {
  fixtures: { label: "Fixture", nameKey: "name" },
  presets: { label: "Preset", nameKey: "label" },
  scenes: { label: "Scene", nameKey: "name" },
  mediaAssets: { label: "Media", nameKey: "name" },
  setPieces: { label: "Set piece", nameKey: "name" },
}

/** "Scene "Act 1", cue 2, action 1: volume must be at most 1" */
const describeIssue = (issue: z.core.$ZodIssue, raw: unknown) => {
  const places: string[] = []
  const fields: string[] = []
  let current: unknown = raw
  let parentKey: PropertyKey | undefined

  issue.path.forEach((key, index) => {
    const next = (current as Json | undefined)?.[key as string]
    const entity =
      typeof key === "number" ? nameEntity(parentKey, key, next) : null
    // "scenes" followed by an index is said by the entity name: Scene "Act 1".
    const isCollection =
      typeof issue.path[index + 1] === "number" &&
      (NESTED.has(String(key)) || String(key) in LOCATIONS)

    if (entity) places.push(entity)
    else if (typeof key === "number") fields.push(`#${key + 1}`)
    else if (!isCollection) fields.push(String(key))

    parentKey = key
    current = next
  })

  const where = places.join(", ")
  const field = fields.filter((name) => name !== "data").join(" › ")
  const location = [where, field].filter(Boolean).join(": ")
  const problem = describeProblem(issue, current)
  return location ? `${location} ${problem}` : `The project ${problem}`
}

/** Lists inside a scene; "nodes" is only found in files older than the cues. */
const NESTED = new Set(["nodes", "cues", "actions"])

const nameEntity = (
  collection: PropertyKey | undefined,
  index: number,
  entity: unknown,
) => {
  const named = (label: string, name: unknown) =>
    typeof name === "string" && name
      ? `${label} "${name}"`
      : `${label} #${index + 1}`

  if (collection === "nodes") {
    return named("node", isObject(entity) ? nodeLabel(entity) : undefined)
  }
  if (collection === "cues") return `cue ${index + 1}`
  if (collection === "actions") return `action ${index + 1}`
  const location = LOCATIONS[String(collection)]
  if (!location) return null
  return named(
    location.label,
    isObject(entity) ? entity[location.nameKey] : undefined,
  )
}

const nodeLabel = (node: Json) =>
  isObject(node.data) ? node.data.label : undefined

const describeProblem = (issue: z.core.$ZodIssue, value: unknown) => {
  switch (issue.code) {
    case "invalid_type":
      return value === undefined
        ? "is missing"
        : `should be ${/^[aeiou]/.test(issue.expected) ? "an" : "a"} ${issue.expected}, but is ${JSON.stringify(value)}`
    case "too_small":
      return `must be at least ${issue.minimum}, but is ${JSON.stringify(value)}`
    case "too_big":
      return `must be at most ${issue.maximum}, but is ${JSON.stringify(value)}`
    case "invalid_value":
      return `must be one of ${issue.values.join(", ")}, but is ${JSON.stringify(value)}`
    case "invalid_union":
      return `is not recognised: ${JSON.stringify(value)}`
    case "invalid_key":
      return "has an invalid DMX channel index"
    default:
      return issue.message
  }
}

export const findBrokenReferences = (project: Project) => {
  const assetIds = new Set(project.mediaAssets.map((asset) => asset.id))
  const presetIds = new Set(project.presets.map((preset) => preset.id))

  const problemOf = (action: CueAction) => {
    if (action.type === "light-preset") {
      return action.presetId && !presetIds.has(action.presetId)
        ? "uses a preset that no longer exists."
        : null
    }
    return action.assetId && !assetIds.has(action.assetId)
      ? "uses a media that no longer exists."
      : null
  }

  return project.scenes.flatMap((scene) =>
    scene.cues.flatMap((cue, index) =>
      cue.actions
        .map(problemOf)
        .filter((problem) => problem !== null)
        .map((problem) => `Scene "${scene.name}", cue ${index + 1} ${problem}`),
    ),
  )
}
