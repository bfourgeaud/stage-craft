import { invoke } from "@tauri-apps/api/core"
import { toast } from "sonner"
import { create } from "zustand"
import { Transition } from "../types"
import { runTask } from "./activity-store"
import {
  errorMessage,
  notify,
  notifyPromise,
  useNotificationStore,
} from "./notification-store"

/** Real state of the link during a session, reported by the Rust engine. */
export type DMXLinkStatus = "ok" | "no-signal" | "reconnecting"

export type DMXInterfaceKind =
  "stagecraft-box" | "enttec-usb-pro" | "enttec-open-dmx"

/** `open-dmx` is an explicit choice: this device cannot be identified. */
export type DMXConnectMode = "auto" | "open-dmx"

export interface DMXUsbIdentity {
  vid: number
  pid: number
  serialNumber: string | null
  manufacturer: string | null
  product: string | null
}

export interface DMXPortInfo {
  path: string
  usb: DMXUsbIdentity | null
  openDmxCandidate: boolean
}

export interface DMXInterfaceInfo {
  kind: DMXInterfaceKind
  name: string
  firmware: string | null
  protocol: number | null
  hardwareRevision: number | null
  serialNumber: string | null
  breakUs: number | null
  mabUs: number | null
  interfaceRateHz: number | null
  usb: DMXUsbIdentity | null
}

/** Measurements sent by the Rust engine once per second during a session. */
export interface DMXHealth {
  outputHz: number
  targetHz: number
  /** Real refresh of the DMX line, when it is known. */
  dmxRefreshHz: number | null
  channels: number
  framesSent: number
  writeErrors: number
  lastReplyMs: number | null
  interfaceUptimeS: number | null
  interfaceFramesOk: number | null
  interfaceFramesBad: number | null
  restarts: number
}

export interface DMXLinkEvent {
  status: DMXLinkStatus
  port: string | null | undefined
  interface: DMXInterfaceInfo | null
}

/** Offered before connecting to an interface with an out-of-date firmware. */
export interface DMXFirmwareOffer {
  /** Null for a firmware too old to report its version. */
  installed: string | null
  available: string
  canConnectAnyway: boolean
}

type DMXConnectOutcome =
  | { status: "connected"; interface: DMXInterfaceInfo }
  | ({ status: "outdated-firmware" } & DMXFirmwareOffer)

export type DMXConnectResult =
  | { status: "connected" }
  | { status: "failed" }
  | ({ status: "outdated-firmware" } & DMXFirmwareOffer)

interface DMXConnectOptions {
  mode?: DMXConnectMode
  allowOutdated?: boolean
}

interface DMXSnapshot {
  port: string | null
  universe: number[]
  status: DMXLinkStatus
  interface: DMXInterfaceInfo | null
  blackout: boolean
}

interface DMXState {
  // 512 DMX channels
  universe: Uint8Array
  isBlackout: boolean
  transition: Transition | null

  // Serial connection
  /** A session is open. It stays true while the Rust engine reconnects. */
  isConnected: boolean
  connectedPort: string | null
  linkStatus: DMXLinkStatus
  interfaceInfo: DMXInterfaceInfo | null

  // Actions
  setChannel: (channel: number, value: number) => void
  setChannels: (channels: { channel: number; value: number }[]) => void
  setUniverse: (universe: Uint8Array, transition?: Transition) => Promise<void>
  /** Shows a universe set by the playback engine, without sending it. */
  showUniverse: (universe: Uint8Array) => void
  /**
   * Sets (or toggles, without a value) the blackout of the Rust output stage.
   * Every frame goes out at zero, whatever the universe; the universe and the
   * fades go on underneath and come back when it is released.
   */
  blackout: (value?: boolean) => Promise<void>
  /**
   * Emergency stop, done entirely in Rust: blackout, running fade frozen,
   * every sound and the projection stopped.
   */
  emergencyStop: () => Promise<void>

  // Connection
  connect: (
    path: string,
    options?: DMXConnectOptions,
  ) => Promise<DMXConnectResult>
  /** Installs the firmware shipped with the app, then connects. Returns the error, if any. */
  updateFirmware: (path: string) => Promise<string | null>
  disconnect: () => Promise<void>
  applyLinkEvent: (event: DMXLinkEvent) => void
}

/**
 * Kept apart from `useDMXStore`: most of its consumers read it without a
 * selector and would re-render every second.
 */
