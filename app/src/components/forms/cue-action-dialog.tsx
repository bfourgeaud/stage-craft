import { TransitionField } from "@/components/blocks/transition-field"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useAssets } from "@/hooks/use-assets"
import { DEFAULT_TRANSITION } from "@/lib/constants"
import { useProjectStoreShallow } from "@/lib/stores/project-store"
import type {
  AudioAction,
  CueAction,
  LightAction,
  MediaAction,
  ProjectionAction,
  ProjectionMode,
  Transition,
} from "@/lib/types"
import { Image as ImageIcon, Palette, Video } from "lucide-react"
import { useId, useState } from "react"

const TITLES: Record<CueAction["type"], string> = {
  "light-preset": "Light",
  audio: "Sound",
  video: "Projection",
}

/** Settings of one action of a cue. Nothing changes until Save. */
export function CueActionDialog({
  action,
  onSave,
  onClose,
}: {
  action: CueAction
  onSave: (action: CueAction) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState(action)

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{TITLES[draft.type]}</DialogTitle>
          <DialogDescription>What this cue does on stage.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          {draft.type === "light-preset" && (
            <LightFields value={draft} onChange={setDraft} />
          )}
          {draft.type === "audio" && (
            <AudioFields value={draft} onChange={setDraft} />
          )}
          {draft.type === "video" && (
            <ProjectionFields value={draft} onChange={setDraft} />
          )}
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button
            onClick={() => {
              onSave(withoutUnusedSettings(draft))
              onClose()
            }}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** True when a fade has something to change in what this action does. */
const canFade = (action: CueAction) =>
  action.type !== "video" ||
  action.action === "play" ||
  action.action === "stop"

/** A setting that is not shown, because it does nothing here, is not saved. */
const withoutUnusedSettings = (action: CueAction): CueAction => {
  const used = { ...action }
  if (!canFade(used)) delete used.transition
  if (used.type === "video") {
    if (used.action !== "play" || used.mode === "color") delete used.assetId
    if (used.action !== "play" || used.mode !== "color") delete used.color
  }
  return used
}

interface FieldsProps<T> {
  value: T
  onChange: (value: T) => void
}

function LightFields({ value, onChange }: FieldsProps<LightAction>) {
  const presets = useProjectStoreShallow((s) => s.project?.presets ?? [])
  return (
    <>
      <SelectField
        label="Preset"
        value={value.presetId}
        onChange={(presetId) =>
          onChange({ ...value, presetId, label: undefined })
        }
        options={presets.map((p) => ({ value: p.id, label: p.label }))}
        placeholder="Select a preset…"
        empty="No preset yet: create one in Fixtures."
      />
      <FadeField
        value={value.transition}
        onChange={(transition) => onChange({ ...value, transition })}
      />
    </>
  )
}

/** Stands for "no sound in particular": a select has no empty value. */
const EVERY_SOUND = "*"

function AudioFields({ value, onChange }: FieldsProps<AudioAction>) {
  const sounds = useAssets("audio")
  const options = sounds.map((a) => ({ value: a.id, label: a.name }))
  const isPlay = value.action === "play"

  return (
    <>
      <SelectField
        label="Action"
        value={value.action}
        onChange={(action) =>
          onChange({ ...value, action: action as MediaAction })
        }
        options={[
          { value: "play", label: "Play" },
          { value: "pause", label: "Pause" },
          { value: "resume", label: "Resume" },
          { value: "stop", label: "Stop" },
        ]}
      />
      <SelectField
        label="Sound"
        value={value.assetId || (isPlay ? undefined : EVERY_SOUND)}
        onChange={(id) =>
          onChange({
            ...value,
            assetId: id === EVERY_SOUND ? undefined : id,
            label: undefined,
          })
        }
        options={
          isPlay
            ? options
            : [{ value: EVERY_SOUND, label: "Every sound" }, ...options]
        }
        placeholder="Select a sound…"
        empty="No sound yet: add one in Media."
      />
      {isPlay && (
        <>
          <VolumeField
            value={value.volume}
            onChange={(volume) => onChange({ ...value, volume })}
          />
          <SwitchField
            label="Loop"
            checked={value.loop}
            onChange={(loop) => onChange({ ...value, loop })}
          />
        </>
      )}
      <FadeField
        label={isPlay || value.action === "resume" ? "Fade in" : "Fade out"}
        value={value.transition}
        onChange={(transition) => onChange({ ...value, transition })}
      />
    </>
  )
}

const PROJECTION_MODES: {
  value: ProjectionMode
  label: string
  icon: typeof Video
  actions: Partial<Record<MediaAction, string>>
}[] = [
  {
    value: "video",
    label: "Video",
    icon: Video,
    actions: { play: "Play", pause: "Pause", resume: "Resume", stop: "Stop" },
  },
  {
    value: "image",
    label: "Image",
    icon: ImageIcon,
    actions: { play: "Show the image", stop: "Clear the screen" },
  },
  {
    value: "color",
    label: "Colour",
    icon: Palette,
    actions: { play: "Show the colour", stop: "Clear the screen" },
  },
]

const COLOUR_PRESETS = [
  { label: "Black", value: "#000000" },
  { label: "White", value: "#ffffff" },
  { label: "Dark Gray", value: "#1f2937" },
  { label: "Red", value: "#dc2626" },
  { label: "Blue", value: "#2563eb" },
  { label: "Green", value: "#16a34a" },
  { label: "Amber", value: "#d97706" },
  { label: "Purple", value: "#9333ea" },
]

function ProjectionFields({ value, onChange }: FieldsProps<ProjectionAction>) {
  const mode = value.mode ?? "video"
  const videos = useAssets("video")
  const images = useAssets("image")
  const assets = mode === "video" ? videos : images
  const { actions } = PROJECTION_MODES.find((m) => m.value === mode)!
  const isPlay = value.action === "play"

  const changeMode = (next: ProjectionMode) =>
    onChange({
      ...value,
      mode: next,
      // A video cannot be shown as an image, nor the reverse.
      assetId: undefined,
      label: undefined,
      color: next === "color" ? (value.color ?? "#000000") : value.color,
      // Only a video can be paused.
      action: value.action === "stop" ? "stop" : "play",
    })

  return (
    <>
      <Tabs value={mode} onValueChange={(v) => changeMode(v as ProjectionMode)}>
        <TabsList className="grid w-full grid-cols-3">
          {PROJECTION_MODES.map(({ value, label, icon: Icon }) => (
            <TabsTrigger key={value} value={value}>
              <Icon />
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <SelectField
        label="Action"
        value={value.action}
        onChange={(action) =>
          onChange({ ...value, action: action as MediaAction })
        }
        options={Object.entries(actions).map(([value, label]) => ({
          value,
          label,
        }))}
      />

      {isPlay && mode !== "color" && (
        <SelectField
          label={mode === "video" ? "Video" : "Image"}
          value={value.assetId}
          onChange={(assetId) =>
            onChange({ ...value, assetId, label: undefined })
          }
          options={assets.map((a) => ({ value: a.id, label: a.name }))}
          placeholder={`Select ${mode === "video" ? "a video" : "an image"}…`}
          empty="None yet: add one in Media."
        />
      )}

      {isPlay && mode === "video" && (
        <>
          <VolumeField
            value={value.volume}
            onChange={(volume) => onChange({ ...value, volume })}
          />
          <SwitchField
            label="Loop"
            checked={value.loop}
            onChange={(loop) => onChange({ ...value, loop })}
          />
        </>
      )}

      {isPlay && mode === "color" && (
        <ColourField
          value={value.color ?? "#000000"}
          onChange={(color) => onChange({ ...value, color })}
        />
      )}

      {canFade(value) && (
        <FadeField
          label={isPlay ? "Fade in" : "Fade out"}
          value={value.transition}
          onChange={(transition) => onChange({ ...value, transition })}
        />
      )}
    </>
  )
}

function ColourField({ value, onChange }: FieldsProps<string>) {
  return (
    <div className="space-y-3">
      <Label>Colour</Label>
      <div className="flex items-center gap-3">
        <input
          type="color"
          aria-label="Pick a colour"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="size-10 cursor-pointer rounded border border-border bg-transparent"
        />
        <Input
          value={value}
          aria-label="Colour code"
          onChange={(e) => onChange(e.target.value)}
          className="font-mono uppercase"
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {COLOUR_PRESETS.map((preset) => (
          <Button
            key={preset.value}
            size="sm"
            variant={
              value.toLowerCase() === preset.value ? "secondary" : "outline"
            }
            onClick={() => onChange(preset.value)}
          >
            <span
              className="size-3 rounded-full border border-black/20"
              style={{ backgroundColor: preset.value }}
            />
            {preset.label}
          </Button>
        ))}
      </div>
    </div>
  )
}

function SelectField({
  label,
  value,
  onChange,
  options,
  placeholder,
  empty,
}: {
  label: string
  value: string | undefined
  onChange: (value: string) => void
  options: { value: string; label: string }[]
  placeholder?: string
  /** Said when there is nothing to choose from. */
  empty?: string
}) {
  const id = useId()
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value ?? ""} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {options.length === 0 && empty && (
        <p className="text-xs text-muted-foreground">{empty}</p>
      )}
    </div>
  )
}

function SwitchField({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const id = useId()
  return (
    <div className="flex items-center gap-2">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      <Label htmlFor={id}>{label}</Label>
    </div>
  )
}

function VolumeField({ value, onChange }: FieldsProps<number>) {
  return (
    <div className="space-y-2">
      <Label>Volume ({Math.round(value * 100)}%)</Label>
      <Slider
        value={[value]}
        onValueChange={([v]) => onChange(v)}
        max={1}
        step={0.01}
      />
    </div>
  )
}

function FadeField({
  label = "Fade in",
  value,
  onChange,
}: FieldsProps<Transition | undefined> & { label?: string }) {
  return (
    <div className="space-y-2">
      <SwitchField
        label={label}
        checked={!!value}
        onChange={(on) => onChange(on ? DEFAULT_TRANSITION : undefined)}
      />
      {value && <TransitionField value={value} onChange={onChange} />}
    </div>
  )
}
