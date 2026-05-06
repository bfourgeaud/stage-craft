import { MonitorDescriptor } from "@/lib/types"
import { invoke } from "@tauri-apps/api/core"
import { emit } from "@tauri-apps/api/event"
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow"
import { useEffect, useState } from "react"

export const ScreenSelector = () => {
  const [monitors, setMonitors] = useState<MonitorDescriptor[]>([])

  useEffect(() => {
    invoke<MonitorDescriptor[]>("get_available_monitors").then(setMonitors)
  }, [])

  const select = (monitor: MonitorDescriptor) => {
    // On renvoie le choix à la fenêtre principale via un événement
    emit("screen-selected", { name: monitor.name })
    // On ferme la fenêtre de sélection
    getCurrentWebviewWindow().close()
  }

  return (
    <div className="p-4 bg-zinc-900 text-white h-screen">
      <h1 className="text-lg font-bold mb-4">Écran de projection</h1>
      <div className="space-y-2">
        {monitors.map((m, idx) => (
          <button
            key={`${idx}-${m.name}`}
            onClick={() => select(m)}
            className="w-full p-3 bg-zinc-800 hover:bg-blue-600 rounded text-left transition-colors"
          >
            {m.name}{" "}
            <span className="text-xs opacity-50">
              ({m.width}x{m.height})
            </span>
            {m.is_primary && " (Principal)"}
          </button>
        ))}
      </div>
    </div>
  )
}
