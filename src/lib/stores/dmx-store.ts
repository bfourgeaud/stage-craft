import { throttle } from "@tanstack/pacer"
import { invoke } from "@tauri-apps/api/core"
import { create } from "zustand"
import { subscribeWithSelector } from "zustand/middleware"

interface DMXState {
  // 512 DMX channels
  universe: Uint8Array
  isBlackout: boolean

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
  subscribeWithSelector((set, get) => {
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
      isBlackout: false,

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
        const { isBlackout, universe } = get()
        const newUniverse = isBlackout ? universe : new Uint8Array(512).fill(0)

        try {
          invoke("update_dmx_universe", {
            newUniverse,
          })
        } catch (error) {
          console.error("Failed to send DMX :", error)
        }

        set({ isBlackout: !isBlackout })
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

      sendDMX: throttle(
        async () => {
          const { universe, isConnected, isMockMode } = get()

          // En mode Mock ou déconnecté, on ne fait rien
          if (isMockMode || !isConnected) return

          try {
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
    }
  }),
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
