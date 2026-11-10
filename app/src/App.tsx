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
import { LivePreparationDialog } from "./components/blocks/live-preparation-dialog"
import { RelinkMediaDialog } from "./components/blocks/relink-media-dialog"
import { ScreenSelectorDialog } from "./components/blocks/screen-selector"
import { StatusBar } from "./components/blocks/status-bar"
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
import { offerRecovery, startAutosave } from "./lib/recovery"
import { useDMXStore } from "./lib/stores/dmx-store"
import { errorMessage, notify } from "./lib/stores/notification-store"
import { usePlaybackStore } from "./lib/stores/playback-store"
import { useProjectHistory, useProjectStore } from "./lib/stores/project-store"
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

  // After a crash, offers to restore the unsaved changes of the last session.
  useEffect(() => {
    void offerRecovery().then((restored) => {
      if (restored) {
        setCurrentView("fixtures")
        clear()
      }
    })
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
      <aside className="w-64 border-r border-border bg-sidebar flex flex-col">
        {/* Logo */}
        <div className="p-4 border-b border-sidebar-border">
          <h1 className="text-xl font-bold text-sidebar-foreground flex items-center gap-2">
            <Radio className="h-6 w-6 text-primary" />
            StageCraft
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Theatre Control System
          </p>
        </div>

        {/* Project Info */}
        {project && (
          <div className="p-4 border-b border-sidebar-border">
            <p className="text-sm font-medium text-sidebar-foreground truncate">
              {project.name}
              {isDirty && <span className="text-muted-foreground"> *</span>}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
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
                  "w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium transition-colors mb-1",
                  currentView === item.id
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground hover:bg-sidebar-accent/50",
                  isDisabled && "opacity-50 cursor-not-allowed",
                )}
              >
                {item.icon}
                {item.label}
                {isLiveLocked && item.id !== "live" && (
                  <Lock className="h-3 w-3 ml-auto text-muted-foreground" />
                )}
              </button>
            )
          })}
        </nav>

        {/* Keyboard Shortcuts Help */}
        <div className="px-4 py-2 border-t border-sidebar-border">
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                className="w-full justify-start text-muted-foreground"
              >
                <Keyboard className="h-4 w-4 mr-2" />
                Keyboard Shortcuts
              </Button>
            </PopoverTrigger>
            <PopoverContent side="right" align="end" className="w-72">
              <div className="space-y-3">
                <div>
                  <h4 className="font-medium text-sm">Global Shortcuts</h4>
                  <div className="grid gap-1 text-xs mt-1">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Save Project
                      </span>
                      <kbd className="px-1.5 py-0.5 bg-muted rounded text-[10px]">
                        Ctrl+S
                      </kbd>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Undo</span>
                      <kbd className="px-1.5 py-0.5 bg-muted rounded text-[10px]">
                        Ctrl+Z
                      </kbd>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Redo</span>
                      <kbd className="px-1.5 py-0.5 bg-muted rounded text-[10px]">
                        Ctrl+Y
                      </kbd>
                    </div>
                  </div>
                </div>
                <div>
                  <h4 className="font-medium text-sm">Live Mode Only</h4>
                  <p className="text-[10px] text-muted-foreground mb-1">
                    Active when in Live view
                  </p>
                  <div className="grid gap-1 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Blackout</span>
                      <kbd className="px-1.5 py-0.5 bg-muted rounded text-[10px]">
                        B
                      </kbd>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Emergency Stop
                      </span>
                      <kbd className="px-1.5 py-0.5 bg-muted rounded text-[10px]">
                        ESC
                      </kbd>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        GO (next cue or next scene)
                      </span>
                      <kbd className="px-1.5 py-0.5 bg-muted rounded text-[10px]">
                        Space / &rarr;
                      </kbd>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Pause / Resume
                      </span>
                      <kbd className="px-1.5 py-0.5 bg-muted rounded text-[10px]">
                        P
                      </kbd>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Jump to scene (asks first)
                      </span>
                      <kbd className="px-1.5 py-0.5 bg-muted rounded text-[10px]">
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
            <FileText className="h-4 w-4 mr-2" />
            Open Logs Folder
          </Button>
        </div>

        {/* DMX Connection Status */}
        <div className="p-4 border-t border-sidebar-border">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-muted-foreground">
              DMX Output
            </span>
            <span
              className={cn(
                "text-xs px-2 py-0.5 rounded-full",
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
      <AppDialogHost />
      <Toaster /* id="app-notify" */ offset={{ bottom: 44, right: 12 }} />
    </div>
  )
}

export default App