export const useDMXHealthStore = create<{ health: DMXHealth | null }>()(() => ({
  health: null,
}))

const clearHealth = () => useDMXHealthStore.setState({ health: null })

export const useDMXStore = create<DMXState>()((set, get) => {
  // 1. Définition de la logique d'initialisation
  const initialize = async () => {
    try {
      // On récupère l'état complet (connexion + dernier univers)
      // en une seule fois pour éviter les sauts d'interface
      const snapshot = await invoke<DMXSnapshot>("get_dmx_state")
      set({ isBlackout: snapshot.blackout })

      if (snapshot.port) {
        set({
          isConnected: true,
          connectedPort: snapshot.port,
          linkStatus: snapshot.status,
          interfaceInfo: snapshot.interface,
          universe: new Uint8Array(snapshot.universe),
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

  const setConnected = (path: string, interfaceInfo: DMXInterfaceInfo) => {
    clearHealth()
    set({
      isConnected: true,
      connectedPort: path,
      linkStatus: "ok",
      interfaceInfo,
    })
  }

  return {
    universe: new Uint8Array(512).fill(0),
    isConnected: false,
    connectedPort: null,
    linkStatus: "ok",
    interfaceInfo: null,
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

    showUniverse: (universe) => set({ universe: universe.slice(0, 512) }),

    // Independent of the connection: a blackout set before connecting holds.
    blackout: async (value) => {
      // Shown at once; corrected below with the real state if needed.
      if (value !== undefined) set({ isBlackout: value })
      try {
        const active = await invoke<boolean>("set_dmx_blackout", {
          active: value ?? null,
        })
        set({ isBlackout: active })
      } catch (e) {
        notify({
          severity: "error",
          source: "dmx",
          title: "Blackout failed",
          detail: errorMessage(e),
        })
      }
    },

    emergencyStop: async () => {
      set({ isBlackout: true })
      try {
        await invoke("emergency_stop")
      } catch (e) {
        notify({
          severity: "error",
          source: "dmx",
          title: "Emergency stop failed",
          detail: errorMessage(e),
        })
      }
    },

    connect: async (path, { mode = "auto", allowOutdated = false } = {}) => {
      try {
        const outcome = await notifyPromise(
          () =>
            invoke<DMXConnectOutcome>("open_dmx_port", {
              path,
              mode,
              allowOutdated,
            }),
          {
            source: "dmx",
            key: DMX_CONNECTION_KEY,
            loading: `Looking for a DMX interface on ${path}…`,
            success: (result) =>
              result.status === "connected"
                ? `${result.interface.name} connected on ${path}`
                : `Firmware update needed on ${path}`,
            error: `Could not connect to ${path}`,
          },
        )
        if (outcome.status === "outdated-firmware") {
          // The caller shows a dialog with everything the toast would say.
          toast.dismiss(DMX_CONNECTION_KEY)
          return outcome
        }
        setConnected(path, outcome.interface)
        return { status: "connected" }
      } catch (error) {
        console.error("Erreur de connexion DMX :", error)
        return { status: "failed" }
      }
    },

    updateFirmware: async (path) => {
      try {
        const interfaceInfo = await runTask(
          `Updating firmware on ${path}…`,
          () => invoke<DMXInterfaceInfo>("update_dmx_firmware", { path }),
        )
        setConnected(path, interfaceInfo)
        notify({
          severity: "success",
          source: "dmx",
          key: DMX_CONNECTION_KEY,
          title: `Firmware updated, ${interfaceInfo.name} connected on ${path}`,
        })
        return null
      } catch (error) {
        console.error("Erreur de mise à jour du firmware :", error)
        return errorMessage(error)
      }
    },

    disconnect: async () => {
      try {
        await invoke("close_dmx_port")
      } catch (e) {
        console.error(e)
      } finally {
        clearHealth()
        set({
          isConnected: false,
          connectedPort: null,
          linkStatus: "ok",
          interfaceInfo: null,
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

    applyLinkEvent: ({ status, port, interface: interfaceInfo }) => {
      // An event already in flight when the user disconnected.
      if (!get().isConnected) return
      set({
        linkStatus: status,
        interfaceInfo,
        ...(port ? { connectedPort: port } : {}),
      })
      // A warning from before a reconnection no longer applies.
      if (status === "ok") {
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
