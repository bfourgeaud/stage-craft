import { Events } from "@/lib/constants"
import { useDMXHealthStore, useDMXStore } from "@/lib/stores/dmx-store"
import { errorMessage, notify } from "@/lib/stores/notification-store"
import {
  handleMidiRequest,
  midiRequestSchema,
  midiStateSchema,
  useMidiStore,
} from "@/lib/stores/midi-store"
import {
  usePlaybackStore,
  type Levels,
  type PlaybackActionEvent,
  type PlaybackSnapshot,
} from "@/lib/stores/playback-store"
import { useVideoProgressStore } from "./use-audio-progress"
import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { useEffect } from "react"
import { z } from "zod"

// Rust serializes `Option::None` as null.
const optionalText = z
  .string()
  .nullish()
  .transform((value) => value ?? undefined)

const appNotificationSchema = z.object({
  severity: z.enum(["info", "success", "warning", "error"]),
  source: z.enum(["dmx", "midi", "audio", "video", "project", "system"]),
  title: z.string().min(1),
  detail: optionalText,
  key: optionalText,
})

const usbIdentitySchema = z.object({
  vid: z.number(),
  pid: z.number(),
  serialNumber: z.string().nullable(),
  manufacturer: z.string().nullable(),
  product: z.string().nullable(),
})

const dmxInterfaceSchema = z.object({
  kind: z.enum(["stagecraft-box", "enttec-usb-pro", "enttec-open-dmx"]),
  name: z.string(),
  firmware: z.string().nullable(),
  protocol: z.number().nullable(),
  hardwareRevision: z.number().nullable(),
  serialNumber: z.string().nullable(),
  breakUs: z.number().nullable(),
  mabUs: z.number().nullable(),
  interfaceRateHz: z.number().nullable(),
  usb: usbIdentitySchema.nullable(),
})

const dmxLinkSchema = z.object({
  status: z.enum(["ok", "no-signal", "reconnecting"]),
  port: z.string().nullable(),
  interface: dmxInterfaceSchema.nullable(),
})

const dmxHealthSchema = z.object({
  outputHz: z.number(),
  targetHz: z.number(),
  dmxRefreshHz: z.number().nullable(),
  channels: z.number(),
  framesSent: z.number(),
  writeErrors: z.number(),
  lastReplyMs: z.number().nullable(),
  interfaceUptimeS: z.number().nullable(),
  interfaceFramesOk: z.number().nullable(),
  interfaceFramesBad: z.number().nullable(),
  restarts: z.number(),
})

// `audio.rs`, `AudioEnded`
const audioEndedSchema = z.object({
  assetId: z.string(),
  playId: z.number(),
  reason: z.enum(["finished", "stopped"]),
})

// `projection.tsx`, `MediaEndedEvent`
const mediaEndedSchema = z.object({ playId: z.number() })

// `projection.tsx`, `MediaFailedEvent`
const mediaFailedSchema = z.object({
  playId: z.number(),
  name: z.string(),
  reason: z.string(),
  stillPlaying: z.boolean(),
})

// `projection.tsx`, `MediaProgressEvent`
const mediaProgressSchema = z.object({
  playId: z.number(),
  positionMs: z.number(),
  durationMs: z.number().nullable(),
  paused: z.boolean(),
})

// `cues.rs`, `Snapshot`
const playbackStateSchema: z.ZodType<PlaybackSnapshot> = z.object({
  isLive: z.boolean(),
  isPlaying: z.boolean(),
  isPaused: z.boolean(),
  hasEnded: z.boolean(),
  current: z.object({ sceneId: z.string(), cueIndex: z.number() }).nullable(),
  next: z.object({ sceneId: z.string(), cueIndex: z.number() }).nullable(),
  waiting: z
    .discriminatedUnion("type", [
      z.object({ type: z.literal("go") }),
      z.object({
        type: z.literal("time"),
        remainingMs: z.number(),
        totalMs: z.number(),
      }),
    ])
    .nullable(),
  go: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("cue") }),
    z.object({
      kind: z.literal("none"),
      reason: z.enum(["not-live", "paused", "running", "end-of-show"]),
    }),
  ]),
})

const processType = z.enum(["light-preset", "audio", "video"])

// `playback.rs`, `ActionEvent`
const playbackActionSchema: z.ZodType<PlaybackActionEvent> =
  z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("started"),
      actionId: z.string(),
      type: processType,
      label: z.string(),
      mediaId: z.string().nullable(),
      presetId: z.string().nullable(),
      playId: z.number().nullable(),
      volume: z.number(),
      paused: z.boolean(),
    }),
    z.object({
      kind: z.enum(["paused", "resumed"]),
      type: processType,
      mediaId: z.string().nullable(),
      byCue: z.boolean(),
    }),
    z.object({
      kind: z.enum(["stopped", "fading-out"]),
      type: processType,
      mediaId: z.string().nullable(),
    }),
    z.object({ kind: z.literal("cleared") }),
    z.object({
      kind: z.literal("failed"),
      actionId: z.string(),
      type: processType,
      sceneId: z.string(),
      cueIndex: z.number(),
      message: z.string(),
    }),
  ])

