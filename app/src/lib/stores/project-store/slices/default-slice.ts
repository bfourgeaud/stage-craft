// src/lib/stores/project/slices/media-slice.ts
import { Project } from "@/lib/types"
import { readTextFile } from "@tauri-apps/plugin-fs"
import { Draft } from "immer"
import { v4 as uuid } from "uuid"
import { ProjectState, ProjectStateCreator } from "../types"

import { DEFAULT_PROJECT, Events } from "@/lib/constants"
import {
  LoadedProject,
  parseProjectFile,
  ProjectFileError,
  serializeBackup,
  serializeProject,
  stringifyProject,
} from "@/lib/project-file"
import { showConversion } from "@/lib/project-conversion"
import { planProjectPack } from "@/lib/project-pack"
import { runTask } from "@/lib/stores/activity-store"
import { alertDialog, confirmDialog } from "@/lib/stores/dialog-store"
import {
  checkMediaFiles,
  useMediaStatusStore,
} from "@/lib/stores/media-status-store"
import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { toast } from "sonner"
import {
  errorMessage,
  notify,
  notifyPromise,
  useNotificationStore,
} from "@/lib/stores/notification-store"
import {
  open as openDialog,
  save as saveDialog,
} from "@tauri-apps/plugin-dialog"

export interface DefaultSlice {
  project: Project | null
  currentPath: string | null
  isDirty: boolean

  // Actions Globales
  setProject: (project: Project | null, path?: string) => void
  /** Opens a project recovered after a crash: its changes are still unsaved. */
  restore: (project: Project, path: string | null) => void

  // Actions de fichiers
  create: (name: string, description: string) => void
  save: () => Promise<void>
  saveAs: () => Promise<void>
  /** Resolves with true only if a project was actually opened. */
  open: () => Promise<boolean>
  /** Same, for a file already known. */
  openPath: (path: string) => Promise<boolean>
  autoLoadLast: () => Promise<void>
  exportPack: () => Promise<void>
  /** Resolves with true only if a project was actually imported and opened. */
  importPack: () => Promise<boolean>
}

const PACK_EXTENSION = "theatrepack"
const PACK_FILTERS = [{ name: "StageCraft Pack", extensions: [PACK_EXTENSION] }]

const showProjectError = (title: string, error: unknown) =>
  alertDialog({
    title,
    description: errorMessage(error),
    details: error instanceof ProjectFileError ? error.details : undefined,
  })

/** A pack can take minutes on a slow share: shows how far it has gone. */
const runPackTask = async <T>(
  label: string,
  key: string,
  task: () => Promise<T>,
) => {
  toast.loading(label, { id: key })
  const unlisten = await listen<{ done: number; total: number }>(
    Events.PROJECT_PACK_PROGRESS,
    ({ payload: { done, total } }) => {
      const percent = total > 0 ? Math.floor((done / total) * 100) : 0
      toast.loading(label, { id: key, description: `${percent} %` })
    },
  )
  try {
    return await runTask(label, task)
  } finally {
    unlisten()
    toast.dismiss(key)
  }
}

const PROJECT_WARNINGS_KEY = "project-warnings"
const MAX_LISTED_WARNINGS = 5

const readProjectFile = async (path: string) => {
  let text: string
  try {
    text = await readTextFile(path)
  } catch (error) {
    throw new ProjectFileError(
      "This file could not be read. Check that it still exists and that you have access to it.",
      errorMessage(error),
    )
  }
  return parseProjectFile(text, path)
}

const reportProjectWarnings = (warnings: string[]) => {
  if (warnings.length === 0) {
    useNotificationStore.getState().resolve(PROJECT_WARNINGS_KEY)
    return
  }
  const hidden = warnings.length - MAX_LISTED_WARNINGS
  notify({
    severity: "warning",
    source: "project",
    key: PROJECT_WARNINGS_KEY,
    title: `Project opened with ${warnings.length} broken ${warnings.length > 1 ? "references" : "reference"}`,
    detail: [
      ...warnings.slice(0, MAX_LISTED_WARNINGS),
      ...(hidden > 0 ? [`…and ${hidden} more`] : []),
    ].join("\n"),
  })
}

interface SaveOutcome {
  /** Copy of the file as it was before its conversion to a newer format. */
  originalKept: string | null
  backupError: string | null
}

const BACKUP_WARNING_KEY = "project-backup"

/**
 * Saved atomically by Rust (temporary file, then rename): a crash during the
 * save cannot damage the file. A backup goes to the `Backups` folder.
 */
const writeProjectFile = async (path: string, project: Project) => {
  try {
    const { originalKept, backupError } = await notifyPromise(
      () =>
        invoke<SaveOutcome>("save_project_file", {
          path,
          content: serializeProject(project, path),
          backupContent: serializeBackup(project, path),
        }),
      {
        source: "project",
        key: "project-save",
        loading: "Saving project…",
        success: `Saved "${project.name}"`,
        error: `Could not save "${project.name}"`,
      },
    )
    if (originalKept) {
      notify({
        severity: "info",
        source: "project",
        key: "project-original",
        title: "Project saved in the new format",
        detail: `The original is kept as ${originalKept.split(/[\\/]/).pop()}`,
      })
    }
    if (backupError) {
      notify({
        severity: "warning",
        source: "project",
        key: BACKUP_WARNING_KEY,
        title: "Project saved, but its backup could not be written",
        detail: backupError,
      })
    } else {
      useNotificationStore.getState().resolve(BACKUP_WARNING_KEY)
    }
    return true
  } catch (error) {
    console.error("Failed to save project:", error)
    return false
  }
}

