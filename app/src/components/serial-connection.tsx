import { invoke } from "@tauri-apps/api/core"
import { ReactNode, useEffect, useState } from "react"

import {
  AlertCircle,
  CheckCircle2,
  RefreshCcw,
  Settings2,
  Unplug,
  Usb,
} from "lucide-react"
// Importe ici tes composants de Dialog (ex: Shadcn)
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { useDMXStore } from "@/lib/stores/dmx-store"

export function DMXConnectionDialog({ trigger }: { trigger?: ReactNode }) {
  const { isConnected, connectedPort, linkStatus, connect, disconnect } =
    useDMXStore()
  const [ports, setPorts] = useState<string[]>([])
  const [selectedPort, setSelectedPort] = useState<string>("")
  const [isLoading, setIsLoading] = useState(false)
  const [open, setOpen] = useState(false)

  const fetchPorts = async () => {
    setIsLoading(true)
    try {
      const availablePorts = await invoke<string[]>("list_serial_ports")
      setPorts(availablePorts)
      if (availablePorts.length > 0 && !selectedPort) {
        setSelectedPort(availablePorts[0])
      }
    } catch (err) {
      console.error("Erreur ports:", err)
    } finally {
      setIsLoading(false)
    }
  }

  // Refresh auto quand on ouvre le dialog
  useEffect(() => {
    if (open && !isConnected) {
      fetchPorts()
    }
  }, [open, isConnected])

  const handleConnect = async () => {
    const success = await connect(selectedPort)
    if (success) setOpen(false) // Ferme le dialog si réussi
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button
            variant={isConnected ? "destructive" : "secondary"}
            className="w-full"
          >
            {isConnected ? (
              <Unplug className="mr-2 h-4 w-4" />
            ) : (
              <Usb className="mr-2 h-4 w-4" />
            )}
            {isConnected ? "Disconnect" : "Connect DMX"}
          </Button>
        )}
      </DialogTrigger>

      <DialogContent className="sm:max-w-106.25">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Settings2 className="h-5 w-5" />
            Connect Serial interface
          </DialogTitle>
        </DialogHeader>

        <div className="grid gap-4 py-4">
          <div className="flex items-center justify-between">
            <label className="text-sm font-medium">Interface détectée</label>
            <Button
              variant="ghost"
              onClick={fetchPorts}
              disabled={isLoading || isConnected}
            >
              <RefreshCcw
                className={`h-4 w-4 mr-2 ${isLoading ? "animate-spin" : ""}`}
              />
              Actualiser
            </Button>
          </div>

          {isConnected && linkStatus !== "ok" ? (
            <div className="flex items-center p-3 border rounded-md bg-amber-50 text-amber-700 border-amber-200">
              <AlertCircle className="h-5 w-5 mr-2" />
              <span className="text-sm font-medium">
                {linkStatus === "reconnecting"
                  ? `Interface perdue, reconnexion à ${connectedPort ?? selectedPort}…`
                  : `Connecté à ${connectedPort ?? selectedPort}, mais l'interface ne reçoit rien`}
              </span>
            </div>
          ) : isConnected ? (
            <div className="flex items-center p-3 border rounded-md bg-green-50 text-green-700 border-green-200">
              <CheckCircle2 className="h-5 w-5 mr-2" />
              <span className="text-sm font-medium">
                Connecté au port : {connectedPort ?? selectedPort}
              </span>
            </div>
          ) : (
            <select
              className="w-full p-2 border rounded-md bg-background text-sm"
              value={selectedPort}
              onChange={(e) => setSelectedPort(e.target.value)}
              disabled={ports.length === 0}
            >
              {ports.length === 0 ? (
                <option value="">Aucun port trouvé</option>
              ) : (
                ports.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))
              )}
            </select>
          )}

          {ports.length === 0 && !isConnected && (
            <div className="flex items-start p-3 border rounded-md bg-amber-50 text-amber-700 border-amber-200">
              <AlertCircle className="h-5 w-5 mr-2 mt-0.5" />
              <p className="text-xs">
                Aucun port COM détecté. Vérifiez que votre boîtier Enttec est
                branché et que les drivers FTDI sont installés.
              </p>
            </div>
          )}
        </div>

        <DialogFooter>
          {isConnected ? (
            <Button variant="destructive" onClick={disconnect}>
              Deconnecter
            </Button>
          ) : (
            <Button onClick={handleConnect} disabled={!selectedPort}>
              Connexion
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
