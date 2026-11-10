import { usePlaybackStore } from "@/lib/stores/playback-store"
import { MonitorDescriptor } from "@/lib/types"
import { cn } from "@/lib/utils"
import { useEffect, useState } from "react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui/alert-dialog"

export const ScreenSelectorDialog = () => {
  const request = usePlaybackStore((s) => s.monitorRequest)
  const setRequest = (val: null) =>
    usePlaybackStore.setState({ monitorRequest: val })

  const [selectedScreen, setSelectedScreen] = useState<MonitorDescriptor>()

  useEffect(() => {
    if (request?.available) {
      const defaultScreen =
        request.available.find((m) => !m.is_primary) || request.available[0]
      setSelectedScreen(defaultScreen)
    }
  }, [request])

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      request?.resolve(undefined)
      setRequest(null)
      setSelectedScreen(undefined)
    }
  }

  return (
    <AlertDialog open={!!request} onOpenChange={handleOpenChange}>
      <AlertDialogContent className="w-fit max-w-xl" data-size="none">
        <AlertDialogHeader>
          <AlertDialogTitle>Écran de projection</AlertDialogTitle>
          <AlertDialogDescription>
            Choisissez l'écran de projection
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex gap-2">
          {request?.available.map((m, idx) => (
            <button
              key={`${idx}-${m.name}`}
              onClick={() => setSelectedScreen(m)}
              className={cn(
                "flex aspect-video flex-col items-center rounded-md bg-muted p-6 text-sm hover:bg-primary/80 hover:text-primary-foreground",
                {
                  "bg-primary text-primary-foreground":
                    selectedScreen?.name === m.name,
                },
              )}
            >
              <span className="text-xl font-bold">{idx + 1}</span>
              <span className="opacity-50">
                {m.width}x{m.height}
              </span>
              {m.is_primary && <span>Principal</span>}
            </button>
          ))}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>Annuler</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => request?.resolve(selectedScreen)}
            disabled={!selectedScreen}
          >
            Confirmer
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
