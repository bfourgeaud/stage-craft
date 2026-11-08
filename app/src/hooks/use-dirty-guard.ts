import { useProjectStore } from "@/lib/stores/project-store"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { ask } from "@tauri-apps/plugin-dialog"
import { useEffect } from "react"

export function useDirtyGuard() {
  const isDirty = useProjectStore((s) => s.isDirty)

  useEffect(() => {
    const unlisten = getCurrentWindow().onCloseRequested(async (event) => {
      if (isDirty) {
        // Empêche la fermeture immédiate
        event.preventDefault()

        const confirm = await ask(
          "Vous avez des modifications non sauvegardées. Voulez-vous vraiment quitter ?",
          { title: "Modifications en cours", kind: "warning" },
        )

        if (confirm) {
          getCurrentWindow().destroy() // Force la fermeture
        }
      }
    })

    return () => {
      unlisten.then((f) => f())
    }
  }, [isDirty])
}
