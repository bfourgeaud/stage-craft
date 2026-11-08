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
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useAssets } from "@/hooks/use-assets"
import { DEFAULT_TRANSITION } from "@/lib/constants"
import type { ProjectionMode, VideoData } from "@/lib/types"
import { Node, type NodeProps } from "@xyflow/react"
import { Image as ImageIcon, Palette, Video } from "lucide-react"
import { useState } from "react"
import { TransitionField } from "../blocks/transition-field"
import { BaseNode } from "./base-node"
import { useNodeSettings } from "./use-node-settings"

const COLOR_PRESETS = [
  { label: "Black", value: "#000000" },
  { label: "White", value: "#ffffff" },
  { label: "Dark Gray", value: "#1f2937" },
  { label: "Red", value: "#dc2626" },
  { label: "Blue", value: "#2563eb" },
  { label: "Green", value: "#16a34a" },
  { label: "Amber", value: "#d97706" },
  { label: "Purple", value: "#9333ea" },
]

export function VideoNode({
  data,
  id,
  selected,
}: NodeProps<Node & { data: VideoData }>) {
  const videoAssets = useAssets("video")
  const imageAssets = useAssets("image")

  const { localData, setLocalData, handleSave } = useNodeSettings(id, data)
  const [hasTransition, setHasTransition] = useState(!!data.transition)

  const toggleTransition = (val: boolean) => {
    setHasTransition(val)
    setLocalData({
      ...localData,
      transition: val ? DEFAULT_TRANSITION : undefined,
    })
  }

  const currentMode: ProjectionMode = localData.mode || "video"
  const savedMode: ProjectionMode = data.mode || "video"

  const getNodeIcon = () => {
    switch (savedMode) {
      case "image":
        return ImageIcon
      case "color":
        return Palette
      case "video":
      default:
        return Video
    }
  }

  const getSubLabel = () => {
    if (savedMode === "color") {
      return data.action === "stop" ? "Blackout" : `Color: ${data.color || "Black"}`
    }
    if (savedMode === "image") {
      const asset = imageAssets.find((a) => a.id === data.assetId)
      return data.action === "stop" ? "Stop" : asset?.name || "Image"
    }
    const asset = videoAssets.find((a) => a.id === data.assetId)
    return `${data.action} • ${asset?.name || "Video"}`
  }

  const handleModeChange = (mode: ProjectionMode) => {
    setLocalData({
      ...localData,
      mode,
      color: mode === "color" ? localData.color || "#000000" : localData.color,
      action: localData.action || "play",
    })
  }

  return (
    <BaseNode
      data={data}
      selected={selected}
      subLabel={getSubLabel()}
      icon={getNodeIcon()}
      onSave={handleSave}
      onOpen={() => setLocalData(data)}
    >
      <div className="space-y-4">
        {/* Mode Selector */}
        <div className="space-y-2">
          <Label>Projection Type</Label>
          <Tabs
            value={currentMode}
            onValueChange={(val) => handleModeChange(val as ProjectionMode)}
          >
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="video" className="flex items-center gap-1.5">
                <Video className="size-3.5" />
                Video
              </TabsTrigger>
              <TabsTrigger value="image" className="flex items-center gap-1.5">
                <ImageIcon className="size-3.5" />
                Image
              </TabsTrigger>
              <TabsTrigger value="color" className="flex items-center gap-1.5">
                <Palette className="size-3.5" />
                Color
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        {/* Label */}
        <div className="space-y-2">
          <Label>Label</Label>
          <Input
            value={localData.label}
            onChange={(e) =>
              setLocalData({ ...localData, label: e.target.value })
            }
          />
        </div>

        {/* Video Mode Controls */}
        {currentMode === "video" && (
          <>
            <div className="space-y-2">
              <Label>Video Asset</Label>
              <Select
                value={localData.assetId || ""}
                onValueChange={(v) =>
                  setLocalData({ ...localData, assetId: v || undefined })
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select video..." />
                </SelectTrigger>
                <SelectContent>
                  {videoAssets.map((asset) => (
                    <SelectItem key={asset.id} value={asset.id}>
                      {asset.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {videoAssets.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  No video assets available in Media Manager.
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label>Action</Label>
              <Select
                value={localData.action}
                onValueChange={(v) =>
                  setLocalData({
                    ...localData,
                    action: v as VideoData["action"],
                  })
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="play">Play</SelectItem>
                  <SelectItem value="pause">Pause</SelectItem>
                  <SelectItem value="stop">Stop</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Volume ({Math.round(localData.volume * 100)}%)</Label>
              <Slider
                value={[localData.volume]}
                onValueChange={([v]) =>
                  setLocalData({ ...localData, volume: v })
                }
                max={1}
                step={0.01}
              />
            </div>

            <div className="flex items-center gap-2">
              <Switch
                checked={localData.loop}
                onCheckedChange={(v) =>
                  setLocalData({ ...localData, loop: v })
                }
              />
              <Label>Loop</Label>
            </div>
          </>
        )}

        {/* Image Mode Controls */}
        {currentMode === "image" && (
          <>
            <div className="space-y-2">
              <Label>Image Asset</Label>
              <Select
                value={localData.assetId || ""}
                onValueChange={(v) =>
                  setLocalData({ ...localData, assetId: v || undefined })
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select image..." />
                </SelectTrigger>
                <SelectContent>
                  {imageAssets.map((asset) => (
                    <SelectItem key={asset.id} value={asset.id}>
                      {asset.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {imageAssets.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  No image assets available in Media Manager.
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label>Action</Label>
              <Select
                value={localData.action === "stop" ? "stop" : "play"}
                onValueChange={(v) =>
                  setLocalData({
                    ...localData,
                    action: v as VideoData["action"],
                  })
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="play">Show Image</SelectItem>
                  <SelectItem value="stop">Hide / Clear Screen</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </>
        )}

        {/* Color Mode Controls */}
        {currentMode === "color" && (
          <>
            <div className="space-y-2">
              <Label>Action</Label>
              <Select
                value={localData.action === "stop" ? "stop" : "play"}
                onValueChange={(v) =>
                  setLocalData({
                    ...localData,
                    action: v as VideoData["action"],
                  })
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="play">Show Color</SelectItem>
                  <SelectItem value="stop">Blackout / Clear</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {localData.action !== "stop" && (
              <div className="space-y-3">
                <Label>Color</Label>
                <div className="flex items-center gap-3">
                  <input
                    type="color"
                    value={localData.color || "#000000"}
                    onChange={(e) =>
                      setLocalData({ ...localData, color: e.target.value })
                    }
                    className="size-10 rounded border border-border cursor-pointer bg-transparent"
                  />
                  <Input
                    value={localData.color || "#000000"}
                    onChange={(e) =>
                      setLocalData({ ...localData, color: e.target.value })
                    }
                    placeholder="#000000"
                    className="font-mono uppercase"
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs text-muted-foreground">Presets</span>
                  <div className="flex flex-wrap gap-2">
                    {COLOR_PRESETS.map((preset) => (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() =>
                          setLocalData({ ...localData, color: preset.value })
                        }
                        className="group flex items-center gap-1.5 px-2 py-1 rounded-md border text-xs hover:bg-muted transition-colors"
                        style={{
                          borderColor:
                            localData.color?.toLowerCase() ===
                            preset.value.toLowerCase()
                              ? "var(--primary)"
                              : undefined,
                        }}
                      >
                        <span
                          className="size-3 rounded-full border border-black/20"
                          style={{ backgroundColor: preset.value }}
                        />
                        <span>{preset.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {/* Transition (Fade Duration) */}
        <div className="flex flex-col gap-2 pt-2 border-t">
          <div className="flex items-center space-x-2">
            <Switch
              id="set-transition"
              checked={hasTransition}
              onCheckedChange={toggleTransition}
            />
            <Label htmlFor="set-transition">Fade Transition</Label>
          </div>

          {localData.transition && (
            <TransitionField
              value={localData.transition}
              onChange={(v) =>
                setLocalData({ ...localData, transition: v })
              }
            />
          )}
        </div>
      </div>
    </BaseNode>
  )
}
