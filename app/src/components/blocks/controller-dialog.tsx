import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  controlName,
  MIDI_ACTIONS,
  midiActionLabel,
  midiCommand,
  useMidiStore,
  type MidiAction,
  type MidiState,
} from "@/lib/stores/midi-store"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { cn } from "@/lib/utils"
import { AlertCircle, SlidersVertical, X } from "lucide-react"
import { useEffect, useState } from "react"

type Device = MidiState["devices"][number]

const isSetUp = ({ bindings }: Device) => bindings.length > 0

/** In short, for the sidebar. */
function summary(devices: Device[]) {
  const expected = devices.filter(isSetUp)
  if (expected.length === 0) {
    const label = devices.length > 0 ? "Not set up" : "None"
    return { label, color: "bg-muted text-muted-foreground" }
  }
  return expected.every(({ status }) => status === "connected")
    ? { label: "Ready", color: "bg-accent/20 text-accent" }
    : { label: "Not available", color: "bg-destructive/20 text-destructive" }
}

/** State of the controllers in the sidebar, and their setup. */
export function ControllerDialog() {
  const [open, setOpen] = useState(false)
  const devices = useMidiStore((s) => s.devices)
  const isLive = usePlaybackStore((s) => s.isLive)
  const { label, color } = summary(devices)

  return (
    // Never during the live: the controls do nothing while the setup is open.
    <Dialog open={open && !isLive} onOpenChange={setOpen}>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">
          MIDI Controller
        </span>
        <span className={cn("rounded-full px-2 py-0.5 text-xs", color)}>
          {label}
        </span>
      </div>
      <DialogTrigger asChild>
        <Button variant="secondary" className="w-full" disabled={isLive}>
          <SlidersVertical />
          Set up controller
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>MIDI controller</DialogTitle>
          <DialogDescription>
            Choose an action, then touch the button or the fader for it. Nothing
            acts on the show while this window is open.
          </DialogDescription>
        </DialogHeader>
        <ControllerSetup devices={devices} />
      </DialogContent>
    </Dialog>
  )
}

function ControllerSetup({ devices }: { devices: Device[] }) {
  // Rust listens to every controller, and holds back their actions.
  useEffect(() => {
    void midiCommand("midi_setup", { open: true })
    return () => void midiCommand("midi_setup", { open: false })
  }, [])

  if (devices.length === 0) {
    return (
      <Alert>
        <AlertCircle />
        <AlertTitle>No MIDI controller found</AlertTitle>
        <AlertDescription>
          Plug in a USB MIDI controller: it appears here by itself.
        </AlertDescription>
      </Alert>
    )
  }

  return (
    <>
      <ul className="space-y-1">
        {devices.map((device) => (
          <DeviceRow key={device.name} device={device} />
        ))}
      </ul>
      <Conflict />
      <ScrollArea className="rounded-md border border-border [&>[data-slot=scroll-area-viewport]]:max-h-[50vh]">
        <ul className="divide-y divide-border">
          {MIDI_ACTIONS.map((action) => (
            <ActionRow key={action.id} action={action} devices={devices} />
          ))}
        </ul>
      </ScrollArea>
      <LastMessage devices={devices} />
    </>
  )
}

const STATUS = {
  available: { label: "Plugged in", variant: "secondary" },
  connected: { label: "Plugged in", variant: "secondary" },
  busy: { label: "Used by another application?", variant: "destructive" },
  absent: { label: "Not plugged in", variant: "outline" },
} as const

function DeviceRow({ device }: { device: Device }) {
  const { label, variant } = STATUS[device.status ?? "absent"]
  return (
    <li className="flex items-center gap-2 text-sm">
      <span className="min-w-0 flex-1 truncate font-medium">{device.name}</span>
      <Badge variant={variant}>{label}</Badge>
      {isSetUp(device) && (
        <Button
          variant="ghost"
          size="sm"
          title="Removes everything set up for this controller"
          onClick={() =>
            void midiCommand("midi_forget", { device: device.name })
          }
        >
          Forget
        </Button>
      )}
    </li>
  )
}

const stopLearning = () => void midiCommand("midi_learn", { action: null })

/** The control touched already does something else. */
function Conflict() {
  const conflict = useMidiStore((s) => s.conflict)
  if (!conflict) return null
  const { control, action, usedBy } = conflict
  return (
    <Alert>
      <AlertCircle />
      <AlertTitle>
        {controlName(control)} is already used for “{midiActionLabel(usedBy)}”
      </AlertTitle>
      <AlertDescription className="flex flex-row gap-2 pt-1">
        <Button size="sm" onClick={() => void midiCommand("midi_replace")}>
          Use it for “{midiActionLabel(action)}”
        </Button>
        <Button size="sm" variant="outline" onClick={stopLearning}>
          Keep it
        </Button>
      </AlertDescription>
    </Alert>
  )
}

/** What to do now, for the action being chosen. */
function learningText(kind: MidiAction["kind"], wrongKind: boolean) {
  if (kind === "fader") {
    return wrongKind
      ? "This is a button: move a fader or a knob."
      : "Move the fader…"
  }
  return wrongKind
    ? "This does not work as a button here: try another one."
    : "Press the button, then release it…"
}

function ActionRow({
  action: { id, kind, label, hint },
  devices,
}: {
  action: MidiAction
  devices: Device[]
}) {
  const learning = useMidiStore((s) =>
    s.learning?.action === id ? s.learning : null,
  )
  const controls = devices.flatMap(({ name, bindings }) =>
    bindings.filter((b) => b.action === id).map(({ on }) => ({ name, on })),
  )

  return (
    <li className="flex min-h-13 items-center gap-3 px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{label}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {learning ? (
        <p className="text-sm text-primary">
          {learningText(kind, learning.wrongKind)}
        </p>
      ) : (
        controls.map(({ name, on }) => (
          <Badge key={name} variant="secondary" title={name}>
            {controlName(on)}
            <button
              type="button"
              aria-label={`Remove ${controlName(on)} from ${label}`}
              className="rounded-full hover:text-destructive"
              onClick={() =>
                void midiCommand("midi_unbind", { device: name, action: id })
              }
            >
              <X className="size-3" />
            </button>
          </Badge>
        ))
      )}
      <Button
        size="sm"
        variant={learning ? "ghost" : "outline"}
        onClick={
          learning
            ? stopLearning
            : () => void midiCommand("midi_learn", { action: id })
        }
      >
        {learning ? "Cancel" : controls.length > 0 ? "Change" : "Choose"}
      </Button>
    </li>
  )
}

/** Shows that the controller is heard, and what the control is for. */
function LastMessage({ devices }: { devices: Device[] }) {
  const heard = useMidiStore((s) => s.heard)
  if (!heard) {
    return (
      <p className="text-xs text-muted-foreground">
        Touch a control to check that it is received.
      </p>
    )
  }
  const { device, control, value } = heard
  const name = controlName(control)
  const used = devices
    .find((d) => d.name === device)
    ?.bindings.find(({ on }) => controlName(on) === name)
  return (
    <p className="text-xs text-muted-foreground tabular-nums">
      Received from {device}: {name}, value {value}.{" "}
      {used ? `Used for “${midiActionLabel(used.action)}”.` : "Not used."}
    </p>
  )
}
