import { clearRecovery } from "@/lib/recovery"
import { showDialog } from "@/lib/stores/dialog-store"
import { useProjectStore } from "@/lib/stores/project-store"

/**
 * Before StageCraft closes: offers to save the unsaved changes. Resolves with
 * false if the app must stay open (cancelled, or the project is not saved).
 */
export async function settleUnsavedChanges(title: string): Promise<boolean> {
  const { isDirty, project } = useProjectStore.getState()
  if (!isDirty || project === null) return true

  const choice = await showDialog({
    title,
    description: `"${project.name}" has unsaved changes.`,
    severity: "warning",
    cancelLabel: "Cancel",
    actions: [
      { id: "discard", label: "Don't save", variant: "outline" },
      { id: "save", label: "Save" },
    ],
  })
  if (choice === null) return false
  if (choice === "save") {
    await useProjectStore.getState().save()
    // Save failed, or the "Save as" dialog was cancelled.
    return !useProjectStore.getState().isDirty
  }
  // Discarded on purpose: nothing to offer at the next launch.
  await clearRecovery()
  return true
}
