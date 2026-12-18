import { invoke } from "@tauri-apps/api/core"
import {
  FileText,
  FolderOpen,
  Keyboard,
  Layers,
  Lightbulb,
  Lock,
  Music,
  Play,
  Radio,
} from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "./components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "./components/ui/popover"
import { Toaster } from "./components/ui/sonner"

import { AppDialogHost } from "./components/blocks/app-dialog-host"
import { ErrorBoundary } from "./components/blocks/error-boundary"
import { ControllerDialog } from "./components/blocks/controller-dialog"
import { LivePreparationDialog } from "./components/blocks/live-preparation-dialog"
import { RelinkMediaDialog } from "./components/blocks/relink-media-dialog"
import { ScreenSelectorDialog } from "./components/blocks/screen-selector"
import { StatusBar } from "./components/blocks/status-bar"
import { UpdateButton, UpdateDialog } from "./components/blocks/update-dialog"
import { DMXConnectionDialog } from "./components/serial-connection"
import { FixtureConfig } from "./components/views/fixture-config"
import { LiveMode } from "./components/views/live-mode"
import { MediaManager } from "./components/views/media-manager"
import { ProjectManager } from "./components/views/project-manager"
import { SceneEditor } from "./components/views/scene-manager"
import { useAppEvents } from "./hooks/use-app-events"
import { useCloseGuard } from "./hooks/use-close-guard"
import { useDmxOutputChannels } from "./hooks/use-dmx-output-channels"
import { useKeepAwake } from "./hooks/use-keep-awake"
import { useKeyboardShortcuts } from "./hooks/use-keyboard-shortcuts"
import { offerLiveResume } from "./lib/live-resume"
import { offerRecovery, startAutosave } from "./lib/recovery"
import { useDMXStore } from "./lib/stores/dmx-store"
import { errorMessage, notify } from "./lib/stores/notification-store"
import { usePlaybackStore } from "./lib/stores/playback-store"
import { useProjectHistory, useProjectStore } from "./lib/stores/project-store"
import { useUpdateStore } from "./lib/stores/update-store"
import { cn } from "./lib/utils"

type View = "projects" | "fixtures" | "scenes" | "media" | "live"

const openLogsFolder = () =>
  invoke("open_logs_folder").catch((error) =>
    notify({
      severity: "error",
      source: "system",
      title: "Could not open the logs folder",
      detail: errorMessage(error),
    }),
  )

