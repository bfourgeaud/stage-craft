import { invoke } from "@tauri-apps/api/core"
import { ReactNode, useEffect, useState } from "react"

import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  RefreshCcw,
  Settings2,
  Unplug,
  Usb,
} from "lucide-react"

import {
  FirmwareUpdateDialog,
  FirmwareUpdateRequest,
} from "@/components/firmware-update-dialog"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  DMXConnectMode,
  DMXInterfaceInfo,
  DMXPortInfo,
  DMXUsbIdentity,
  useDMXHealthStore,
  useDMXStore,
} from "@/lib/stores/dmx-store"

const hex = (value: number) => value.toString(16).toUpperCase().padStart(4, "0")

const usbId = (usb: DMXUsbIdentity) => `${hex(usb.vid)}:${hex(usb.pid)}`

function portLabel({ path, usb }: DMXPortInfo) {
  if (!usb) return `${path} · not a USB port`
  const name = usb.product ?? usb.manufacturer ?? "USB serial"
  return `${path} · ${name} (${usbId(usb)})`
}

function formatDuration(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return `${hours} h ${minutes} min`
  if (minutes > 0) return `${minutes} min ${seconds} s`
  return `${seconds} s`
}

function DetailRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right tabular-nums">{value}</dd>
    </>
  )
}

function InterfaceDetails({
  port,
  info,
}: {
  port: string | null
  info: DMXInterfaceInfo
}) {
  const health = useDMXHealthStore((state) => state.health)
  const version =
    info.protocol === null ? info.firmware : `${info.firmware} · protocol v${info.protocol}`

  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-xs">
      <DetailRow label="Interface" value={info.name} />
      <DetailRow label="Port" value={port ?? "—"} />
      {info.usb && <DetailRow label="USB ID" value={usbId(info.usb)} />}
      {version && <DetailRow label="Firmware" value={version} />}
      {info.hardwareRevision !== null && (
        <DetailRow label="Hardware revision" value={info.hardwareRevision} />
      )}
      {info.serialNumber && (
        <DetailRow label="Serial number" value={info.serialNumber} />
      )}
      {info.breakUs !== null && info.mabUs !== null && (
        <DetailRow
          label="DMX break / MAB"
          value={`${info.breakUs} / ${info.mabUs} µs`}
        />
      )}
      {health && (
        <>
          <DetailRow label="Channels sent" value={health.channels} />
          <DetailRow
            label="Output from this computer"
            value={`${health.outputHz.toFixed(1)} Hz (target ${Math.round(health.targetHz)} Hz)`}
          />
          {health.dmxRefreshHz !== null && (
            <DetailRow
              label="DMX refresh (interface)"
              value={`${health.dmxRefreshHz} Hz`}
            />
          )}
          <DetailRow
            label="Frames sent"
            value={health.framesSent.toLocaleString()}
          />
          <DetailRow label="Write errors" value={health.writeErrors} />
          {health.lastReplyMs !== null && (
            <DetailRow
              label="Last reply"
              value={`${(health.lastReplyMs / 1000).toFixed(1)} s ago`}
            />
          )}
          {health.interfaceUptimeS !== null && (
            <DetailRow
              label="Interface uptime"
              value={formatDuration(health.interfaceUptimeS)}
            />
          )}
          {health.interfaceFramesOk !== null &&
            health.interfaceFramesBad !== null && (
              <DetailRow
                label="Frames received / rejected"
                value={`${health.interfaceFramesOk.toLocaleString()} / ${health.interfaceFramesBad.toLocaleString()}`}
              />
            )}
          {health.restarts > 0 && (
            <DetailRow label="Interface restarts" value={health.restarts} />
          )}
        </>
      )}
    </dl>
  )
}

