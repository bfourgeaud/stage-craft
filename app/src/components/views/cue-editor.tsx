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
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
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
import {
  cueNumber,
  isShowStart,
  sceneElementId,
  triggerOf,
} from "@/lib/cue-nav"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { NewCueAction } from "@/lib/stores/project-store/slices/cue-slice"
import type { Cue, CueAction, CueTrigger, Scene } from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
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

/**
 * The show: every cue in the order it plays, under the name of its scene.
 * `closed`: the scenes whose cues are hidden.
 */
export function CueEditor({
  closed,
  onToggle,
}: {
  closed: ReadonlySet<string>
  onToggle: (sceneId: string, open: boolean) => void
}) {
  const scenes = useProjectStore((s) => s.project?.scenes) ?? []
  const isPlaying = usePlaybackStore((s) => s.isPlaying)

  if (scenes.length === 0) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>No scene yet</EmptyTitle>
          <EmptyDescription>
            Create a scene, then add its cues. A cue changes the light, the
            sound or the projection, when the operator presses GO or on its own.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto max-w-4xl space-y-6 p-4">
          {scenes.map((scene, index) => (
            <SceneSection
              key={scene.id}
              scenes={scenes}
              index={index}
              isOpen={!closed.has(scene.id)}
              onToggle={onToggle}
            />
          ))}
        </div>
      </ScrollArea>
      {isPlaying && <Player />}
    </div>
  )
}

function SceneSection({
  scenes,
  index,
  isOpen,
  onToggle,
}: {
  scenes: Scene[]
  index: number
  isOpen: boolean
  onToggle: (sceneId: string, open: boolean) => void
}) {
  const scene = scenes[index]
  const { addCue, updateScene, moveScene, removeScene } =
    useProjectStore.getState()
  const isPlaying = usePlaybackStore((s) => s.isPlaying)
  const stopId = useId()
  const instructionsId = useId()

  /** On the real stage, outside a live. */
  const tryOut = async () => {
    const { init, play } = usePlaybackStore.getState()
    if (await init()) await play(scene.id)
  }

  return (
    <Collapsible
      asChild
      open={isOpen}
      onOpenChange={(open) => onToggle(scene.id, open)}
    >
      <section id={sceneElementId(scene.id)} aria-label={scene.name}>
        <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-border bg-background py-2">
          <CollapsibleTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              title={isOpen ? "Hide the cues" : "Show the cues"}
            >
              <ChevronRight
                className={cn("transition-transform", isOpen && "rotate-90")}
              />
            </Button>
          </CollapsibleTrigger>
          <h3 className="flex min-w-0 items-center gap-1 text-lg font-semibold">
            <span className="tabular-nums">{index + 1}.</span>
            <EditableText
              className="truncate"
              value={scene.name}
              onSave={(name) => {
                if (name.trim()) updateScene(scene.id, { name: name.trim() })
              }}
            />
            <Pencil className="size-3 shrink-0 text-muted-foreground" />
          </h3>
          {!isOpen && (
            <span className="text-sm text-muted-foreground">
              {scene.cues.length} cue{scene.cues.length === 1 ? "" : "s"}
            </span>
          )}
          <div className="ml-auto flex shrink-0 items-center">
            <Button
              variant="outline"
              size="sm"
              className="mr-2"
              disabled={isPlaying || scene.cues.length === 0}
              title="Play this scene on the real stage"
              onClick={() => void tryOut()}
            >
              <Play />
              Try
            </Button>
            <Button
              variant="ghost"
              size="icon"
              title="Move this scene earlier, with its cues"
              disabled={index === 0}
              onClick={() => moveScene(scene.id, -1)}
            >
              <ArrowUp />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              title="Move this scene later, with its cues"
              disabled={index === scenes.length - 1}
              onClick={() => moveScene(scene.id, 1)}
            >
              <ArrowDown />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              title="Delete this scene and its cues"
              className="text-destructive hover:text-destructive"
              onClick={() => removeScene(scene.id)}
            >
              <Trash2 />
            </Button>
          </div>
        </header>

        <CollapsibleContent className="space-y-3 pt-3">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <div className="flex items-center gap-2">
              <Switch
                id={stopId}
                checked={scene.stopMedia}
                onCheckedChange={(stopMedia) =>
                  updateScene(scene.id, { stopMedia })
                }
              />
              <Label htmlFor={stopId}>
                First cue stops the sounds and projection before it
              </Label>
            </div>
            <div className="flex min-w-64 flex-1 items-center gap-2">
              <Label htmlFor={instructionsId}>Instructions</Label>
              <CommitInput
                id={instructionsId}
                value={scene.instructions ?? ""}
                onCommit={(text) =>
                  updateScene(scene.id, {
                    instructions: text.trim() || undefined,
                  })
                }
                placeholder="Shown to the operator during the scene"
              />
            </div>
          </div>
          <ol className="space-y-3">
            {scene.cues.map((cue, cueIndex) => (
              <CueRow
                key={cue.id}
                scenes={scenes}
                sceneIndex={index}
                cue={cue}
                index={cueIndex}
                onOpen={(sceneId) => onToggle(sceneId, true)}
              />
            ))}
          </ol>
          <Button
            variant="outline"
            onClick={() =>
              addCue(scene.id, { trigger: { type: "go" }, actions: [] })
            }
          >
            <Plus />
            Add a cue
          </Button>
        </CollapsibleContent>
      </section>
    </Collapsible>
  )
}