function App() {
  useCloseGuard() // Confirmation avant de fermer en live ou sans sauvegarde
  useKeepAwake()
  useAppEvents()
  useDmxOutputChannels()
  const [currentView, setCurrentView] = useState<View>("projects")
  const { project, isDirty } = useProjectStore()
  const { clear } = useProjectHistory()
  const { isConnected, linkStatus } = useDMXStore()
  const { isLive } = usePlaybackStore()

  useEffect(() => startAutosave(), [])

  // After a crash, offers to restore the unsaved changes of the last session,
  // then to resume the show if it was live. An update is only offered after.
  useEffect(() => {
    void offerRecovery()
      .then((restored) => {
        if (restored) {
          setCurrentView("fixtures")
          clear()
        }
        return offerLiveResume(() => {
          setCurrentView("live")
          clear()
        })
      })
      .catch((error) => console.error("[Recovery] failed:", error))
      .then(() => useUpdateStore.getState().checkAtStartup())
  }, [clear])

  // Lock navigation when live mode is active and playing
  const isLiveLocked = currentView === "live" && isLive

  // Register global keyboard shortcuts - only enable playback shortcuts in live mode
  useKeyboardShortcuts({ isLiveScreen: currentView === "live" })

  const navItems: { id: View; label: string; icon: React.ReactNode }[] = [
    {
      id: "projects",
      label: "Projects",
      icon: <FolderOpen className="h-5 w-5" />,
    },
    {
      id: "fixtures",
      label: "Fixtures",
      icon: <Lightbulb className="h-5 w-5" />,
    },
    { id: "scenes", label: "Scenes", icon: <Layers className="h-5 w-5" /> },
    { id: "media", label: "Media", icon: <Music className="h-5 w-5" /> },
    { id: "live", label: "Live", icon: <Play className="h-5 w-5" /> },
  ]

  return (
    <div className="relative grid h-screen grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] bg-background">
      {/* Sidebar */}
      <aside className="flex w-64 flex-col border-r border-border bg-sidebar">
        {/* Logo */}
        <div className="border-b border-sidebar-border p-4">
          <h1 className="flex items-center gap-2 text-xl font-bold text-sidebar-foreground">
            <Radio className="h-6 w-6 text-primary" />
            StageCraft
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Theatre Control System
          </p>
        </div>

        {/* Project Info */}
        {project && (
          <div className="border-b border-sidebar-border p-4">
            <p className="truncate text-sm font-medium text-sidebar-foreground">
              {project.name}
              {isDirty && <span className="text-muted-foreground"> *</span>}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {project.fixtures.length} fixtures / {project.scenes.length}{" "}
              scenes
            </p>
          </div>
        )}

        {/* Navigation */}
        <nav className="flex-1 p-2">
          {navItems.map((item) => {
            const isDisabled =
              (!project && item.id !== "projects") ||
              (isLiveLocked && item.id !== "live")

            return (
              <button
                key={item.id}
                onClick={() => !isDisabled && setCurrentView(item.id)}
                disabled={isDisabled}
                className={cn(
                  "mb-1 flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors",
                  currentView === item.id
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground hover:bg-sidebar-accent/50",
                  isDisabled && "cursor-not-allowed opacity-50",
                )}
              >
                {item.icon}
                {item.label}
                {isLiveLocked && item.id !== "live" && (
                  <Lock className="ml-auto h-3 w-3 text-muted-foreground" />
                )}
              </button>
            )
          })}
        </nav>

        {/* Keyboard Shortcuts Help */}
        <div className="border-t border-sidebar-border px-4 py-2">
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                className="w-full justify-start text-muted-foreground"
              >
                <Keyboard className="mr-2 h-4 w-4" />
                Keyboard Shortcuts
              </Button>
            </PopoverTrigger>
            <PopoverContent side="right" align="end" className="w-72">
              <div className="space-y-3">
                <div>
                  <h4 className="text-sm font-medium">Global Shortcuts</h4>
                  <div className="mt-1 grid gap-1 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Save Project
                      </span>
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                        Ctrl+S
                      </kbd>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Undo</span>
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                        Ctrl+Z
                      </kbd>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Redo</span>
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                        Ctrl+Y
                      </kbd>
                    </div>
                  </div>
                </div>
                <div>
                  <h4 className="text-sm font-medium">Live Mode Only</h4>
                  <p className="mb-1 text-[10px] text-muted-foreground">
                    Active when in Live view
                  </p>
                  <div className="grid gap-1 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Blackout</span>
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                        B
                      </kbd>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Emergency Stop
                      </span>
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                        ESC
                      </kbd>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        GO (next cue)
                      </span>
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                        Space / &rarr;
                      </kbd>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Back to the last GO (asks first)
                      </span>
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                        &larr;
                      </kbd>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Skip the wait before a cue
                      </span>
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                        S
                      </kbd>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Pause / Resume
                      </span>
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                        P
                      </kbd>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Jump to scene (asks first)
                      </span>
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                        1-9
                      </kbd>
                    </div>
                    <p className="text-[10px] text-muted-foreground">
                      Undo and redo are off during the live.
                    </p>
                  </div>
                </div>
              </div>
            </PopoverContent>
          </Popover>
          <Button
            variant="ghost"
            className="w-full justify-start text-muted-foreground"
            onClick={openLogsFolder}
          >
            <FileText className="mr-2 h-4 w-4" />
            Open Logs Folder
          </Button>
          <UpdateButton />
        </div>

        {/* DMX Connection Status */}
        <div className="border-t border-sidebar-border p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              DMX Output
            </span>
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-xs",
                isConnected
                  ? linkStatus === "ok"
                    ? "bg-accent/20 text-accent"
                    : "bg-destructive/20 text-destructive"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {isConnected
                ? linkStatus === "reconnecting"
                  ? "Reconnecting"
                  : linkStatus === "no-signal"
                    ? "Not responding"
                    : "Connected"
                : "Disconnected"}
            </span>
          </div>
          <DMXConnectionDialog />
        </div>

        <div className="border-t border-sidebar-border p-4">
          <ControllerDialog />
        </div>
      </aside>

      {/* Main Content */}
      <main className="overflow-hidden">
        {/* A crash in a view leaves the sidebar, the shortcuts and the engines running. */}
        <ErrorBoundary resetKey={currentView}>
          {currentView === "projects" && (
            <ProjectManager
              onProjectLoaded={() => {
                setCurrentView("fixtures")
                clear()
              }}
            />
          )}
          {currentView === "fixtures" && project && <FixtureConfig />}
          {currentView === "scenes" && project && <SceneEditor />}
          {currentView === "media" && project && <MediaManager />}
          {currentView === "live" && project && <LiveMode />}
        </ErrorBoundary>
      </main>

      <ErrorBoundary fallback={() => null}>
        <StatusBar />
      </ErrorBoundary>

      <LivePreparationDialog />
      <ScreenSelectorDialog />
      <RelinkMediaDialog />
      <UpdateDialog />
      <AppDialogHost />
      <Toaster /* id="app-notify" */ offset={{ bottom: 44, right: 12 }} />
    </div>
  )
}

export default App
