import { CommitInput } from "@/components/blocks/commit-input"
import {
  actionIcon,
  describeAction,
  describeEmptyCue,
  isEmptyCue,
} from "@/components/blocks/cue-info"
import { DelayCountdown } from "@/components/blocks/delay-countdown"
import { CueActionDialog } from "@/components/forms/cue-action-dialog"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { EditableText } from "@/components/ui/editable-text"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupText,
} from "@/components/ui/input-group"
import { Label } from "@/components/ui/label"
import { InputGroupNumberInput } from "@/components/ui/number-input"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { DEFAULT_TRANSITION } from "@/lib/constants"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { NewCueAction } from "@/lib/stores/project-store/slices/cue-slice"
import type { Cue, CueAction, CueTrigger, Scene } from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Hand,
  Lightbulb,
  Music,
  Pause,
  Pencil,
  Play,
  Plus,
  SkipForward,
  Square,
  Trash2,
  Video,
} from "lucide-react"
import { useId, useState } from "react"

const NEW_ACTIONS: {
  label: string
  icon: typeof Video
  create: () => NewCueAction
}[] = [
  {
    label: "Light",
    icon: Lightbulb,
    create: () => ({ type: "light-preset", transition: DEFAULT_TRANSITION }),
  },
  {
    label: "Sound",
    icon: Music,
    create: () => ({ type: "audio", volume: 1, loop: false, action: "play" }),
  },
  {
    label: "Projection",
    icon: Video,
    create: () => ({
      type: "video",
      mode: "video",
      volume: 1,
      loop: false,
      action: "play",
    }),
  },
]

/** The cues of a scene, in the order they play. */
export function CueEditor({ scene }: { scene: Scene | null }) {
  const addCue = useProjectStore((s) => s.addCue)

  if (!scene) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>No scene selected</EmptyTitle>
          <EmptyDescription>
            Create or select a scene to start editing
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  const add = (trigger: CueTrigger) =>
    addCue(scene.id, { trigger, actions: [] })

  return (
    <div className="flex h-full flex-col">
      <SceneHeader scene={scene} />
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto max-w-4xl space-y-3 p-4">
          {scene.cues.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              This scene has no cue yet. A cue changes the light, the sound or
              the projection, when the operator presses GO or on its own.
            </p>
          )}
          <ol className="space-y-3">
            {scene.cues.map((cue, index) => (
              <CueRow key={cue.id} scene={scene} cue={cue} index={index} />
            ))}
          </ol>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => add({ type: "go" })}>
              <Plus />
              Cue on GO
            </Button>
            <Button
              variant="outline"
              onClick={() => add({ type: "follow", delay: 0 })}
            >
              <Plus />
              Cue on its own
            </Button>
          </div>
        </div>
      </ScrollArea>
      <Player scene={scene} />
    </div>
  )
}

function SceneHeader({ scene }: { scene: Scene }) {
  const updateScene = useProjectStore((s) => s.updateScene)
  const isFirst = useProjectStore((s) => s.project?.scenes[0]?.id === scene.id)
  const followId = useId()
  const stopId = useId()
  const instructionsId = useId()

  return (
    <header className="space-y-3 border-b border-border bg-card px-4 py-3">
      <div className="flex items-center gap-1 text-lg font-semibold">
        <EditableText
          value={scene.name}
          onSave={(name) => {
            if (name.trim()) updateScene(scene.id, { name: name.trim() })
          }}
        />
        <Pencil className="size-3 text-muted-foreground" />
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        {/* Nothing comes before the first scene. */}
        {!isFirst && (
          <div className="flex items-center gap-2">
            <Switch
              id={followId}
              checked={scene.autoFollow}
              onCheckedChange={(autoFollow) =>
                updateScene(scene.id, { autoFollow })
              }
            />
            <Label htmlFor={followId}>Starts after the scene before it</Label>
          </div>
        )}
        <div className="flex items-center gap-2">
          <Switch
            id={stopId}
            checked={scene.stopMedia}
            onCheckedChange={(stopMedia) =>
              updateScene(scene.id, { stopMedia })
            }
          />
          <Label htmlFor={stopId}>Stops sounds and projection first</Label>
        </div>
        <div className="flex min-w-64 flex-1 items-center gap-2">
          <Label htmlFor={instructionsId}>Instructions</Label>
          <CommitInput
            id={instructionsId}
            value={scene.instructions ?? ""}
            onCommit={(text) =>
              updateScene(scene.id, { instructions: text.trim() || undefined })
            }
            placeholder="Shown to the operator during the scene"
          />
        </div>
      </div>
    </header>
  )
}