export function DMXConnectionDialog({ trigger }: { trigger?: ReactNode }) {
  const {
    isConnected,
    connectedPort,
    linkStatus,
    interfaceInfo,
    connect,
    disconnect,
  } = useDMXStore()
  const [ports, setPorts] = useState<DMXPortInfo[]>([])
  const [selectedPort, setSelectedPort] = useState<string>("")
  const [isLoading, setIsLoading] = useState(false)
  const [isConnecting, setIsConnecting] = useState(false)
  const [failedPort, setFailedPort] = useState<string | null>(null)
  const [firmwareRequest, setFirmwareRequest] =
    useState<FirmwareUpdateRequest | null>(null)
  const [open, setOpen] = useState(false)

  const fetchPorts = async () => {
    setIsLoading(true)
    try {
      const availablePorts = await invoke<DMXPortInfo[]>("list_serial_ports")
      setPorts(availablePorts)
      setSelectedPort((current) =>
        availablePorts.some((port) => port.path === current)
          ? current
          : (availablePorts[0]?.path ?? ""),
      )
    } catch (err) {
      console.error("Erreur ports:", err)
    } finally {
      setIsLoading(false)
    }
  }

  // Refresh auto quand on ouvre le dialog
  useEffect(() => {
    if (open && !isConnected) {
      setFailedPort(null)
      fetchPorts()
    }
  }, [open, isConnected])

  const handleConnect = async (
    mode: DMXConnectMode,
    allowOutdated = false,
  ) => {
    setIsConnecting(true)
    setFailedPort(null)
    const result = await connect(selectedPort, { mode, allowOutdated })
    setIsConnecting(false)

    if (result.status === "connected") {
      setFirmwareRequest(null)
      setOpen(false)
    } else if (result.status === "outdated-firmware") {
      setFirmwareRequest({ port: selectedPort, offer: result })
    } else {
      setFailedPort(selectedPort)
    }
  }

  const selected = ports.find((port) => port.path === selectedPort)
  const hasFailed = failedPort === selectedPort
  const canOfferOpenDmx = hasFailed && selected?.openDmxCandidate === true
  const canOfferInstall = hasFailed && Boolean(selected?.usb)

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
            DMX interface
          </DialogTitle>
        </DialogHeader>

        <div className="grid gap-4 py-4">
          {isConnected ? (
            <>
              {linkStatus === "ok" ? (
                <Alert>
                  <CheckCircle2 />
                  <AlertTitle>Connected</AlertTitle>
                  {interfaceInfo?.kind === "enttec-open-dmx" && (
                    <AlertDescription>
                      An Open DMX cannot report its state: StageCraft only knows
                      that the port is open.
                    </AlertDescription>
                  )}
                </Alert>
              ) : (
                <Alert variant="destructive">
                  <AlertCircle />
                  <AlertTitle>
                    {linkStatus === "reconnecting"
                      ? "Interface lost, reconnecting…"
                      : "The interface is not responding"}
                  </AlertTitle>
                  <AlertDescription>
                    Lights hold their last state.
                  </AlertDescription>
                </Alert>
              )}
              {interfaceInfo && (
                <InterfaceDetails port={connectedPort} info={interfaceInfo} />
              )}
            </>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">Serial port</span>
                <Button
                  variant="ghost"
                  onClick={fetchPorts}
                  disabled={isLoading || isConnecting}
                >
                  <RefreshCcw
                    className={`h-4 w-4 mr-2 ${isLoading ? "animate-spin" : ""}`}
                  />
                  Refresh
                </Button>
              </div>

              <Select
                value={selectedPort}
                onValueChange={setSelectedPort}
                disabled={ports.length === 0 || isConnecting}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="No port found" />
                </SelectTrigger>
                <SelectContent>
                  {ports.map((port) => (
                    <SelectItem key={port.path} value={port.path}>
                      {portLabel(port)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {ports.length === 0 && (
                <Alert>
                  <AlertCircle />
                  <AlertTitle>No serial port detected</AlertTitle>
                  <AlertDescription>
                    Check that the interface is plugged in and that its USB
                    driver is installed.
                  </AlertDescription>
                </Alert>
              )}

              {canOfferInstall && (
                <Alert>
                  <AlertCircle />
                  <AlertTitle>Is this a StageCraft interface?</AlertTitle>
                  <AlertDescription>
                    <p>
                      If its firmware is missing or damaged, for example after
                      an interrupted update, you can install it again.
                    </p>
                    <Button
                      variant="outline"
                      className="mt-2"
                      onClick={() =>
                        setFirmwareRequest({ port: selectedPort, offer: null })
                      }
                    >
                      Install firmware…
                    </Button>
                  </AlertDescription>
                </Alert>
              )}

              {canOfferOpenDmx && (
                <Alert>
                  <AlertCircle />
                  <AlertTitle>Is this an Enttec Open DMX?</AlertTitle>
                  <AlertDescription>
                    This port uses an FTDI chip and did not answer. An Open DMX
                    never answers, so StageCraft cannot verify it: only confirm
                    if this really is one.
                  </AlertDescription>
                </Alert>
              )}
            </>
          )}
        </div>

        <DialogFooter>
          {isConnected ? (
            <Button variant="destructive" onClick={disconnect}>
              Disconnect
            </Button>
          ) : (
            <>
              {canOfferOpenDmx && (
                <Button
                  variant="secondary"
                  onClick={() => handleConnect("open-dmx")}
                  disabled={isConnecting}
                >
                  Connect as Open DMX
                </Button>
              )}
              <Button
                onClick={() => handleConnect("auto")}
                disabled={!selectedPort || isConnecting}
              >
                {isConnecting && <Loader2 className="animate-spin" />}
                {isConnecting ? "Identifying…" : "Connect"}
              </Button>
            </>
          )}
        </DialogFooter>

        {firmwareRequest && (
          <FirmwareUpdateDialog
            request={firmwareRequest}
            onClose={() => setFirmwareRequest(null)}
            onConnectAnyway={() => {
              setFirmwareRequest(null)
              handleConnect("auto", true)
            }}
            onUpdated={() => {
              setFirmwareRequest(null)
              setOpen(false)
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
