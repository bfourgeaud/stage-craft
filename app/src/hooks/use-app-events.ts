import { Events } from "@/lib/constants"
import { useDMXHealthStore, useDMXStore } from "@/lib/stores/dmx-store"
import { errorMessage, notify } from "@/lib/stores/notification-store"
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
  source: z.enum(["dmx", "audio", "video", "project", "system"]),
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

/**
 * Feeds the status bar with events coming from outside React:
 * - `app-notification` Tauri events, with the payload described by the schema;
 * - `dmx-link` Tauri events, with the real state of the DMX link;
 * - `dmx-health` Tauri events, with the output measurements;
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
