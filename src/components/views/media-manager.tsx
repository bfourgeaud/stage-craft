import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useProjectStore } from "@/lib/stores/project-store"
import type { MediaAsset } from "@/lib/types"
import {
  FolderOpen,
  Image as ImageIcon,
  Link,
  Music,
  Pause,
  Play,
  Plus,
  Trash2,
  Upload,
  Video,
  Volume2,
} from "lucide-react"
import { useRef, useState } from "react"

type MediaType = "audio" | "video" | "image"

export function MediaManager() {
  const { project, addMediaAsset, removeMediaAsset } = useProjectStore()
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false)
  const [newMediaName, setNewMediaName] = useState("")
  const [newMediaType, setNewMediaType] = useState<MediaType>("audio")
  const [newMediaSource, setNewMediaSource] = useState<"local" | "url">("url")
  const [newMediaUrl, setNewMediaUrl] = useState("")
  const [previewingId, setPreviewingId] = useState<string | null>(null)
  const [previewVolume, setPreviewVolume] = useState(1)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)

  const handleAddMedia = () => {
    if (!newMediaName.trim() || !newMediaUrl.trim()) return

    addMediaAsset({
      name: newMediaName.trim(),
      type: newMediaType === "image" ? "video" : newMediaType, // Images stored as video type for now
      source: newMediaSource,
      url: newMediaUrl.trim(),
    })

    resetForm()
    setIsAddDialogOpen(false)
  }

  const resetForm = () => {
    setNewMediaName("")
    setNewMediaUrl("")
    setNewMediaType("audio")
    setNewMediaSource("url")
  }

  const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return

    const url = URL.createObjectURL(file)
    setNewMediaUrl(url)
    setNewMediaName(file.name.replace(/\.[^/.]+$/, ""))
    setNewMediaSource("local")

    // Auto-detect type from file
    if (file.type.startsWith("audio/")) {
      setNewMediaType("audio")
    } else if (file.type.startsWith("video/")) {
      setNewMediaType("video")
    } else if (file.type.startsWith("image/")) {
      setNewMediaType("image")
    }
  }

  const handlePreview = (asset: MediaAsset) => {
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
        audioRef.current.src = asset.url
        audioRef.current.volume = previewVolume
        audioRef.current.play()
      } else if (asset.type === "video" && videoRef.current) {
        videoRef.current.src = asset.url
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

          <Dialog
            open={isAddDialogOpen}
            onOpenChange={(open) => {
              setIsAddDialogOpen(open)
              if (!open) resetForm()
            }}
          >
            <DialogTrigger asChild>
              <Button>
                <Plus className="h-4 w-4 mr-2" />
                Add Media
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>Add Media Asset</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 py-4">
                <div className="space-y-2">
                  <Label>Name</Label>
                  <Input
                    value={newMediaName}
                    onChange={(e) => setNewMediaName(e.target.value)}
                    placeholder="Background Music"
                  />
                </div>

                <div className="space-y-2">
                  <Label>Type</Label>
                  <Select
                    value={newMediaType}
                    onValueChange={(v) => setNewMediaType(v as MediaType)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="audio">
                        <div className="flex items-center gap-2">
                          <Music className="h-4 w-4" />
                          Audio
                        </div>
                      </SelectItem>
                      <SelectItem value="video">
                        <div className="flex items-center gap-2">
                          <Video className="h-4 w-4" />
                          Video
                        </div>
                      </SelectItem>
                      <SelectItem value="image">
                        <div className="flex items-center gap-2">
                          <ImageIcon className="h-4 w-4" />
                          Image
                        </div>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label>Source</Label>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant={newMediaSource === "url" ? "default" : "outline"}
                      size="sm"
                      className="flex-1"
                      onClick={() => setNewMediaSource("url")}
                    >
                      <Link className="h-4 w-4 mr-2" />
                      URL
                    </Button>
                    <Button
                      type="button"
                      variant={
                        newMediaSource === "local" ? "default" : "outline"
                      }
                      size="sm"
                      className="flex-1"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload className="h-4 w-4 mr-2" />
                      Local File
                    </Button>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/*,video/*,image/*"
                    className="hidden"
                    onChange={handleFileSelect}
                  />
                </div>

                <div className="space-y-2">
                  <Label>URL / Path</Label>
                  <Input
                    value={newMediaUrl}
                    onChange={(e) => setNewMediaUrl(e.target.value)}
                    placeholder="https://example.com/audio.mp3"
                  />
                </div>

                {/* Preview */}
                {newMediaUrl && newMediaType === "image" && (
                  <div className="border rounded-lg p-2">
                    <img
                      src={newMediaUrl}
                      alt="Preview"
                      className="max-h-32 mx-auto rounded"
                    />
                  </div>
                )}
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => setIsAddDialogOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  onClick={handleAddMedia}
                  disabled={!newMediaName.trim() || !newMediaUrl.trim()}
                >
                  Add Media
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>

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
              <Button onClick={() => setIsAddDialogOpen(true)}>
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
                        <TableHead className="w-[100px]">Actions</TableHead>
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
                              onClick={() => removeMediaAsset(asset.id)}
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
                              src={asset.url}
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
                            onClick={() => removeMediaAsset(asset.id)}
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
