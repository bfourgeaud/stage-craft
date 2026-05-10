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

export const openProjectionWindow = async (monitor: MonitorDescriptor) => {
  // On ouvre la fenêtre de projection
  await invoke("open_projection_window", { monitorName: monitor.name })

  // 3. Attente avec Timeout
  await new Promise<void>(async (resolve, reject) => {
    const timeout = setTimeout(() => {
      // On ne rejette pas forcément, on peut juste warn et resolve
      // pour ne pas bloquer tout le démarrage
      console.warn("Le projecteur a mis trop de temps à répondre.")
      unlisten() // Nettoyage de l'écouteur
      resolve()
    }, 3000)

    // Une fois l'événement reçu, on nettoie le timeout et on resolve
    const unlisten = await once(Events.PROJECTION_READY, () => {
      console.log("Projection screen ready")
      clearTimeout(timeout)
      resolve()
    })
  })
}
