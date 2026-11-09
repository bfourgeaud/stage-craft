import { invoke } from "@tauri-apps/api/core"
import { create } from "zustand"
import { Transition } from "../types"
import {
  errorMessage,
  notify,
  notifyPromise,
  useNotificationStore,
} from "./notification-store"

/** Real state of the link during a session, reported by the Rust engine. */
export type DMXLinkStatus = "ok" | "no-signal" | "reconnecting"

interface DMXState {
  // 512 DMX channels
  universe: Uint8Array
  isBlackout: boolean
  transition: Transition | null

  // Serial connection
  /** A session is open. It stays true while the Rust engine reconnects. */
  isConnected: boolean
  isMockMode: boolean
  connectedPort: string | null
  linkStatus: DMXLinkStatus

  // Actions
  setChannel: (channel: number, value: number) => void
  setChannels: (channels: { channel: number; value: number }[]) => void
  setUniverse: (universe: Uint8Array, transition?: Transition) => Promise<void>
  blackout: (value?: boolean) => Promise<void>

  // Connection
  connect: (path: string) => Promise<boolean>
  disconnect: () => Promise<void>
  setMockMode: (enabled: boolean) => void
  setLinkStatus: (status: DMXLinkStatus) => void
}

export const useDMXStore = create<DMXState>()((set, get) => {
  // 1. Définition de la logique d'initialisation
  const initialize = async () => {
    try {
      // On récupère l'état complet (connexion + dernier univers)
      // en une seule fois pour éviter les sauts d'interface
      const [port, lastUniverse, linkStatus] =
        await invoke<[string | null, number[], DMXLinkStatus]>("get_dmx_state")

      if (port) {
        set({
          isConnected: true,
          isMockMode: false,
          connectedPort: port,
          linkStatus,
          universe: new Uint8Array(lastUniverse),
          transition: null,
        })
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
    connectedPort: null,
    linkStatus: "ok",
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

    blackout: async (value) => {
      const { isBlackout, universe, isConnected } = get()
      const nextBlackoutState = value === undefined ? !isBlackout : value

      const newUniverse = nextBlackoutState
        ? new Uint8Array(512).fill(0)
        : universe
      set({ isBlackout: nextBlackoutState })

      if (!isConnected) return
      await syncWithRust(newUniverse)
    },

    connect: async (path: string) => {
      try {
        await notifyPromise(() => invoke("open_dmx_port", { path }), {
          source: "dmx",
          key: DMX_CONNECTION_KEY,
          loading: `Connecting to ${path}…`,
          success: `DMX connected on ${path}`,
          error: `Could not connect to ${path}`,
        })
        set({
          isConnected: true,
          isMockMode: false,
          connectedPort: path,
          linkStatus: "ok",
        })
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
        set({
          isConnected: false,
          isMockMode: true,
          connectedPort: null,
          linkStatus: "ok",
        })
        useNotificationStore.getState().resolve(DMX_SIGNAL_KEY)
        notify({
          severity: "info",
          source: "dmx",
          key: DMX_CONNECTION_KEY,
          title: "DMX disconnected",
        })
      }
    },

    setMockMode: (enabled) => {
      set({ isMockMode: enabled })
    },

    setLinkStatus: (linkStatus) => {
      set({ linkStatus })
      // A warning from before a reconnection no longer applies.
      if (linkStatus === "ok") {
        useNotificationStore.getState().resolve(DMX_SIGNAL_KEY)
      }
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
    notify({
      severity: "error",
      source: "dmx",
      title: "DMX output update failed",
      detail: errorMessage(e),
    })
  }
}

// Shared with dmx.rs
const DMX_CONNECTION_KEY = "dmx-connection"
const DMX_SIGNAL_KEY = "dmx-interface-signal"
