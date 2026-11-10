import { useMediaStatusStore } from "@/lib/stores/media-status-store"
import { useProjectStore } from "@/lib/stores/project-store"
import { useMemo } from "react"

/** The project's media whose file could not be reached at the last check. */
export function useMissingMedia() {
  const assets = useProjectStore((s) => s.project?.mediaAssets)
  const problems = useMediaStatusStore((s) => s.problems)

  return useMemo(
    () =>
      (assets ?? []).flatMap((asset) => {
        const problem = problems[asset.id]
        return problem ? [{ asset, problem }] : []
      }),
    [assets, problems],
  )
}
