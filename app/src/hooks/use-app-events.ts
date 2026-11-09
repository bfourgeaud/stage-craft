import { Events } from "@/lib/constants"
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

/**
 * Feeds the status bar with events coming from outside React:
 * - `app-notification` Tauri events, with the payload described by the schema;
 * - promise rejections nobody caught, such as a failed `invoke` during playback.
 */
export function useAppEvents() {
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | undefined

    listen<unknown>(Events.APP_NOTIFICATION, ({ payload }) => {
      const notification = appNotificationSchema.safeParse(payload)
      if (notification.success) {
        notify(notification.data)
      } else {
        console.warn("Invalid app notification:", payload)
      }
    })
      .then((stop) => {
        if (disposed) stop()
        else unlisten = stop
      })
      .catch((error) => {
        console.error("Could not listen to app notifications:", error)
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
      unlisten?.()
      window.removeEventListener("unhandledrejection", onUnhandledRejection)
    }
  }, [])
}
