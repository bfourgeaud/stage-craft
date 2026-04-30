import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import { useProjectStore } from "@/lib/stores/project-store"
import type { LightPresetData } from "@/lib/types"
import { Node, type NodeProps } from "@xyflow/react"
import { BaseNode } from "./base-node"
import { useNodeSettings } from "./use-node-settings"

export function LightPresetNode({
  data,
  id,
  selected,
}: NodeProps<Node & { data: LightPresetData }>) {
  const { project } = useProjectStore()
  const { localData, setLocalData, handleSave } = useNodeSettings(id, data)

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
    <BaseNode
      data={data}
      selected={selected}
      subLabel={`${data.fixtures.length} fixture`}
      onSave={handleSave}
      onOpen={() => setLocalData(data)}
    >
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
                      const channelConfig = fixtureConfig.channels.find(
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
                              updateChannelValue(fixture.id, channel.offset, v)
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
    </BaseNode>
  )
}
