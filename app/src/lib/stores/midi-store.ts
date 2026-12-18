import { invoke } from "@tauri-apps/api/core"
import { z } from "zod"
import { create } from "zustand"
import { useDMXStore } from "./dmx-store"
import { notify, useNotificationStore } from "./notification-store"
import { usePlaybackStore } from "./playback-store"

// The MIDI controllers are read in Rust (`midi.rs`, rules in `midi_map.rs`),
// which acts directly on the show. This store only shows their state, and does
// what needs the UI: the confirmation of a jump, the selected fixture.

interface MidiActionInfo<Id extends string> {
  id: Id
  kind: "button" | "fader"
  label: string
  hint?: string
}

const action = <Id extends string>(info: MidiActionInfo<Id>) => info

/** In the order of the setup. `Action` in `midi_map.rs`. */
export const MIDI_ACTIONS = [
  action({
    id: "go",
    kind: "button",
    label: "GO",
    hint: "Plays the next cue",
  }),
  action({ id: "pause", kind: "button", label: "Pause / Resume" }),
  action({
    id: "skip-wait",
    kind: "button",
    label: "Skip the wait",
    hint: "Plays now the cue that counts down",
  }),
  action({
    id: "back",
    kind: "button",
    label: "Back to the last GO",
    hint: "Asks first; press again to confirm",
  }),
  action({
    id: "blackout",
    kind: "button",
    label: "Blackout",
    hint: "Press again to bring the light back",
  }),
  action({
    id: "blackout-hold",
    kind: "button",
    label: "Blackout while held",
    hint: "The light comes back on release",
  }),
  action({
    id: "emergency-stop",
    kind: "button",
    label: "Emergency stop",
    hint: "Hold for 1 second",
  }),
  action({
    id: "light-master",
    kind: "fader",
    label: "Light master",
    hint: "During the live, down to full black",
  }),
  action({
    id: "sound-master",
    kind: "fader",
    label: "Sound master",
    hint: "During the live",
  }),
  action({
    id: "sound-volume",
    kind: "fader",
    label: "Sound volume",
    hint: "During the live, of the last sound started",
  }),
  action({
    id: "fixture-level",
    kind: "fader",
    label: "Selected fixture",
    hint: "In the Fixtures view, outside the live",
  }),
]

export type MidiAction = (typeof MIDI_ACTIONS)[number]
export type MidiActionId = MidiAction["id"]

export const midiActionLabel = (id: MidiActionId) =>
  MIDI_ACTIONS.find((a) => a.id === id)?.label ?? id

const actionSchema = z.enum(
  MIDI_ACTIONS.map(({ id }) => id) as [MidiActionId, ...MidiActionId[]],
)

const controlSchema = z.object({
  type: z.enum(["note", "cc", "program", "pitch-bend"]),
  channel: z.number(),
  number: z.number(),
})
export type MidiControl = z.infer<typeof controlSchema>

/** `Worker::state` in `midi.rs`. */
export const midiStateSchema = z.object({
  devices: z.array(
    z.object({
      name: z.string(),
      /** Null: set up before, but not plugged in. */
      status: z.enum(["available", "busy", "connected"]).nullable(),
      bindings: z.array(z.object({ on: controlSchema, action: actionSchema })),
    }),
  ),
  /** The setup is open: the controls do nothing. */
  inSetup: z.boolean(),
  learning: z
    .object({ action: actionSchema, wrongKind: z.boolean() })
    .nullable(),
  /** The control found already has an action. */
  conflict: z
    .object({
      device: z.string(),
      control: controlSchema,
      action: actionSchema,
      usedBy: actionSchema,
    })
    .nullable(),
  /** The last message, during the setup. */
  heard: z
    .object({ device: z.string(), control: controlSchema, value: z.number() })
    .nullable(),
  /** Faders that have not reached the level on screen, in percent. */
  waiting: z.array(z.object({ action: actionSchema, position: z.number() })),
})
export type MidiState = z.infer<typeof midiStateSchema>

