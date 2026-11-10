import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item"
import { ScrollArea } from "@/components/ui/scroll-area"
import { useMissingMedia } from "@/hooks/use-missing-media"
import { MEDIA_EXTENSIONS } from "@/lib/constants"
import { relinkCandidates } from "@/lib/media-relink"
import {
  checkMediaFiles,
  useMediaStatusStore,
} from "@/lib/stores/media-status-store"
import {
  notify,
  useNotificationStore,
} from "@/lib/stores/notification-store"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { MediaAsset } from "@/lib/types"
import { open as openDialog } from "@tauri-apps/plugin-dialog"
import { useEffect, useState } from "react"

const MISSING_MEDIA_KEY = "media-missing"

/** Lists the media files that cannot be found and lets the user locate them. */
export function RelinkMediaDialog() {
  const missing = useMissingMedia()
  const relinkAssets = useProjectStore((s) => s.relinkAssets)
  const project = useProjectStore((s) => s.project)
  const { isRelinkOpen, isChecking, setRelinkOpen, markFound, check } =
    useMediaStatusStore()
  // Never covers the live screen, whatever the timing of a background check.
  const isLive = usePlaybackStore((s) => s.isLive)
  const [isRelinking, setIsRelinking] = useState(false)

  const count = missing.length

  // Stays listed in the status bar for as long as a file is missing.
  useEffect(() => {
    const { report, resolve } = useNotificationStore.getState()
    if (count === 0) {
      resolve(MISSING_MEDIA_KEY)
      return
    }
    report({
      severity: "warning",
      source: "project",
      key: MISSING_MEDIA_KEY,
      title: `${count} media ${count > 1 ? "files" : "file"} not found`,
      detail: "Open the Media view to relink.",
    })
  }, [count])

  const locate = async (asset: MediaAsset) => {
    const picked = await openDialog({
      title: `Locate "${asset.name}"`,
      multiple: false,
      directory: false,
      filters: [{ name: asset.type, extensions: MEDIA_EXTENSIONS[asset.type] }],
    })
    if (typeof picked !== "string") return

    setIsRelinking(true)
    try {
      // The other missing files have probably moved the same way.
      const guesses = missing
        .filter((other) => other.asset.id !== asset.id)
        .map((other) => ({
          id: other.asset.id,
          paths: relinkCandidates(asset.url, picked, other.asset.url),
        }))
      const paths = guesses.flatMap((guess) => guess.paths)
      // The located file must be relinked even if this search fails.
      const statuses = await checkMediaFiles(paths).catch(() => [])
      const found = new Set(paths.filter((_, i) => statuses[i] === "found"))

      const urls: Record<string, string> = { [asset.id]: picked }
      for (const guess of guesses) {
        const match = guess.paths.find((path) => found.has(path))
        if (match) urls[guess.id] = match
      }

      relinkAssets(urls)
      markFound(Object.keys(urls))

      const relinked = Object.keys(urls).length
      if (relinked > 1) {
        notify({
          severity: "success",
          source: "project",
          title: `${relinked} media files relinked`,
          detail: "The other files were found from the same new location.",
        })
      }
    } finally {
      setIsRelinking(false)
    }
  }

  return (
    <Dialog
      open={isRelinkOpen && !isLive && count > 0}
      onOpenChange={setRelinkOpen}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {count} media {count > 1 ? "files" : "file"} not found
          </DialogTitle>
          <DialogDescription>
            Locate a file and the others that moved with it are relinked
            automatically. Until then, these media will not play.
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="max-h-80">
          <ItemGroup className="gap-2 pr-3">
            {missing.map(({ asset, problem }) => (
              <Item key={asset.id} variant="outline" size="sm">
                <ItemContent className="min-w-0">
                  <ItemTitle className="w-full">
                    <span className="truncate">{asset.name}</span>
                    {problem === "unreachable" && (
                      <Badge variant="outline">Not responding</Badge>
                    )}
                  </ItemTitle>
                  <ItemDescription className="truncate" title={asset.url}>
                    {asset.url}
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isRelinking}
                    onClick={() => locate(asset)}
                  >
                    Locate…
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        </ScrollArea>

        <DialogFooter>
          <Button
            variant="outline"
            disabled={isChecking || isRelinking || !project}
            onClick={() => project && check(project.mediaAssets)}
          >
            {isChecking ? "Checking…" : "Check again"}
          </Button>
          <Button onClick={() => setRelinkOpen(false)}>Later</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