function CueRow({
  scene,
  cue,
  index,
}: {
  scene: Scene
  cue: Cue
  index: number
}) {
  const project = useProjectStore((s) => s.project)
  const { updateCue, removeCue, moveCue, addAction, setAction, removeAction } =
    useProjectStore.getState()
  const [editing, setEditing] = useState<CueAction | null>(null)
  const isNext = usePlaybackStore(
    (s) => s.currentSceneId === scene.id && s.cueIndex === index,
  )

  const create = (action: NewCueAction) => {
    const id = addAction(scene.id, cue.id, action)
    setEditing({ ...action, id } as CueAction)
  }

  return (
    <li>
      <Card
        className={cn("gap-3 px-4 py-3", isNext && "ring-2 ring-primary")}
        aria-label={`Cue ${index + 1}`}
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="w-6 text-right text-lg font-semibold tabular-nums">
            {index + 1}
          </span>
          <TriggerFields
            trigger={cue.trigger}
            isFirst={index === 0}
            onChange={(trigger) => updateCue(scene.id, cue.id, { trigger })}
          />
          <CommitInput
            className="w-36"
            aria-label="Name of the cue"
            placeholder="Name"
            value={cue.label ?? ""}
            onCommit={(label) =>
              updateCue(scene.id, cue.id, { label: label.trim() || undefined })
            }
          />
          <div className="ml-auto flex items-center">
            <Button
              variant="ghost"
              size="icon"
              title="Play earlier"
              disabled={index === 0}
              onClick={() => moveCue(scene.id, cue.id, -1)}
            >
              <ArrowUp />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              title="Play later"
              disabled={index === scene.cues.length - 1}
              onClick={() => moveCue(scene.id, cue.id, 1)}
            >
              <ArrowDown />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              title="Delete this cue"
              className="text-destructive hover:text-destructive"
              onClick={() => removeCue(scene.id, cue.id)}
            >
              <Trash2 />
            </Button>
          </div>
        </div>

        <div className="space-y-1 pl-9">
          {cue.actions.map((action) => (
            <div
              key={action.id}
              className="flex items-center gap-2 rounded-md bg-muted/40 py-0.5 pr-1 pl-3"
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-sm"
                onClick={() => setEditing(action)}
                title="Edit"
              >
                {actionIcon(action)}
                <span className="truncate">
                  {describeAction(action, project)}
                </span>
                <ActionDetails action={action} />
              </button>
              <Button
                variant="ghost"
                size="icon"
                title="Remove from the cue"
                onClick={() => removeAction(scene.id, cue.id, action.id)}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-1">
            {isEmptyCue(cue) && (
              <span className="mr-2 text-sm text-muted-foreground">
                {describeEmptyCue(scene.cues, index)}
              </span>
            )}
            {NEW_ACTIONS.map(({ label, icon: Icon, create: newAction }) => (
              <Button
                key={label}
                variant="ghost"
                size="sm"
                className="text-muted-foreground"
                title={`Add to this cue: ${label.toLowerCase()}`}
                onClick={() => create(newAction())}
              >
                <Plus />
                <Icon />
                {label}
              </Button>
            ))}
          </div>
        </div>
      </Card>

      {editing && (
        <CueActionDialog
          key={editing.id}
          action={editing}
          onSave={(action) => setAction(scene.id, cue.id, action)}
          onClose={() => setEditing(null)}
        />
      )}
    </li>
  )
}

/** Fade, volume and loop, when they say something. */
function ActionDetails({ action }: { action: CueAction }) {
  const details: string[] = []
  if (action.transition) details.push(`${action.transition.duration} s fade`)
  if (action.type !== "light-preset" && action.action === "play") {
    if (action.type === "audio" || (action.mode ?? "video") === "video") {
      details.push(`${Math.round(action.volume * 100)}%`)
      if (action.loop) details.push("loop")
    }
  }
  return (
    <span className="shrink-0 text-xs text-muted-foreground">
      {details.join(" · ")}
    </span>
  )
}

function TriggerFields({
  trigger,
  isFirst,
  onChange,
}: {
  trigger: CueTrigger
  isFirst: boolean
  onChange: (trigger: CueTrigger) => void
}) {
  return (
    <>
      <Select
        value={trigger.type}
        onValueChange={(type) => {
          if (type === trigger.type) return
          onChange(
            type === "go" ? { type: "go" } : { type: "follow", delay: 0 },
          )
        }}
      >
        <SelectTrigger className="w-56" aria-label="What starts this cue">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="go">
            <Hand className="text-node-trigger" />
            On GO
          </SelectItem>
          <SelectItem value="follow">
            <Clock className="text-node-delay" />
            {isFirst ? "When the scene starts" : "After the cue before"}
          </SelectItem>
        </SelectContent>
      </Select>

      {trigger.type === "go" ? (
        <CommitInput
          className="min-w-48 flex-1"
          aria-label="Line the operator waits for"
          placeholder="Line or moment the operator waits for"
          value={trigger.line ?? ""}
          onCommit={(line) =>
            onChange({ type: "go", line: line.trim() || undefined })
          }
        />
      ) : (
        <InputGroup className="w-32">
          <InputGroupNumberInput
            aria-label="Delay in seconds"
            min={0}
            step={0.5}
            value={trigger.delay}
            onChange={(delay) =>
              onChange({ type: "follow", delay: Math.max(0, delay ?? 0) })
            }
          />
          <InputGroupAddon align="inline-end">
            <InputGroupText>s later</InputGroupText>
          </InputGroupAddon>
        </InputGroup>
      )}
    </>
  )
}

/** Tries the scene out, on the real stage, outside a live. */
function Player({ scene }: { scene: Scene }) {
  const isPlaying = usePlaybackStore((s) => s.isPlaying)
  const isPaused = usePlaybackStore((s) => s.isPaused)
  const sceneEnded = usePlaybackStore((s) => s.sceneEnded)
  const canGo = usePlaybackStore((s) => s.go.kind === "cue")
  const { init, play, pause, resume, quit, goNext } =
    usePlaybackStore.getState()

  const start = async () => {
    if (await init()) await play(scene.id)
  }

  return (
    <footer className="flex flex-wrap items-center gap-2 border-t border-border bg-card px-4 py-2">
      {isPlaying ? (
        <>
          <Button disabled={!canGo} onClick={() => void goNext()}>
            <SkipForward />
            GO
          </Button>
          <Button
            variant="outline"
            onClick={() => void (isPaused ? resume() : pause())}
          >
            {isPaused ? <Play /> : <Pause />}
            {isPaused ? "Resume" : "Pause"}
          </Button>
          <Button variant="outline" onClick={() => void quit()}>
            <Square />
            Stop
          </Button>
          <span className="text-sm text-muted-foreground">
            {sceneEnded ? "End of the scene" : canGo ? "Waiting for GO" : null}
          </span>
          <div className="min-w-48 flex-1">
            <DelayCountdown />
          </div>
        </>
      ) : (
        <Button variant="outline" onClick={() => void start()}>
          <Play />
          Try this scene
        </Button>
      )}
    </footer>
  )
}
