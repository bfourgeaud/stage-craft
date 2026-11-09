import type { Button } from "@/components/ui/button"
import type { ComponentProps } from "react"
import { create } from "zustand"

export type DialogSeverity = "info" | "warning" | "error" | "question"

export interface DialogAction {
  id: string
  label: string
  variant?: ComponentProps<typeof Button>["variant"]
}

export interface DialogOptions {
  title: string
  description: string
  /** Technical content shown in a scrollable block, e.g. validation errors. */
  details?: string
  severity?: DialogSeverity
  actions: DialogAction[]
  /** Adds a cancel button. Closing the dialog also counts as a cancel. */
  cancelLabel?: string
}

interface DialogRequest extends DialogOptions {
  id: string
  resolve: (actionId: string | null) => void
}

interface DialogState {
  /** The first request is displayed; the others wait for their turn. */
  queue: DialogRequest[]
  settle: (requestId: string, actionId: string | null) => void
}

let nextId = 0

export const useDialogStore = create<DialogState>()((set, get) => ({
  queue: [],

  // Radix fires both the button click and onOpenChange(false), so a request is
  // always settled by its own id: the second call must not touch the next one.
  settle: (requestId, actionId) => {
    const request = get().queue.find((r) => r.id === requestId)
    if (!request) return
    set((state) => ({
      queue: state.queue.filter((r) => r.id !== requestId),
    }))
    request.resolve(actionId)
  },
}))

/** Opens a dialog and resolves with the chosen action id, or null if cancelled. */
export const showDialog = (options: DialogOptions) =>
  new Promise<string | null>((resolve) => {
    const request = { ...options, id: String(nextId++), resolve }
    useDialogStore.setState((state) => ({ queue: [...state.queue, request] }))
  })

/** Asks for a confirmation. Resolves with true only on an explicit confirm. */
export const confirmDialog = async ({
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  destructive = false,
  severity = "question",
  ...options
}: Omit<DialogOptions, "actions" | "cancelLabel"> & {
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
}) =>
  (await showDialog({
    ...options,
    severity,
    cancelLabel,
    actions: [
      {
        id: "confirm",
        label: confirmLabel,
        variant: destructive ? "destructive" : "default",
      },
    ],
  })) === "confirm"

/** Shows important information and resolves once the user acknowledged it. */
export const alertDialog = async ({
  acknowledgeLabel = "OK",
  severity = "error",
  ...options
}: Omit<DialogOptions, "actions" | "cancelLabel"> & {
  acknowledgeLabel?: string
}) => {
  await showDialog({
    ...options,
    severity,
    actions: [{ id: "acknowledge", label: acknowledgeLabel }],
  })
}
