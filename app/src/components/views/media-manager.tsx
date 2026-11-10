import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Slider } from "@/components/ui/slider"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useMissingMedia } from "@/hooks/use-missing-media"
import { MEDIA_EXTENSIONS } from "@/lib/constants"
import { useMediaStatusStore } from "@/lib/stores/media-status-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { MediaAsset, MediaAssetType } from "@/lib/types"
import { convertFileSrc } from "@tauri-apps/api/core"
import { basename, extname } from "@tauri-apps/api/path"
import { open as openDialog } from "@tauri-apps/plugin-dialog"
import {
  AlertTriangle,
  FolderOpen,
  Image,
  Image as ImageIcon,
  Music,
  Pause,
  Play,
  Plus,
  Trash2,
  Video,
  Volume2,
} from "lucide-react"
import { useRef, useState } from "react"

export function MediaManager() {
  const { project, addAsset, removeAsset } = useProjectStore()
  const missingCount = useMissingMedia().length
  const setRelinkOpen = useMediaStatusStore((s) => s.setRelinkOpen)

  // Local state for the "Add Media" dialog
  const [previewingId, setPreviewingId] = useState<string | null>(null)
  const [previewVolume, setPreviewVolume] = useState(1)

  // Refs for file input and media elements
  const audioRef = useRef<HTMLAudioElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)

  const allExtensions = Object.values(MEDIA_EXTENSIONS).flat()

  const assertFileType = (ext: string): MediaAssetType => {
    ext = ext.toLowerCase()

    for (const [type, extensions] of Object.entries(MEDIA_EXTENSIONS)) {
      if (extensions.includes(ext)) return type as MediaAssetType
    }

    throw new Error(`Unsupported file type: ${ext}`)
  }

  const onAddMedia = async () => {
    const selected = await openDialog({
      multiple: true,
      directory: false,
      filters: [
        { name: "Tous les médias", extensions: allExtensions },
        { name: "Images", extensions: MEDIA_EXTENSIONS.image },
        { name: "Audio", extensions: MEDIA_EXTENSIONS.audio },
        { name: "Vidéos", extensions: MEDIA_EXTENSIONS.video },
      ],
    })

    if (!selected) return

    await Promise.all(
      selected.map(async (path) => {
        try {
          const ext = await extname(path)
          const name = await basename(path, `.${ext}`)
          const type = assertFileType(ext)

          addAsset({
            name,
            type,
            source: "local",
            url: path.trim(),
          })
        } catch (error) {
          console.error(`Erreur sur le fichier ${path}:`, error)
        }
      }),
    )
  }

  const handlePreview = (asset: MediaAsset) => {
    const displayUrl = convertFileSrc(asset.url)

    if (previewingId === asset.id) {
      // Stop preview
      if (asset.type === "audio" && audioRef.current) {
        audioRef.current.pause()
        audioRef.current.currentTime = 0
      } else if (asset.type === "video" && videoRef.current) {
        videoRef.current.pause()
        videoRef.current.currentTime = 0
      }
      setPreviewingId(null)
    } else {
      // Start preview
      setPreviewingId(asset.id)
      if (asset.type === "audio" && audioRef.current) {
        audioRef.current.src = displayUrl
        audioRef.current.volume = previewVolume
        audioRef.current.play()
      } else if (asset.type === "video" && videoRef.current) {
        videoRef.current.src = displayUrl
        videoRef.current.volume = previewVolume
        videoRef.current.play()
      }
    }
  }

  const getTypeIcon = (type: MediaAsset["type"]) => {
    switch (type) {
      case "audio":
        return <Music className="h-4 w-4 text-node-audio" />
      case "video":
        return <Video className="h-4 w-4 text-node-video" />
      default:
        return <ImageIcon className="h-4 w-4 text-muted-foreground" />
    }
  }

  const audioAssets =
    project?.mediaAssets.filter((a) => a.type === "audio") || []
  const videoAssets =
    project?.mediaAssets.filter((a) => a.type === "video") || []
  const imageAssets =
    project?.mediaAssets.filter((a) => a.type === "image") || []

  return (
    <div className="h-full overflow-auto p-6">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-2xl font-bold text-foreground">
              Media Manager
            </h2>
            <p className="text-muted-foreground mt-1">
              Manage audio, video, and image assets for your production
            </p>
          </div>

          <Button onClick={onAddMedia}>
            <Plus className="h-4 w-4 mr-2" />
            Add Media
          </Button>
        </div>

        {missingCount > 0 && (
          <Alert variant="destructive" className="mb-6">
            <AlertTriangle />
            <AlertTitle>
              {missingCount} media {missingCount > 1 ? "files" : "file"} not
              found
            </AlertTitle>
            <AlertDescription>
              They will not play until they are relinked.
            </AlertDescription>
            <AlertAction>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setRelinkOpen(true)}
              >
                Relink…
              </Button>
            </AlertAction>
          </Alert>
        )}

        {project?.mediaAssets.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="py-12 text-center">
              <FolderOpen className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
              <h3 className="text-lg font-medium text-foreground">
                No media assets
              </h3>
              <p className="text-muted-foreground mt-1 mb-4">
                Add audio, video, or image files for your production
              </p>
              <Button onClick={onAddMedia}>
                <Plus className="h-4 w-4 mr-2" />
                Add Media
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-6">
            {/* Audio Assets */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Music className="h-5 w-5 text-node-audio" />
                  Audio ({audioAssets.length})
                </CardTitle>
              </CardHeader>
              <CardContent>
                {audioAssets.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-4">
                    No audio assets added
                  </p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Name</TableHead>
                        <TableHead>Source</TableHead>
                        <TableHead>Preview</TableHead>
                        <TableHead className="w-25">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {audioAssets.map((asset) => (
                        <TableRow key={asset.id}>
                          <TableCell className="font-medium">
                            {asset.name}
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-xs">
                              {asset.source === "url" ? "URL" : "Local"}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8"
                                onClick={() => handlePreview(asset)}
                              >
                                {previewingId === asset.id ? (
                                  <Pause className="h-4 w-4" />
                                ) : (
                                  <Play className="h-4 w-4" />
                                )}
                              </Button>
                              {previewingId === asset.id && (
                                <div className="flex items-center gap-2">
                                  <Volume2 className="h-3 w-3 text-muted-foreground" />
                                  <Slider
                                    value={[previewVolume]}
                                    onValueChange={([v]) => {
                                      setPreviewVolume(v)
                                      if (audioRef.current)
                                        audioRef.current.volume = v
                                    }}
                                    max={1}
                                    step={0.01}
                                    className="w-16"
                                  />
                                </div>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-destructive hover:text-destructive"
                              onClick={() => removeAsset(asset.id)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>

            {/* Video Assets */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Video className="h-5 w-5 text-node-video" />
                  Video ({videoAssets.length})
                </CardTitle>
              </CardHeader>
              <CardContent>
                {videoAssets.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-4">
                    No video assets added
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {videoAssets.map((asset) => (
                      <div
                        key={asset.id}
                        className="bg-muted/50 rounded-lg overflow-hidden group"
                      >
                        <div className="aspect-video bg-black relative">
                          {previewingId === asset.id ? (
                            <video
                              ref={videoRef}
                              src={convertFileSrc(asset.url)}
                              autoPlay
                              className="w-full h-full object-contain"
                              onEnded={() => setPreviewingId(null)}
                            />
                          ) : (
                            <div className="absolute inset-0 flex items-center justify-center">
                              <Video className="h-8 w-8 text-muted-foreground" />
                            </div>
                          )}
                          <Button
                            variant="secondary"
                            size="icon"
                            className="absolute bottom-2 right-2 h-8 w-8 opacity-0 group-hover:opacity-100 transition-opacity"
                            onClick={() => handlePreview(asset)}
                          >
                            {previewingId === asset.id ? (
                              <Pause className="h-4 w-4" />
                            ) : (
                              <Play className="h-4 w-4" />
                            )}
                          </Button>
                        </div>
                        <div className="p-3 flex items-center justify-between">
                          <div>
                            <p className="text-sm font-medium truncate">
                              {asset.name}
                            </p>
                            <Badge variant="outline" className="text-xs mt-1">
                              {asset.source === "url" ? "URL" : "Local"}
                            </Badge>
                          </div>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive hover:text-destructive"
                            onClick={() => removeAsset(asset.id)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Image Assets */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Image className="h-5 w-5 text-node-video" />
                  Image ({imageAssets.length})
                </CardTitle>
              </CardHeader>
              <CardContent>
                {imageAssets.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-4">
                    No image assets added
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {imageAssets.map((asset) => (
                      <div
                        key={asset.id}
                        className="bg-muted/50 rounded-lg overflow-hidden group"
                      >
                        <div className="aspect-video bg-black/40 relative flex items-center justify-center overflow-hidden">
                          <img
                            src={convertFileSrc(asset.url)}
                            alt={asset.name}
                            className="w-full h-full object-contain"
                          />
                        </div>
                        <div className="p-3 flex items-center justify-between">
                          <div className="min-w-0 flex-1 mr-2">
                            <p className="text-sm font-medium truncate">
                              {asset.name}
                            </p>
                            <Badge variant="outline" className="text-xs mt-1">
                              {asset.source === "url" ? "URL" : "Local"}
                            </Badge>
                          </div>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive hover:text-destructive shrink-0"
                            onClick={() => removeAsset(asset.id)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {/* Hidden audio element for preview */}
        <audio
          ref={audioRef}
          onEnded={() => setPreviewingId(null)}
          className="hidden"
        />
      </div>
    </div>
  )
}
