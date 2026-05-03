import { invoke } from "@tauri-apps/api/core"
import { create } from "zustand"
import { Transition } from "../types"

interface DMXState {
  // 512 DMX channels
  universe: Uint8Array
  isBlackout: boolean
  transition: Transition | null

  // Serial connection
  isConnected: boolean
  isMockMode: boolean

  // Actions
  setChannel: (channel: number, value: number) => void
  setChannels: (channels: { channel: number; value: number }[]) => void
  setUniverse: (universe: Uint8Array, transition?: Transition) => Promise<void>
  blackout: () => Promise<void>

  // Connection
  connect: (path: string) => Promise<boolean>
  disconnect: () => Promise<void>
  setMockMode: (enabled: boolean) => void
}

// DMX packet header for Enttec Open DMX USB
const DMX_THREAD_INTERVAL = 20 // ms

export const useDMXStore = create<DMXState>()((set, get) => {
  // 1. Définition de la logique d'initialisation
  const initialize = async () => {
    try {
      // On récupère l'état complet (connexion + dernier univers)
      // en une seule fois pour éviter les sauts d'interface
      const [connected, lastUniverse] =
        await invoke<[boolean, number[]]>("get_dmx_state")

      if (connected) {
        set({
          isConnected: true,
          isMockMode: false,
          universe: new Uint8Array(lastUniverse),
          transition: null,
        })
        syncWithRust(new Uint8Array(lastUniverse))
        console.log("DMX Store synchronisé avec Rust")
      }
    } catch (e) {
      console.error("Échec de la synchronisation au démarrage:", e)
    }
  }

  // 2. EXÉCUTION IMMÉDIATE
  initialize()

  return {
    universe: new Uint8Array(512).fill(0),
    isConnected: false,
    isMockMode: true,
    isBlackout: false,
    transition: null,

    setChannel: (channel, value) => {
      if (channel < 1 || channel > 512) return
      const { universe, isConnected } = get()
      const newUniverse = new Uint8Array(universe)
      newUniverse[channel - 1] = Math.max(0, Math.min(255, value))
      set({ universe: newUniverse })

      if (!isConnected) return
      syncWithRust(newUniverse)
    },

    setChannels: (channels) => {
      const { universe, isConnected } = get()
      const newUniverse = new Uint8Array(universe)
      channels.forEach(({ channel, value }) => {
        if (channel >= 1 && channel <= 512) {
          newUniverse[channel - 1] = Math.max(0, Math.min(255, value))
        }
      })
      set({ universe: newUniverse })

      if (!isConnected) return
      syncWithRust(newUniverse)
    },

    setUniverse: async (universe, transition) => {
      const { isConnected } = get()
      const sanitized = universe.slice(0, 512)

      set({ universe: sanitized })

      if (!isConnected) return
      await syncWithRust(sanitized, transition)
    },

    blackout: async () => {
      const { isBlackout, universe, isConnected } = get()
      const newUniverse = isBlackout ? universe : new Uint8Array(512).fill(0)

      set({ isBlackout: !isBlackout })

      if (!isConnected) return
      await syncWithRust(newUniverse)
    },

    connect: async (path: string) => {
      try {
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
  }
})

// Fonction utilitaire interne pour éviter la répétition
const syncWithRust = async (universe: Uint8Array, transition?: Transition) => {
  console.log(`[DMX Sync] ${transition ? "Transition" : "Universe"} update`)
  try {
    if (transition) {
      await invoke("start_dmx_transition", {
        targetUniverse: Array.from(universe),
        durationMs: transition.duration * 1000,
        easing: transition.easing,
      })
    } else {
      await invoke("update_dmx_universe", {
        newUniverse: Array.from(universe),
      })
    }
  } catch (e) {
    console.error("DMX Sync Error:", e)
  }
}