function CueRow({
  scenes,
  sceneIndex,
  cue,
  index,
  onOpen,
}: {
  scenes: Scene[]
  sceneIndex: number
  cue: Cue
  index: number
  /** Shows the cues of a scene, when this one moves into it. */
  onOpen: (sceneId: string) => void
}) {
  const scene = scenes[sceneIndex]
  const at = { sceneId: scene.id, cueIndex: index }
  const number = cueNumber(sceneIndex, index)
  const before = index > 0 ? scene : scenes[sceneIndex - 1]
  const after = index < scene.cues.length - 1 ? scene : scenes[sceneIndex + 1]

  const project = useProjectStore((s) => s.project)
  const {
    addCue,
    updateCue,
    removeCue,
    moveCue,
    addAction,
    setAction,
    removeAction,
  } = useProjectStore.getState()
  const [editing, setEditing] = useState<CueAction | null>(null)
  const isNext = usePlaybackStore(
    (s) => s.next?.sceneId === scene.id && s.next.cueIndex === index,
  )

  const create = (action: NewCueAction) => {
    const id = addAction(scene.id, cue.id, action)
    setEditing({ ...action, id } as CueAction)
  }

  const move = (offset: -1 | 1, into: Scene) => {
    moveCue(scene.id, cue.id, offset)
    onOpen(into.id)
  }

  return (
    <li>
      <Card
        className={cn("gap-3 px-4 py-3", isNext && "ring-2 ring-primary")}
        aria-label={`Cue ${number}`}
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="min-w-8 text-right text-lg font-semibold tabular-nums">
            {number}
          </span>
          <TriggerFields
            trigger={triggerOf(scenes, at)}
            isShowStart={isShowStart(scenes, at)}
            onChange={(trigger) => updateCue(scene.id, cue.id, { trigger })}
          />
          <CommitInput
            className="w-28"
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
              title="Add a cue after this one"
              onClick={() =>
                addCue(
                  scene.id,
                  { trigger: { type: "go" }, actions: [] },
                  cue.id,
                )
              }
            >
              <Plus />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              title={
                before && before !== scene
                  ? `Play earlier, in “${before.name}”`
                  : "Play earlier"
              }
              disabled={!before}
              onClick={() => before && move(-1, before)}
            >
              <ArrowUp />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              title={
                after && after !== scene
                  ? `Play later, in “${after.name}”`
                  : "Play later"
              }
              disabled={!after}
              onClick={() => after && move(1, after)}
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
                {describeEmptyCue(scene, index)}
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
  isShowStart,
  onChange,
}: {
  trigger: CueTrigger
  /** The operator starts the show: nothing to choose. */
  isShowStart: boolean
  onChange: (trigger: CueTrigger) => void
}) {
  return (
    <>
      {isShowStart ? (
        <span className="flex items-center gap-2 text-sm">
          <Hand className="size-4 text-node-trigger" />
          On GO, to start the show
        </span>
      ) : (
        <Select
          value={trigger.type}
          onValueChange={(type) => {
            if (type === trigger.type) return
            onChange(
              type === "go" ? { type: "go" } : { type: "follow", delay: 0 },
            )
          }}
        >
          <SelectTrigger className="w-48" aria-label="What starts this cue">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="go">
              <Hand className="text-node-trigger" />
              On GO
            </SelectItem>
            <SelectItem value="follow">
              <Clock className="text-node-delay" />
              After the cue before
            </SelectItem>
          </SelectContent>
        </Select>
      )}

      {trigger.type === "go" ? (
        <CommitInput
          className="min-w-40 flex-1"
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

/** Drives the scene tried out, on the real stage, outside a live. */
function Player() {
  const isPaused = usePlaybackStore((s) => s.isPaused)
  const hasEnded = usePlaybackStore((s) => s.hasEnded)
  const canGo = usePlaybackStore((s) => s.go.kind === "cue")
  const { pause, resume, quit, goNext } = usePlaybackStore.getState()

  return (
    <footer className="flex flex-wrap items-center gap-2 border-t border-border bg-card px-4 py-2">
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
        {hasEnded ? "End of the scene" : canGo ? "Waiting for GO" : null}
      </span>
      <div className="min-w-48 flex-1">
        <DelayCountdown />
      </div>
    </footer>
  )
}
