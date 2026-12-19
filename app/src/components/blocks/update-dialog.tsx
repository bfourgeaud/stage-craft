import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import {
  channelOf,
  UpdateChannel,
  useUpdateStore,
} from "@/lib/stores/update-store"
import { openUrl } from "@tauri-apps/plugin-opener"
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
} from "lucide-react"

const CHANNELS: { value: UpdateChannel; label: string; help: string }[] = [
  {
    value: "stable",
    label: "Stable",
    help: "Versions ready for a show.",
  },
  {
    value: "prerelease",
    label: "Pre-release",
    help: "The next version, nearly ready. Test it before a show.",
  },
  {
    value: "preview",
    label: "Developer",
    help: "Work in progress, as soon as it is made. Not for a show.",
  },
]

const labelOf = (channel: UpdateChannel) =>
  CHANNELS.find(({ value }) => value === channel)?.label.toLowerCase()

/** Opens the updates, and says when there is one. */
export function UpdateButton() {
  const { available, currentVersion, setOpen } = useUpdateStore()
  const isLive = usePlaybackStore((s) => s.isLive)

  return (
    <Button
      variant="ghost"
      className="w-full justify-start text-muted-foreground"
      disabled={isLive}
      onClick={() => setOpen(true)}
    >
      <Download className="mr-2 h-4 w-4" />
      {available ? (
        <span className="truncate text-primary">
          Update to {available.version}
        </span>
      ) : (
        <span className="truncate">Updates ({currentVersion ?? "…"})</span>
      )}
    </Button>
  )
}

export function UpdateDialog() {
  const {
    isOpen,
    setOpen,
    currentVersion,
    channel,
    setChannel,
    phase,
    available,
    progress,
    error,
    check,
    install,
    cancelDownload,
  } = useUpdateStore()

  const isWorking = phase === "downloading" || phase === "installing"
  const isChecking = phase === "checking"
  // An older version never replaces a newer one, which comes from a channel
  // ahead of the one chosen.
  const installed =
    currentVersion === null ? channel : channelOf(currentVersion)
  const isAhead =
    phase === "up-to-date" &&
    installed !== channel &&
    installed !== "stable" &&
    channel !== "preview"

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-md" showCloseButton={!isWorking}>
        <DialogHeader>
          <DialogTitle>
            {available
              ? `StageCraft ${available.version} is available`
              : "Updates"}
          </DialogTitle>
          <DialogDescription>
            Installed version: {currentVersion ?? "unknown"}
          </DialogDescription>
        </DialogHeader>

        <RadioGroup
          value={channel}
          onValueChange={(value) => void setChannel(value as UpdateChannel)}
          disabled={isWorking || isChecking}
        >
          {CHANNELS.map(({ value, label, help }) => (
            <div key={value} className="flex items-start gap-3">
              <RadioGroupItem
                value={value}
                id={`channel-${value}`}
                className="mt-0.5"
              />
              <div className="grid gap-1">
                <Label htmlFor={`channel-${value}`}>{label}</Label>
                <p className="text-xs text-muted-foreground">{help}</p>
              </div>
            </div>
          ))}
        </RadioGroup>

        {isChecking && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Looking for an update…
          </p>
        )}
        {phase === "up-to-date" && (
          <p className="flex items-start gap-2 text-sm">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-accent" />
            {isAhead
              ? `Your version is newer than the last ${labelOf(channel)} version. The next one will be offered here.`
              : "StageCraft is up to date."}
          </p>
        )}
        {phase === "downloading" && (
          <div className="grid gap-2">
            <p className="text-sm text-muted-foreground">
              Downloading… {Math.floor(progress)} %
            </p>
            <Progress value={progress} />
          </div>
        )}
        {phase === "installing" && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Installing. StageCraft closes, then starts again.
          </p>
        )}
        {(phase === "available" || phase === "ready") && (
          <p className="text-sm text-muted-foreground">
            StageCraft closes during the update, then starts again. The lights
            are not controlled in the meantime.
          </p>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertDescription className="select-text">{error}</AlertDescription>
          </Alert>
        )}

        <DialogFooter>
          {available && !isWorking && (
            <Button
              variant="ghost"
              className="sm:mr-auto"
              onClick={() => void openUrl(available.url)}
            >
              <ExternalLink />
              What's new
            </Button>
          )}
          {phase === "downloading" && (
            <Button variant="outline" onClick={() => void cancelDownload()}>
              Cancel
            </Button>
          )}
          {available && !isWorking && (
            <>
              <Button variant="outline" onClick={() => setOpen(false)}>
                Later
              </Button>
              <Button onClick={() => void install()}>
                {phase === "ready" ? "Restart and update" : "Update now"}
              </Button>
            </>
          )}
          {!available && (
            <Button
              variant="outline"
              disabled={isChecking}
              onClick={() => void check()}
            >
              Check now
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
