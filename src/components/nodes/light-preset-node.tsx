import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import { useProjectStore } from "@/lib/stores/project-store"
import type { LightPresetData } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Handle, Position, type NodeProps } from "@xyflow/react"
import { Lightbulb, Settings } from "lucide-react"
import { useState } from "react"

export function LightPresetNode({ data, id, selected }: NodeProps) {
  const nodeData = data as LightPresetData
  const { project, updateNode } = useProjectStore()
  const [isOpen, setIsOpen] = useState(false)
  const [localData, setLocalData] = useState(nodeData)

  // Find current scene
  const currentScene = project?.scenes.find((s) =>
    s.nodes.some((n) => n.id === id),
  )

  const handleSave = () => {
    if (currentScene) {
      updateNode(currentScene.id, id, { data: localData })
    }
    setIsOpen(false)
  }

  const toggleFixture = (fixtureId: string, checked: boolean) => {
    const fixture = project?.fixtures.find((f) => f.id === fixtureId)
    if (!fixture) return

    if (checked) {
      // Add fixture with default values
      setLocalData({
        ...localData,
        fixtures: [
          ...localData.fixtures,
          {
            fixtureId,
            channels: fixture.channels.map((ch) => ({
              offset: ch.offset,
              value: ch.defaultValue,
            })),
          },
        ],
      })
    } else {
      // Remove fixture
      setLocalData({
        ...localData,
        fixtures: localData.fixtures.filter((f) => f.fixtureId !== fixtureId),
      })
    }
  }

  const updateChannelValue = (
    fixtureId: string,
    offset: number,
    value: number,
  ) => {
    setLocalData({
      ...localData,
      fixtures: localData.fixtures.map((f) =>
        f.fixtureId === fixtureId
          ? {
              ...f,
              channels: f.channels.map((ch) =>
                ch.offset === offset ? { ...ch, value } : ch,
              ),
            }
          : f,
      ),
    })
  }

  return (
    <>
      <div
        className={cn(
          "bg-node-light/20 border-2 border-node-light/20 rounded-lg p-3 min-w-[160px]",
          selected && "border-node-light",
        )}
      >
        <Handle
          type="target"
          position={Position.Left}
          className="!w-3 !h-3 !bg-node-light !border-2 !border-background"
        />
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-node-light/30 flex items-center justify-center">
              <Lightbulb className="h-4 w-4 text-node-light" />
            </div>
            <div>
              <span className="text-sm font-medium text-foreground block">
                {nodeData.label}
              </span>
              <span className="text-xs text-muted-foreground">
                {nodeData.fixtures.length} fixture
                {nodeData.fixtures.length !== 1 ? "s" : ""}
              </span>
            </div>
          </div>
          <Dialog open={isOpen} onOpenChange={setIsOpen}>
            <DialogTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={() => setLocalData(nodeData)}
              >
                <Settings className="h-3 w-3" />
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-2xl max-h-[80vh] overflow-auto">
              <DialogHeader>
                <DialogTitle>Configure Light Preset</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 py-4">
                <div className="space-y-2">
                  <Label>Preset Name</Label>
                  <Input
                    value={localData.label}
                    onChange={(e) =>
                      setLocalData({ ...localData, label: e.target.value })
                    }
                  />
                </div>

                <div className="space-y-3">
                  <Label>Fixtures</Label>
                  {project?.fixtures.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No fixtures configured
                    </p>
                  ) : (
                    project?.fixtures.map((fixture) => {
                      const fixtureConfig = localData.fixtures.find(
                        (f) => f.fixtureId === fixture.id,
                      )
                      const isEnabled = !!fixtureConfig

                      return (
                        <div
                          key={fixture.id}
                          className="border border-border rounded-lg p-3"
                        >
                          <div className="flex items-center gap-2 mb-3">
                            <Checkbox
                              id={fixture.id}
                              checked={isEnabled}
                              onCheckedChange={(checked) =>
                                toggleFixture(fixture.id, !!checked)
                              }
                            />
                            <Label htmlFor={fixture.id} className="font-medium">
                              {fixture.name}
                            </Label>
                            <span className="text-xs text-muted-foreground">
                              (Ch {fixture.startChannel}-
                              {fixture.startChannel + fixture.channelCount - 1})
                            </span>
                          </div>

                          {isEnabled && fixtureConfig && (
                            <div className="space-y-2 pl-6">
                              {fixture.channels.map((channel) => {
                                const channelConfig =
                                  fixtureConfig.channels.find(
                                    (c) => c.offset === channel.offset,
                                  )
                                return (
                                  <div
                                    key={channel.offset}
                                    className="flex items-center gap-3"
                                  >
                                    <span className="text-sm text-muted-foreground w-24">
                                      {channel.label}
                                    </span>
                                    <Slider
                                      value={[channelConfig?.value || 0]}
                                      onValueChange={([v]) =>
                                        updateChannelValue(
                                          fixture.id,
                                          channel.offset,
                                          v,
                                        )
                                      }
                                      max={255}
                                      step={1}
                                      className="flex-1"
                                    />
                                    <Input
                                      type="number"
                                      min={0}
                                      max={255}
                                      value={channelConfig?.value || 0}
                                      onChange={(e) =>
                                        updateChannelValue(
                                          fixture.id,
                                          channel.offset,
                                          parseInt(e.target.value) || 0,
                                        )
                                      }
                                      className="w-16 h-8"
                                    />
                                  </div>
                                )
                              })}
                            </div>
                          )}
                        </div>
                      )
                    })
                  )}
                </div>

                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => setIsOpen(false)}>
                    Cancel
                  </Button>
                  <Button onClick={handleSave}>Save</Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        </div>
        <Handle
          type="source"
          position={Position.Right}
          className="!w-3 !h-3 !bg-node-light !border-2 !border-background"
        />
      </div>
    </>
  )
}
