import { errorMessage, notify } from "@/lib/stores/notification-store"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { invoke } from "@tauri-apps/api/core"
import { useEffect } from "react"

/**
 * While live, the computer must not go to sleep, dim its screen or start the
 * screensaver. Rust holds the request; the OS drops it if the app quits.
 */
export function useKeepAwake() {
  const isLive = usePlaybackStore((s) => s.isLive)

  useEffect(() => {
    invoke("set_keep_awake", { enabled: isLive }).then(
      () => {},
      (error) =>
        notify({
          severity: "warning",
          source: "system",
          key: "keep-awake",
          title: "The computer may go to sleep during the show",
          detail: `${errorMessage(error)} Check the power settings of the computer.`,
        }),
    )
  }, [isLive])
}
