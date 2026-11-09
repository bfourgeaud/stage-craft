import { Events } from "@/lib/constants"
import { useDMXStore } from "@/lib/stores/dmx-store"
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

const dmxLinkSchema = z.object({
  status: z.enum(["ok", "no-signal", "reconnecting"]),
  port: optionalText,
})

/**
 * Feeds the status bar with events coming from outside React:
 * - `app-notification` Tauri events, with the payload described by the schema;
 * - `dmx-link` Tauri events, with the real state of the DMX link;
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

    subscribe(Events.APP_NOTIFICATION, appNotificationSchema, notify)
    subscribe(Events.DMX_LINK, dmxLinkSchema, ({ status }) =>
      useDMXStore.getState().setLinkStatus(status),
    )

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