/** `Worker::request` in `midi.rs`. */
export const midiRequestSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("back") }),
  z.object({ type: z.literal("blackout"), active: z.boolean() }),
  z.object({ type: z.literal("emergency-stop") }),
  z.object({ type: z.literal("fixture-level"), level: z.number() }),
])
export type MidiRequest = z.infer<typeof midiRequestSchema>

export const useMidiStore = create<MidiState>()(() => ({
  devices: [],
  inSetup: false,
  learning: null,
  conflict: null,
  heard: null,
  waiting: [],
}))

/** Asks Rust. The answer comes with the next state. */
export const midiCommand = (command: string, args?: Record<string, unknown>) =>
  invoke(command, args).catch((error: unknown) =>
    notify({
      severity: "error",
      source: "midi",
      key: "midi-command",
      title: "The MIDI controller could not be set up",
      detail: String(error),
    }),
  )

/** How a control is named, for someone who looks at their controller. */
export const controlName = ({ type, channel, number }: MidiControl) => {
  const name = {
    note: `Note ${number}`,
    cc: `CC ${number}`,
    program: `Program ${number}`,
    "pitch-bend": "Pitch bend",
  }[type]
  return channel === 1 ? name : `${name}, channel ${channel}`
}

/** What the operator counts on, and will not have. */
export const midiProblems = (): string[] =>
  useMidiStore
    .getState()
    .devices.filter(({ bindings }) => bindings.length > 0)
    .flatMap(({ name, status }) => {
      if (status === null) {
        return [
          `The MIDI controller "${name}" is not plugged in: plug it in, or use the keyboard.`,
        ]
      }
      if (status === "busy") {
        return [
          `The MIDI controller "${name}" cannot be used, probably because of another application: close it, or use the keyboard.`,
        ]
      }
      return []
    })

type FixtureLevelHandler = (level: number) => void
let fixtureLevelHandler: FixtureLevelHandler | null = null

/** The Fixtures view is open on a fixture. Returns how to stop. */
export const onFixtureLevel = (handler: FixtureLevelHandler) => {
  fixtureLevelHandler = handler
  return () => {
    if (fixtureLevelHandler === handler) fixtureLevelHandler = null
  }
}

/** A button that bounces must not confirm the jump it has just asked for. */
const CONFIRM_GUARD_MS = 500
let backAsked: { request: object; at: number } | null = null

/** What a controller did that the UI must show or finish. */
export const handleMidiRequest = (request: MidiRequest) => {
  const playback = usePlaybackStore.getState()
  switch (request.type) {
    case "back": {
      const { jumpRequest } = playback
      if (!jumpRequest) {
        playback.requestBack()
        const asked = usePlaybackStore.getState().jumpRequest
        backAsked = asked && { request: asked, at: performance.now() }
      } else if (
        // Never another jump, asked for on the screen.
        backAsked?.request === jumpRequest &&
        performance.now() - backAsked.at >= CONFIRM_GUARD_MS
      ) {
        playback.confirmJump()
      }
      return
    }
    case "blackout":
      showBlackout(request.active)
      return
    case "emergency-stop":
      // Rust has stopped everything; `audio-ended` takes the sounds off.
      showBlackout(true)
      usePlaybackStore.setState({
        jumpRequest: null,
        activeProcesses: playback.activeProcesses.filter(
          ({ type }) => type === "audio",
        ),
      })
      return
    case "fixture-level":
      fixtureLevelHandler?.(request.level)
  }
}

const BLACKOUT_KEY = "midi-blackout"

/** Outside the live, nothing else on screen would explain the dark stage. */
const showBlackout = (active: boolean) => {
  useDMXStore.setState({ isBlackout: active })
  if (!active) {
    useNotificationStore.getState().resolve(BLACKOUT_KEY)
  } else if (!usePlaybackStore.getState().isLive) {
    notify({
      severity: "warning",
      source: "midi",
      key: BLACKOUT_KEY,
      title: "Blackout on, from the MIDI controller",
      detail: "To bring the light back, press B in the Live view.",
    })
  }
}
