import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { DialogSeverity, useDialogStore } from "@/lib/stores/dialog-store"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { AlertCircle, AlertTriangle, HelpCircle, Info } from "lucide-react"
import { ReactNode } from "react"

const SEVERITY_ICONS: Record<DialogSeverity, ReactNode> = {
  info: <Info className="text-primary" />,
  question: <HelpCircle className="text-primary" />,
  warning: <AlertTriangle className="text-node-light" />,
  error: <AlertCircle className="text-destructive" />,
}

/** Renders the dialogs opened with showDialog, confirmDialog and alertDialog. */
export function AppDialogHost() {
  const request = useDialogStore((s) => s.queue[0])
  const settle = useDialogStore((s) => s.settle)

  if (!request) return null

  return (
    <AlertDialog
      key={request.id}
      open
      onOpenChange={(open) => !open && settle(request.id, null)}
    >
      <AlertDialogContent
        className="data-[size=default]:sm:max-w-lg"
        onEscapeKeyDown={(event) => {
          // During a show, Esc is the emergency stop: it must not also dismiss
          // a message the operator has not read yet.
          if (usePlaybackStore.getState().isLive) event.preventDefault()
        }}
      >
        <AlertDialogHeader className="sm:grid-cols-[auto_1fr]">
          <AlertDialogMedia>
            {SEVERITY_ICONS[request.severity ?? "info"]}
          </AlertDialogMedia>
          <AlertDialogTitle>{request.title}</AlertDialogTitle>
          <AlertDialogDescription>{request.description}</AlertDialogDescription>
        </AlertDialogHeader>
        {request.details && (
          <pre className="custom-scrollbar max-h-48 overflow-auto rounded-md bg-muted p-2 font-sans text-xs wrap-break-word whitespace-pre-wrap select-text">
            {request.details}
          </pre>
        )}
        <AlertDialogFooter>
          {request.cancelLabel && (
            <AlertDialogCancel>{request.cancelLabel}</AlertDialogCancel>
          )}
          {request.actions.map((action) => (
            <AlertDialogAction
              key={action.id}
              variant={action.variant}
              onClick={() => settle(request.id, action.id)}
            >
              {action.label}
            </AlertDialogAction>
          ))}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
