import { invoke } from "@tauri-apps/api/core"
import { once } from "@tauri-apps/api/event"
import { Events } from "./constants"
import { usePlaybackStore } from "./stores/playback-store"
import { MonitorDescriptor } from "./types"

export const selectPlaybackScreen = async (): Promise<
  MonitorDescriptor | undefined
> => {
  const available = await invoke<MonitorDescriptor[]>("get_available_monitors")

  // Has only one screen
  if (available.length <= 1) {
    return available[0]
  }

  // Plusieurs écrans : on crée une promesse que l'UI résoudra
  return new Promise<MonitorDescriptor | undefined>((resolve) => {
    usePlaybackStore.setState({ monitorRequest: { available, resolve } })
  })
}

/** A slow projection window must not hold back the start of the show. */
const PROJECTION_READY_TIMEOUT_MS = 3000

export const openProjectionWindow = async (monitor: MonitorDescriptor) => {
  // Listening before the window opens: its "ready" can never be missed.
  let markReady = () => {}
  const ready = new Promise<void>((resolve) => (markReady = resolve))
  const unlisten = await once(Events.PROJECTION_READY, () => markReady())

  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      console.warn("Le projecteur a mis trop de temps à répondre.")
      resolve()
    }, PROJECTION_READY_TIMEOUT_MS)
  })

  try {
    await invoke("open_projection_window", { monitorName: monitor.name })
    await Promise.race([ready, timedOut])
  } finally {
    clearTimeout(timer)
    unlisten()
  }
}
