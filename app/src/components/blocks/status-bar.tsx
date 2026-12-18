import { DMXConnectionDialog } from "@/components/serial-connection"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useActivityStore } from "@/lib/stores/activity-store"
import { useDMXStore } from "@/lib/stores/dmx-store"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import { ActiveProcess } from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  Activity,
  Check,
  Lightbulb,
  Loader2,
  Music,
  Pause,
  Save,
  Video,
} from "lucide-react"
import { ReactNode } from "react"
import { NotificationCenter } from "./notification-center"

const ITEM_CLASS =
  "h-full rounded-none text-[12px] font-normal text-muted-foreground"

const PROCESS_ICONS: Record<ActiveProcess["type"], ReactNode> = {
  audio: <Music className="size-3.5 text-node-audio" />,
  video: <Video className="size-3.5 text-node-video" />,
  "light-preset": <Lightbulb className="size-3.5 text-node-light" />,
}

export function StatusBar() {
  return (
    <footer className="col-span-2 flex h-8 items-stretch justify-between border-t border-sidebar-border bg-sidebar">
      <div className="flex min-w-0 items-stretch">
        <DmxStatus />
        <ActivityStatus />
      </div>
      <div className="flex min-w-0 items-stretch">
        <ProjectStatus />
        <NotificationCenter className={ITEM_CLASS} />
      </div>
    </footer>
  )
}

function DmxStatus() {
  const { isConnected, connectedPort, linkStatus, interfaceInfo } =
    useDMXStore()

  const label = isConnected
    ? [
        "DMX",
        connectedPort,
        interfaceInfo?.name,
        linkStatus === "reconnecting" && "Reconnecting…",
        linkStatus === "no-signal" && "Not responding",
      ]
        .filter(Boolean)
        .join(" · ")
    : "DMX · Disconnected"

  return (
    <DMXConnectionDialog
      trigger={
        <Button
          variant="ghost"
          //size="sm"
          className={ITEM_CLASS}
          title="DMX output: click to manage the connection"
        >
          <span
            className={cn(
              "size-3 rounded-full",
              isConnected
                ? linkStatus === "ok"
                  ? "bg-accent"
                  : "bg-destructive"
                : "bg-muted-foreground",
            )}
          />
          {label}
        </Button>
      }
    />
  )
}

function ActivityStatus() {
  const tasks = useActivityStore((s) => s.tasks)
  const {
    isLive,
    isPlaying,
    isPaused,
    currentSceneId,
    waiting,
    activeProcesses,
  } = usePlaybackStore()
  const sceneName = useProjectStore(
    (s) => s.project?.scenes.find((scene) => scene.id === currentSceneId)?.name,
  )

  let icon = <Check />
  let summary = "Ready"
  if (tasks.length > 0) {
    icon = <Loader2 className="animate-spin" />
    summary = tasks[0].label + (tasks.length > 1 ? ` +${tasks.length - 1}` : "")
  } else if (isPlaying) {
    icon = isPaused ? <Pause /> : <Activity className="text-accent" />
    summary = [
      isPaused && "Paused",
      sceneName,
      waiting?.type === "go" && "Waiting for GO",
      waiting?.type === "time" && "Delay",
    ]
      .filter(Boolean)
      .join(" · ")
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          //size="sm"
          className={cn(ITEM_CLASS, "min-w-0")}
          aria-label="Running activity"
        >
          {isLive && (
            <span className="rounded-sm bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground">
              LIVE
            </span>
          )}
          {icon}
          <span className="truncate">{summary}</span>
          {activeProcesses.length > 0 && (
            <span className="tabular-nums">({activeProcesses.length})</span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="text-xs">
        {tasks.length > 0 && (
          <ActivitySection title="Background tasks">
            {tasks.map((task) => (
              <li key={task.id} className="flex items-center gap-2">
                <Loader2 className="size-3.5 animate-spin" />
                <span className="truncate">{task.label}</span>
              </li>
            ))}
          </ActivitySection>
        )}
        {activeProcesses.length > 0 && (
          <ActivitySection title="Running">
            {activeProcesses.map((process) => (
              <li key={process.actionId} className="flex items-center gap-2">
                {PROCESS_ICONS[process.type]}
                <span className="min-w-0 flex-1 truncate">{process.label}</span>
                {process.isPaused && (
                  <span className="text-muted-foreground">Paused</span>
                )}
              </li>
            ))}
          </ActivitySection>
        )}
        {tasks.length === 0 && activeProcesses.length === 0 && (
          <p className="text-center text-muted-foreground">Nothing running</p>
        )}
      </PopoverContent>
    </Popover>
  )
}

function ActivitySection({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <section>
      <h4 className="mb-1 font-medium">{title}</h4>
      <ul className="grid gap-1">{children}</ul>
    </section>
  )
}

function ProjectStatus() {
  const hasProject = useProjectStore((s) => s.project !== null)
  const isDirty = useProjectStore((s) => s.isDirty)
  const save = useProjectStore((s) => s.save)

  if (!hasProject) return null

  return (
    <Button
      variant="ghost"
      //size="sm"
      className={cn(ITEM_CLASS, isDirty && "text-node-light")}
      onClick={save}
      title="Save project (Ctrl+S)"
    >
      <Save />
      {isDirty ? "Unsaved changes" : "Saved"}
    </Button>
  )
}
