import { highestPatchedChannel } from "@/lib/dmx-utils"
import { useProjectStore } from "@/lib/stores/project-store"
import { invoke } from "@tauri-apps/api/core"
import { useEffect } from "react"

/**
 * Sends only the channels the patch uses: the fewer there are, the faster the
 * DMX output refreshes and the smoother the fades.
 */
export function useDmxOutputChannels() {
  const channels = useProjectStore((state) =>
    highestPatchedChannel(state.project?.fixtures),
  )

  useEffect(() => {
    invoke("set_dmx_output_channels", { channels }).catch((error) => {
      // Not worth interrupting anyone: the output simply stays at its last size.
      console.error("Could not set the DMX output size:", error)
    })
  }, [channels])
}
