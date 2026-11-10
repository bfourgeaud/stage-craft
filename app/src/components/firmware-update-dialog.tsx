import { listen } from "@tauri-apps/api/event"
import { AlertCircle, Loader2 } from "lucide-react"
import { useEffect, useState } from "react"
import { z } from "zod"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Progress } from "@/components/ui/progress"
import { Events } from "@/lib/constants"
import { DMXFirmwareOffer, useDMXStore } from "@/lib/stores/dmx-store"
import { usePlaybackStore } from "@/lib/stores/playback-store"

const progressSchema = z.object({
  phase: z.enum(["connecting", "writing", "verifying", "restarting"]),
  percent: z.number(),
})

type FlashProgress = z.infer<typeof progressSchema>

const PHASE_LABELS: Record<FlashProgress["phase"], string> = {
  connecting: "Contacting the interface…",
  writing: "Writing the firmware…",
  verifying: "Verifying…",
  restarting: "Restarting the interface…",
}

export interface FirmwareUpdateRequest {
  port: string
  /** Null when installing by hand on a board that does not answer. */
  offer: DMXFirmwareOffer | null
}

function dialogTitle(offer: DMXFirmwareOffer | null) {
  if (!offer) return "Install the StageCraft firmware"
  return offer.canConnectAnyway
    ? "Firmware update available"
    : "Firmware update required"
}

function dialogDescription({ port, offer }: FirmwareUpdateRequest) {
  if (!offer) return `Install the firmware on the board connected to ${port}.`
  return offer.canConnectAnyway
    ? `A newer firmware is available for the interface on ${port}.`
    : `The interface on ${port} needs a newer firmware to work with this version of StageCraft.`
}

/**
 * Rendered inside the connection dialog's content, so that interacting with it
 * does not count as a click outside of that dialog.
 */
export function FirmwareUpdateDialog({
  request,
  onClose,
  onConnectAnyway,
  onUpdated,
}: {
  request: FirmwareUpdateRequest
  onClose: () => void
  onConnectAnyway: () => void
  onUpdated: () => void
}) {
  const updateFirmware = useDMXStore((state) => state.updateFirmware)
  const isLive = usePlaybackStore((state) => state.isLive)
  const [isRunning, setIsRunning] = useState(false)
  const [progress, setProgress] = useState<FlashProgress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { port, offer } = request

  useEffect(() => {
    let disposed = false
    let stop: (() => void) | undefined

    listen<unknown>(Events.DMX_FIRMWARE_PROGRESS, ({ payload }) => {
      const parsed = progressSchema.safeParse(payload)
      if (parsed.success) setProgress(parsed.data)
    })
      .then((unlisten) => {
        if (disposed) unlisten()
        else stop = unlisten
      })
      .catch((e) => console.error("Could not follow the firmware update:", e))

    return () => {
      disposed = true
      stop?.()
    }
  }, [])

  const handleUpdate = async () => {
    setIsRunning(true)
    setError(null)
    setProgress(null)
    const failure = await updateFirmware(port)
    setIsRunning(false)
    if (failure) {
      setError(failure)
    } else {
      onUpdated()
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        // Closing must never look like it cancels a flash in progress.
        if (!open && !isRunning) onClose()
      }}
    >
      <DialogContent showCloseButton={!isRunning}>
        <DialogHeader>
          <DialogTitle>{dialogTitle(offer)}</DialogTitle>
          <DialogDescription>{dialogDescription(request)}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          {offer && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-xs">
              <dt className="text-muted-foreground">Installed</dt>
              <dd className="text-right tabular-nums">
                {offer.installed ?? "Older version, no version number"}
              </dd>
              <dt className="text-muted-foreground">New version</dt>
              <dd className="text-right tabular-nums">{offer.available}</dd>
            </dl>
          )}

          {!offer && !isRunning && (
            <Alert>
              <AlertCircle />
              <AlertTitle>Only for a StageCraft interface</AlertTitle>
              <AlertDescription>
                This replaces the program on the Arduino Nano connected to this
                port. Do not use it on any other Arduino project.
              </AlertDescription>
            </Alert>
          )}

          {isRunning ? (
            <div className="grid gap-2">
              <p className="text-xs text-muted-foreground">
                {progress
                  ? PHASE_LABELS[progress.phase]
                  : PHASE_LABELS.connecting}{" "}
                Do not unplug the interface.
              </p>
              <Progress value={progress?.percent ?? 0} />
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              It takes a few seconds. DMX output stops during the update, so
              lights on this interface may go dark.
            </p>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertTitle>The firmware was not updated</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {isLive && (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertTitle>Live mode is running</AlertTitle>
              <AlertDescription>
                Leave live mode before updating the firmware.
              </AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={isRunning}>
            Not now
          </Button>
          {offer?.canConnectAnyway && (
            <Button
              variant="secondary"
              onClick={onConnectAnyway}
              disabled={isRunning}
            >
              Connect without updating
            </Button>
          )}
          <Button onClick={handleUpdate} disabled={isRunning || isLive}>
            {isRunning && <Loader2 className="animate-spin" />}
            {isRunning
              ? "Updating…"
              : error
                ? "Try again"
                : offer
                  ? "Update and connect"
                  : "Install and connect"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
