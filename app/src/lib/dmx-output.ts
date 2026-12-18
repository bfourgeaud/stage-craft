import { useDMXStore } from "@/lib/stores/dmx-store"
import { invoke } from "@tauri-apps/api/core"

/** Enough to see a fade move, far below the rate of the DMX line. */
const READ_EVERY_MS = 33
const CHANNELS = 512

/**
 * Follows the values on the DMX line: fades, light master and blackout
 * included, unlike the universe of the store which holds what was asked for.
 */
export class DmxOutputReader {
  /** Last values read. Replaced, never modified, when one of them changes. */
  values: Uint8Array = new Uint8Array(CHANNELS)
  private isReading = false
  private lastRead = -Infinity

  /** To call at each frame: reads at its own pace, one request at a time. */
  refresh(now: number) {
    if (this.isReading || now - this.lastRead < READ_EVERY_MS) return
    this.isReading = true
    this.lastRead = now
    invoke<ArrayBuffer>("get_dmx_output")
      .then((buffer) => this.update(new Uint8Array(buffer)))
      // The engine does not answer: what was asked for is the best guess.
      .catch(() => this.update(useDMXStore.getState().universe))
      .finally(() => {
        this.isReading = false
      })
  }

  private update(values: Uint8Array) {
    if (values.length !== CHANNELS) return
    if (values.some((value, i) => value !== this.values[i])) {
      this.values = values
    }
  }
}
