import { throttle } from "@tanstack/pacer"
import { invoke } from "@tauri-apps/api/core"
import { create } from "zustand"
import { subscribeWithSelector } from "zustand/middleware"

interface DMXState {
  // 512 DMX channels
  universe: Uint8Array

  // Serial connection
  isConnected: boolean
  isMockMode: boolean

  // Actions
  setChannel: (channel: number, value: number) => void
  setChannels: (channels: { channel: number; value: number }[]) => void
  setUniverse: (universe: Uint8Array) => void
  blackout: () => void

  // Connection
  connect: (path: string) => Promise<boolean>
  disconnect: () => Promise<void>
  setMockMode: (enabled: boolean) => void

  // Output
  sendDMX: () => void
}

// DMX packet header for Enttec Open DMX USB
const DMX_THREAD_INTERVAL = 20 // ms

export const useDMXStore = create<DMXState>()(
  subscribeWithSelector((set, get) => ({
    universe: new Uint8Array(512).fill(0),
    isConnected: false,
    isMockMode: true,

    setChannel: (channel, value) => {
      if (channel < 1 || channel > 512) return
      const { universe } = get()
      const newUniverse = new Uint8Array(universe)
      newUniverse[channel - 1] = Math.max(0, Math.min(255, value))
      set({ universe: newUniverse })
    },

    setChannels: (channels) => {
      const { universe } = get()
      const newUniverse = new Uint8Array(universe)
      channels.forEach(({ channel, value }) => {
        if (channel >= 1 && channel <= 512) {
          newUniverse[channel - 1] = Math.max(0, Math.min(255, value))
        }
      })
      set({ universe: newUniverse })
    },

    setUniverse: (universe) => {
      set({ universe: universe.slice(0, 512) })
    },

    blackout: () => {
      set({ universe: new Uint8Array(512).fill(0) })
    },

    connect: async (path: string) => {
      try {
        // On appelle la fonction Rust que nous avons définie précédemment
        await invoke("open_dmx_port", { path })
        set({ isConnected: true, isMockMode: false })
        return true
      } catch (error) {
        console.error("Erreur de connexion DMX :", error)
        return false
      }
    },

    disconnect: async () => {
      try {
        await invoke("close_dmx_port") // À ajouter dans ton Rust
      } catch (e) {
        console.error(e)
      } finally {
        set({ isConnected: false, isMockMode: true })
      }
    },

    setMockMode: (enabled) => {
      set({ isMockMode: enabled })
    },

    sendDMX: throttle(
      async () => {
        const { universe, isConnected, isMockMode } = get()

        // En mode Mock ou déconnecté, on ne fait rien
        if (isMockMode || !isConnected) return

        try {
          // Note : l'argument doit s'appeler 'newUniverse' pour correspondre à 'new_universe' en Rust
          await invoke("update_dmx_universe", {
            newUniverse: Array.from(universe),
          })
        } catch (error) {
          console.error("Failed to send DMX :", error)
        }
      },
      {
        wait: DMX_THREAD_INTERVAL,
        trailing: true,
      },
    ),
  })),
)

/**
 * 3. LE LISTENER AUTOMATIQUE
 * On s'abonne aux changements de 'universe'.
 * Chaque fois que l'univers change, Zustand appelle cette fonction
 * avec la valeur la plus à jour.
 */
useDMXStore.subscribe(
  (state) => state.universe,
  () => {
    const { isConnected, isMockMode, sendDMX } = useDMXStore.getState()
    if (isConnected && !isMockMode) {
      sendDMX()
    }
  },
)