/** Not awaited by the opening: the dialog stays until the user answers. */
const reportConversion = async (
  { project, conversion }: LoadedProject,
  get: () => ProjectState,
) => {
  if (!conversion) return
  const wantsSave = await showConversion(project.name, conversion)
  // Another project may have been opened behind the dialog.
  if (wantsSave && get().project?.id === project.id) await get().save()
}

const openFromPath = async (path: string, get: () => ProjectState) => {
  let loaded: LoadedProject
  try {
    loaded = await runTask("Opening project…", () => readProjectFile(path))
  } catch (error) {
    // The project currently open, if any, stays untouched.
    await showProjectError("Could not open the project", error)
    return false
  }

  get().setProject(loaded.project, path)
  notify({
    severity: "success",
    source: "project",
    key: "project-open",
    title: `Opened "${loaded.project.name}"`,
  })
  reportProjectWarnings(loaded.warnings)
  // Not awaited: a slow network share must not delay the opening.
  void useMediaStatusStore.getState().check(loaded.project.mediaAssets)
  void reportConversion(loaded, get)
  return true
}

export const createDefaultProjectSlice: ProjectStateCreator<DefaultSlice> = (
  set,
  get,
) => ({
  project: null,
  currentPath: null,
  isDirty: false,

  create: (name, desc) => {
    set((state) => {
      state.project = {
        ...DEFAULT_PROJECT,
        id: uuid(),
        name,
        description: desc,
      }
      state.isDirty = false
    })
    useMediaStatusStore.getState().reset()
  },

  setProject: (project, path) => {
    set((state: Draft<ProjectState>) => {
      state.project = project ? { ...DEFAULT_PROJECT, ...project } : null
      state.currentPath = path ?? null
      state.isDirty = false
    })
    useMediaStatusStore.getState().reset()
  },

  restore: (project, path) => {
    get().setProject(project, path ?? undefined)
    set({ isDirty: true })
    void useMediaStatusStore.getState().check(project.mediaAssets)
  },

  save: async () => {
    const { project, currentPath, saveAs } = get()
    if (!project) return
    if (!currentPath) return saveAs()

    if (await writeProjectFile(currentPath, project)) {
      set({ isDirty: false })
    }
  },

  saveAs: async () => {
    const { project } = get()
    if (!project) return

    const path = await saveDialog({
      filters: [{ name: "Theatre Project", extensions: ["theatre"] }],
      defaultPath: `${project.name}.theatre`,
    })

    if (path && (await writeProjectFile(path, project))) {
      set({ currentPath: path, isDirty: false })
      localStorage.setItem("last_project_path", path)
    }
  },

  open: async () => {
    const path = await openDialog({
      multiple: false,
      filters: [{ name: "Theatre Project", extensions: ["theatre"] }],
    })

    if (!path || typeof path !== "string") return false
    return openFromPath(path, get)
  },

  openPath: (path) => openFromPath(path, get),

  autoLoadLast: async () => {
    const lastPath = localStorage.getItem("last_project_path")
    if (lastPath) {
      try {
        const loaded = await readProjectFile(lastPath)
        get().setProject(loaded.project, lastPath)
        void reportConversion(loaded, get)
      } catch (e) {
        console.warn("Impossible de charger le dernier projet", e)
      }
    }
  },

  exportPack: async () => {
    const { project } = get()
    if (!project) return

    const destination = await saveDialog({
      filters: PACK_FILTERS,
      defaultPath: `${project.name}.${PACK_EXTENSION}`,
    })
    if (!destination) return

    try {
      const local = project.mediaAssets.filter((a) => a.source === "local")
      const statuses = await runTask("Checking media files…", () =>
        checkMediaFiles(local.map((asset) => asset.url)),
      )
      const missing = local.filter((_, i) => statuses[i] !== "found")

      if (
        missing.length > 0 &&
        !(await confirmDialog({
          title: `${missing.length} media ${missing.length > 1 ? "files" : "file"} not found`,
          description:
            "They will not be in the pack, and whoever opens it will be asked to locate them.",
          details: missing.map((asset) => asset.url).join("\n"),
          severity: "warning",
          confirmLabel: "Export without them",
        }))
      ) {
        return
      }

      const pack = planProjectPack(
        project,
        new Set(missing.map((asset) => asset.id)),
      )
      await runPackTask("Exporting pack…", "project-pack", () =>
        invoke("export_project_pack", {
          destination,
          projectFileName: pack.projectFileName,
          projectJson: stringifyProject(pack.project),
          files: pack.files,
        }),
      )
      notify({
        severity: "success",
        source: "project",
        key: "project-pack",
        title: `Exported "${project.name}"`,
      })
    } catch (error) {
      await showProjectError("Could not export the project", error)
    }
  },

  importPack: async () => {
    if (
      get().isDirty &&
      !(await confirmDialog({
        title: "Discard unsaved changes?",
        description:
          "Importing a pack replaces the current project. Its unsaved changes will be lost.",
        severity: "warning",
        confirmLabel: "Discard and import",
        destructive: true,
      }))
    ) {
      return false
    }

    const pack = await openDialog({ multiple: false, filters: PACK_FILTERS })
    if (!pack || typeof pack !== "string") return false

    let projectPath: string
    try {
      // Validated first: no point in extracting gigabytes for a broken project.
      const text = await runTask("Reading pack…", () =>
        invoke<string>("read_project_pack", { pack }),
      )
      parseProjectFile(text, pack)

      const parentDir = await openDialog({
        title: "Choose where to create the project folder",
        directory: true,
        multiple: false,
      })
      if (!parentDir || typeof parentDir !== "string") return false

      projectPath = await runPackTask("Importing pack…", "project-pack", () =>
        invoke<string>("import_project_pack", { pack, parentDir }),
      )
    } catch (error) {
      await showProjectError("Could not import the pack", error)
      return false
    }

    return openFromPath(projectPath, get)
  },
})