// `levels.rs`, `Levels`
const levelsSchema: z.ZodType<Levels> = z.object({
  light: z.number(),
  sound: z.number(),
  currentSound: z
    .object({ assetId: z.string(), volume: z.number() })
    .nullable(),
})

/**
 * Feeds the status bar with events coming from outside React:
 * - `app-notification` Tauri events, with the payload described by the schema;
 * - `dmx-link` Tauri events, with the real state of the DMX link;
 * - `dmx-health` Tauri events, with the output measurements;
 * - `audio-ended` (Rust) and `media-ended` (projection window), so a sound or
 *   a video played to its end no longer shows as playing;
 * - `media-failed` (projection window): a media that cannot be shown;
 * - `playback-state` and `playback-action` (Rust): where the show is and what
 *   its cues do on stage;
 * - `levels`, `midi-state` and `midi-request` (Rust): the MIDI controllers;
 * - promise rejections nobody caught, such as a failed `invoke` during playback.
 */
export function useAppEvents() {
  useEffect(() => {
    let disposed = false
    const unlisteners: (() => void)[] = []

    const subscribe = <T>(
      event: Events,
      schema: z.ZodType<T>,
      handler: (value: T) => void,
    ) =>
      listen<unknown>(event, ({ payload }) => {
        const parsed = schema.safeParse(payload)
        if (parsed.success) {
          handler(parsed.data)
        } else {
          console.warn(`Invalid ${event} event:`, payload)
        }
      })
        .then((stop) => {
          if (disposed) stop()
          else unlisteners.push(stop)
        })
        .catch((error) => {
          console.error(`Could not listen to ${event} events:`, error)
        })

    subscribe(Events.APP_NOTIFICATION, appNotificationSchema, (notification) =>
      notify(notification, { logged: true }),
    )
    subscribe(Events.DMX_LINK, dmxLinkSchema, (event) =>
      useDMXStore.getState().applyLinkEvent(event),
    )
    subscribe(Events.DMX_HEALTH, dmxHealthSchema, (health) => {
      if (useDMXStore.getState().isConnected) {
        useDMXHealthStore.setState({ health })
      }
    })

    subscribe(Events.AUDIO_ENDED, audioEndedSchema, ({ playId }) =>
      usePlaybackStore.getState().mediaEnded("audio", playId),
    )
    subscribe(Events.MEDIA_ENDED, mediaEndedSchema, ({ playId }) =>
      usePlaybackStore.getState().mediaEnded("video", playId),
    )
    subscribe(Events.MEDIA_FAILED, mediaFailedSchema, (failure) =>
      usePlaybackStore.getState().mediaFailed(failure),
    )
    subscribe(Events.MEDIA_PROGRESS, mediaProgressSchema, (progress) =>
      useVideoProgressStore.setState({ progress }),
    )

    subscribe(Events.PLAYBACK_STATE, playbackStateSchema, (snapshot) =>
      usePlaybackStore.getState().applySnapshot(snapshot),
    )
    subscribe(Events.PLAYBACK_ACTION, playbackActionSchema, (action) =>
      usePlaybackStore.getState().applyAction(action),
    )
    subscribe(Events.LEVELS, levelsSchema, (levels) =>
      usePlaybackStore.getState().applyLevels(levels),
    )
    subscribe(Events.MIDI_STATE, midiStateSchema, (state) =>
      useMidiStore.setState(state),
    )
    subscribe(Events.MIDI_REQUEST, midiRequestSchema, handleMidiRequest)
    invoke("get_levels")
      .then((levels) =>
        usePlaybackStore.getState().applyLevels(levelsSchema.parse(levels)),
      )
      .catch((error) => console.warn("No levels:", error))
    invoke("get_midi_state")
      .then((state) => useMidiStore.setState(midiStateSchema.parse(state)))
      .catch((error) => console.warn("No MIDI state:", error))
    // GO of the controller waits for the answer, like Space.
    const sendConfirming = () =>
      void invoke("midi_set_confirming", {
        confirming: usePlaybackStore.getState().jumpRequest !== null,
      }).catch(() => {})
    sendConfirming()
    unlisteners.push(
      usePlaybackStore.subscribe((state, before) => {
        if (state.jumpRequest !== before.jumpRequest) sendConfirming()
      }),
    )

    // The window may have been reloaded while a show runs.
    invoke("get_playback_state")
      .then((state) => {
        const snapshot = playbackStateSchema.parse(state)
        if (snapshot.isLive || snapshot.isPlaying) {
          usePlaybackStore.getState().applySnapshot(snapshot)
        }
      })
      .catch((error) => console.warn("No playback state:", error))

    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      notify({
        severity: "error",
        source: "system",
        title: "Unexpected error",
        detail: errorMessage(event.reason),
      })
    }
    window.addEventListener("unhandledrejection", onUnhandledRejection)

    return () => {
      disposed = true
      unlisteners.forEach((stop) => stop())
      window.removeEventListener("unhandledrejection", onUnhandledRejection)
    }
  }, [])
}
