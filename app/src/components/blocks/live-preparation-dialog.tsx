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
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  PrepStepStatus,
  useLivePrepStore,
} from "@/lib/stores/live-prep-store"
import { cn } from "@/lib/utils"
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Loader2,
  XCircle,
} from "lucide-react"
import { ReactNode } from "react"

const STATUS_ICONS: Record<PrepStepStatus, ReactNode> = {
  pending: <Circle className="size-4 text-muted-foreground" />,
  running: <Loader2 className="size-4 animate-spin text-primary" />,
  done: <CheckCircle2 className="size-4 text-accent" />,
  warning: <AlertTriangle className="size-4 text-node-light" />,
  failed: <XCircle className="size-4 text-destructive" />,
}

/** Shows the preparation of the show, between "Go Live" and the live itself. */
export function LivePreparationDialog() {
  const { phase, steps, warnings, error, confirm, cancel } = useLivePrepStore()

  const title =
    phase === "review"
      ? "Ready, with warnings"
      : phase === "failed"
        ? "Preparation failed"
        : "Preparing the show"

  return (
    <Dialog open={phase !== "idle"} onOpenChange={(open) => !open && cancel()}>
      <DialogContent className="sm:max-w-lg" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {phase === "review"
              ? "Check these points before going live."
              : "Media are made available locally so that every cue starts at once."}
          </DialogDescription>
        </DialogHeader>

        <ol className="grid gap-3">
          {steps.map((step) => (
            <li key={step.id} className="grid grid-cols-[auto_1fr] gap-x-3">
              <span className="mt-0.5">{STATUS_ICONS[step.status]}</span>
              <div className="min-w-0">
                <p
                  className={cn(
                    "text-sm",
                    step.status === "pending" && "text-muted-foreground",
                  )}
                >
                  {step.label}
                </p>
                {step.detail && (
                  <p className="truncate text-xs text-muted-foreground">
                    {step.detail}
                  </p>
                )}
                {step.status === "running" && step.progress !== undefined && (
                  <Progress value={step.progress} className="mt-1.5" />
                )}
              </div>
            </li>
          ))}
        </ol>

        {warnings.length > 0 && phase !== "running" && (
          <ScrollArea className="max-h-40 rounded-md bg-muted">
            <ul className="grid gap-1.5 p-3 text-xs">
              {warnings.map((warning, index) => (
                <li key={index} className="flex gap-2">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-node-light" />
                  <span className="select-text">{warning}</span>
                </li>
              ))}
            </ul>
          </ScrollArea>
        )}

        {error && (
          <p className="rounded-md bg-muted p-3 text-xs text-destructive select-text">
            {error}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={cancel}>
            {phase === "failed" ? "Close" : "Cancel"}
          </Button>
          {phase === "review" && (
            <Button onClick={confirm}>Go live anyway</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
