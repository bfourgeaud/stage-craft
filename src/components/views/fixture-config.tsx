import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useDMXStore } from "@/lib/stores/dmx-store"
import { useFixtureStore, useProjectStore } from "@/lib/stores/project-store"
import {
  FIXTURE_TEMPLATES,
  type DMXFixture,
  type FixtureChannel,
  type FixtureType,
} from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  ChevronRight,
  Grid3X3,
  GripVertical,
  Lightbulb,
  Plus,
  Theater,
  Trash2,
} from "lucide-react"
import { useState } from "react"
import { StageOverview } from "./stage-overview"

// Available channel types for custom fixtures
const CHANNEL_TYPES: {
  value: FixtureChannel["type"]
  label: string
  color: string
}[] = [
  { value: "intensity", label: "Intensity", color: "bg-node-light" },
  { value: "red", label: "Red", color: "bg-red-500" },
  { value: "green", label: "Green", color: "bg-green-500" },
  { value: "blue", label: "Blue", color: "bg-blue-500" },
  { value: "white", label: "White", color: "bg-white" },
  { value: "pan", label: "Pan", color: "bg-purple-500" },
  { value: "tilt", label: "Tilt", color: "bg-violet-500" },
  { value: "strobe", label: "Strobe", color: "bg-yellow-500" },
  { value: "mode", label: "Mode", color: "bg-slate-500" },
  { value: "custom", label: "Custom", color: "bg-muted-foreground" },
]

export function FixtureConfig() {
  const { project } = useProjectStore()
  const { add, remove, update } = useFixtureStore()
  const { universe, setChannel, setChannels } = useDMXStore()
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false)
  const [selectedFixture, setSelectedFixture] = useState<DMXFixture | null>(
    null,
  )
  const [activeTab, setActiveTab] = useState<"stage" | "dmx">("stage")

  // New fixture form state
  const [newFixtureName, setNewFixtureName] = useState("")
  const [newFixtureType, setNewFixtureType] = useState<FixtureType>("dimmer")
  const [newFixtureStartChannel, setNewFixtureStartChannel] = useState(1)
  const [customChannels, setCustomChannels] = useState<FixtureChannel[]>([
    { offset: 0, label: "Channel 1", type: "intensity", defaultValue: 0 },
  ])

  const handleAddFixture = () => {
    if (!newFixtureName.trim()) return

    if (newFixtureType === "custom") {
      add({
        name: newFixtureName.trim(),
        type: "custom",
        startChannel: newFixtureStartChannel,
        channelCount: customChannels.length,
        channels: customChannels,
        stagePosition: { x: 50, y: 50 },
      })
    } else {
      const template = FIXTURE_TEMPLATES[newFixtureType]
      add({
        name: newFixtureName.trim(),
        type: newFixtureType,
        startChannel: newFixtureStartChannel,
        channelCount: template.channelCount,
        channels: template.channels,
        stagePosition: { x: 50, y: 50 },
      })
    }

    setNewFixtureName("")
    setNewFixtureType("dimmer")
    setNewFixtureStartChannel(getNextAvailableChannel())
    setCustomChannels([
      { offset: 0, label: "Channel 1", type: "intensity", defaultValue: 0 },
    ])
    setIsAddDialogOpen(false)
  }

  const addCustomChannel = () => {
    const newOffset = customChannels.length
    setCustomChannels([
      ...customChannels,
      {
        offset: newOffset,
        label: `Channel ${newOffset + 1}`,
        type: "custom",
        defaultValue: 0,
      },
    ])
  }

  const removeCustomChannel = (offset: number) => {
    if (customChannels.length <= 1) return
    const filtered = customChannels.filter((ch) => ch.offset !== offset)
    setCustomChannels(filtered.map((ch, idx) => ({ ...ch, offset: idx })))
  }

  const updateCustomChannel = (
    offset: number,
    updates: Partial<FixtureChannel>,
  ) => {
    setCustomChannels(
      customChannels.map((ch) =>
        ch.offset === offset ? { ...ch, ...updates } : ch,
      ),
    )
  }

  const getNextAvailableChannel = (): number => {
    if (!project || project.fixtures.length === 0) return 1

    const usedChannels = project.fixtures.map((f) => ({
      start: f.startChannel,
      end: f.startChannel + f.channelCount - 1,
    }))

    let channel = 1
    for (const used of usedChannels.sort((a, b) => a.start - b.start)) {
      if (channel < used.start) break
      channel = used.end + 1
    }

    return Math.min(channel, 512)
  }

  const handleChannelChange = (
    fixture: DMXFixture,
    channelOffset: number,
    value: number,
  ) => {
    const absoluteChannel = fixture.startChannel + channelOffset
    setChannel(absoluteChannel, value)
  }

  const handleSetAllChannels = (fixture: DMXFixture, value: number) => {
    const channels = fixture.channels.map((ch) => ({
      channel: fixture.startChannel + ch.offset,
      value,
    }))
    setChannels(channels)
  }

  const getChannelValue = (
    fixture: DMXFixture,
    channelOffset: number,
  ): number => {
    const absoluteChannel = fixture.startChannel + channelOffset
    return universe[absoluteChannel - 1] || 0
  }

  const fixtureTypeLabels: Record<FixtureType, string> = {
    dimmer: "Dimmer",
    rgb: "RGB",
    rgbw: "RGBW",
    par: "LED Par",
    "moving-head": "Moving Head",
    custom: "Custom",
  }

  return (
    <div className="h-full flex">
      {/* Compact Fixture List Sidebar */}
      <div className="w-64 border-r border-border flex flex-col bg-card">
        <div className="p-3 border-b border-border flex items-center justify-between">
          <h3 className="text-sm font-semibold">Fixtures</h3>
          <Dialog open={isAddDialogOpen} onOpenChange={setIsAddDialogOpen}>
            <DialogTrigger asChild>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setNewFixtureStartChannel(getNextAvailableChannel())
                }
              >
                <Plus className="h-4 w-4" />
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Add New Fixture</DialogTitle>
                <DialogDescription>
                  Configure a new DMX fixture for your project.
                </DialogDescription>
              </DialogHeader>
              <div className="grid gap-4 py-4">
                <div className="grid gap-2">
                  <Label htmlFor="fixture-name">Fixture Name</Label>
                  <Input
                    id="fixture-name"
                    placeholder="Front Wash 1"
                    value={newFixtureName}
                    onChange={(e) => setNewFixtureName(e.target.value)}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="fixture-type">Fixture Type</Label>
                  <Select
                    value={newFixtureType}
                    onValueChange={(v) => setNewFixtureType(v as FixtureType)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(fixtureTypeLabels).map(
                        ([type, label]) => (
                          <SelectItem key={type} value={type}>
                            {label} (
                            {
                              FIXTURE_TEMPLATES[type as FixtureType]
                                .channelCount
                            }{" "}
                            ch)
                          </SelectItem>
                        ),
                      )}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="start-channel">Start Channel (1-512)</Label>
                  <Input
                    id="start-channel"
                    type="number"
                    min={1}
                    max={512}
                    value={newFixtureStartChannel}
                    onChange={(e) =>
                      setNewFixtureStartChannel(parseInt(e.target.value) || 1)
                    }
                  />
                  <p className="text-xs text-muted-foreground">
                    Will use channels {newFixtureStartChannel} -{" "}
                    {newFixtureStartChannel +
                      (newFixtureType === "custom"
                        ? customChannels.length
                        : FIXTURE_TEMPLATES[newFixtureType].channelCount) -
                      1}
                  </p>
                </div>

                {/* Custom channel configuration */}
                {newFixtureType === "custom" && (
                  <div className="grid gap-3 border rounded-lg p-3 max-h-64 overflow-y-auto">
                    <div className="flex items-center justify-between">
                      <Label>Custom Channels</Label>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={addCustomChannel}
                      >
                        <Plus className="h-3 w-3 mr-1" />
                        Add
                      </Button>
                    </div>
                    {customChannels.map((ch) => (
                      <div key={ch.offset} className="flex items-center gap-2">
                        <GripVertical className="h-4 w-4 text-muted-foreground shrink-0" />
                        <Input
                          value={ch.label}
                          onChange={(e) =>
                            updateCustomChannel(ch.offset, {
                              label: e.target.value,
                            })
                          }
                          placeholder="Channel name"
                          className="flex-1"
                        />
                        <Select
                          value={ch.type}
                          onValueChange={(v) =>
                            updateCustomChannel(ch.offset, {
                              type: v as FixtureChannel["type"],
                            })
                          }
                        >
                          <SelectTrigger className="w-28">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {CHANNEL_TYPES.map(({ value, label, color }) => (
                              <SelectItem key={value} value={value}>
                                <div className="flex items-center gap-2">
                                  <div
                                    className={cn(
                                      "w-2 h-2 rounded-full",
                                      color,
                                    )}
                                  />
                                  {label}
                                </div>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-destructive hover:text-destructive shrink-0"
                          onClick={() => removeCustomChannel(ch.offset)}
                          disabled={customChannels.length <= 1}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    ))}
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
                  onClick={handleAddFixture}
                  disabled={!newFixtureName.trim()}
                >
                  Add Fixture
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>

        <ScrollArea className="flex-1 grow">
          {project?.fixtures.length === 0 ? (
            <div className="p-4 text-center">
              <Lightbulb className="h-8 w-8 mx-auto text-muted-foreground/30 mb-2" />
              <p className="text-xs text-muted-foreground">No fixtures</p>
            </div>
          ) : (
            <div className="p-1">
              {project?.fixtures.map((fixture) => (
                <button
                  key={fixture.id}
                  onClick={() =>
                    setSelectedFixture(
                      selectedFixture?.id === fixture.id ? null : fixture,
                    )
                  }
                  className={cn(
                    "w-full flex items-center gap-2 p-2 rounded-md text-left text-sm transition-colors",
                    selectedFixture?.id === fixture.id
                      ? "bg-primary/10 text-primary"
                      : "hover:bg-muted",
                  )}
                >
                  <Lightbulb className="h-4 w-4 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="font-medium truncate">{fixture.name}</p>
                    <p className="text-[10px] text-muted-foreground">
                      {fixtureTypeLabels[fixture.type]} · Ch{" "}
                      {fixture.startChannel}
                    </p>
                  </div>
                  <ChevronRight
                    className={cn(
                      "h-4 w-4 text-muted-foreground transition-transform",
                      selectedFixture?.id === fixture.id && "rotate-90",
                    )}
                  />
                </button>
              ))}
            </div>
          )}
        </ScrollArea>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col">
        {/* Header */}
        <div className="p-4 border-b border-border flex items-center justify-between">
          <div>
            <h2 className="text-xl font-semibold">Fixture Configuration</h2>
            <p className="text-sm text-muted-foreground">
              Position fixtures on stage and configure DMX channels
            </p>
          </div>
        </div>

        {/* Tabs */}
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as "stage" | "dmx")}
          className="flex-1 flex flex-col"
        >
          <div className="px-4 pt-2 border-b border-border">
            <TabsList>
              <TabsTrigger value="stage" className="gap-2">
                <Theater className="h-4 w-4" />
                Stage View
              </TabsTrigger>
              <TabsTrigger value="dmx" className="gap-2">
                <Grid3X3 className="h-4 w-4" />
                DMX Universe
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="stage" className="flex-1 p-4 mt-0">
            <div className="h-full flex gap-4">
              {/* Stage Overview */}
              <div className="flex-1">
                <StageOverview
                  selectedFixtureId={selectedFixture?.id}
                  onFixtureSelect={(f) => setSelectedFixture(f)}
                />
              </div>

              {/* Selected Fixture Controls */}
              {selectedFixture ? (
                <Card className="w-80 shrink-0">
                  <CardHeader className="pb-3">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-base flex items-center gap-2">
                        <Lightbulb className="h-4 w-4" />
                        {selectedFixture.name}
                      </CardTitle>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-destructive hover:text-destructive"
                          onClick={() => {
                            remove(selectedFixture.id)
                            setSelectedFixture(null)
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="secondary" className="text-xs">
                        {fixtureTypeLabels[selectedFixture.type]}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        Ch {selectedFixture.startChannel}-
                        {selectedFixture.startChannel +
                          selectedFixture.channelCount -
                          1}
                      </span>
                    </div>
                  </CardHeader>
                  <CardContent>
                    {/* Quick actions */}
                    <div className="flex gap-2 mb-4">
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1"
                        onClick={() =>
                          handleSetAllChannels(selectedFixture, 255)
                        }
                      >
                        Full
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1"
                        onClick={() => handleSetAllChannels(selectedFixture, 0)}
                      >
                        Off
                      </Button>
                    </div>

                    {/* Channel sliders */}
                    <ScrollArea className="flex-1 pr-3">
                      <div className="space-y-3">
                        {selectedFixture.channels.map((channel) => (
                          <ChannelSlider
                            key={channel.offset}
                            channel={channel}
                            value={getChannelValue(
                              selectedFixture,
                              channel.offset,
                            )}
                            onChange={(value) =>
                              handleChannelChange(
                                selectedFixture,
                                channel.offset,
                                value,
                              )
                            }
                            absoluteChannel={
                              selectedFixture.startChannel + channel.offset
                            }
                          />
                        ))}
                      </div>
                    </ScrollArea>
                  </CardContent>
                </Card>
              ) : (
                <Card className="w-80 shrink-0">
                  <CardContent className="text-center text-muted-foreground">
                    No fixture selected
                  </CardContent>
                </Card>
              )}
            </div>
          </TabsContent>

          <TabsContent value="dmx" className="flex-1 p-4 mt-0 overflow-auto">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  DMX Universe Overview
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-32 gap-px">
                  {Array.from({ length: 512 }, (_, i) => {
                    const value = universe[i]
                    const fixture = project?.fixtures.find(
                      (f) =>
                        i + 1 >= f.startChannel &&
                        i + 1 < f.startChannel + f.channelCount,
                    )
                    return (
                      <div
                        key={i}
                        className={cn(
                          "aspect-square rounded-sm transition-colors cursor-pointer",
                          fixture ? "ring-1 ring-primary/30" : "",
                          fixture &&
                            selectedFixture?.id === fixture.id &&
                            "ring-2 ring-primary",
                        )}
                        style={{
                          backgroundColor:
                            value > 0
                              ? `oklch(0.7 0.18 45 / ${value / 255})`
                              : "var(--dmx-inactive)",
                        }}
                        title={`Ch ${i + 1}: ${value}${fixture ? ` (${fixture.name})` : ""}`}
                        onClick={() => fixture && setSelectedFixture(fixture)}
                      />
                    )
                  })}
                </div>
                <p className="text-xs text-muted-foreground mt-2">
                  Each cell represents a DMX channel (1-512). Highlighted
                  channels belong to configured fixtures. Click to select.
                </p>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  )
}

interface ChannelSliderProps {
  channel: FixtureChannel
  value: number
  onChange: (value: number) => void
  absoluteChannel: number
}

function ChannelSlider({
  channel,
  value,
  onChange,
  absoluteChannel,
}: ChannelSliderProps) {
  const getChannelColor = (type: FixtureChannel["type"]) => {
    switch (type) {
      case "red":
        return "bg-red-500"
      case "green":
        return "bg-green-500"
      case "blue":
        return "bg-blue-500"
      case "white":
        return "bg-white border border-muted"
      case "intensity":
        return "bg-node-light"
      case "pan":
        return "bg-purple-500"
      case "tilt":
        return "bg-violet-500"
      case "strobe":
        return "bg-yellow-500"
      default:
        return "bg-muted-foreground"
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div
            className={cn(
              "w-2.5 h-2.5 rounded-full",
              getChannelColor(channel.type),
            )}
          />
          <span className="text-xs font-medium">{channel.label}</span>
        </div>
        <span className="text-[10px] text-muted-foreground">
          Ch {absoluteChannel}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <Slider
          value={[value]}
          onValueChange={([v]) => onChange(v)}
          min={0}
          max={255}
          step={1}
          className="flex-1"
        />
        <Input
          type="number"
          min={0}
          max={255}
          value={value}
          onChange={(e) => onChange(parseInt(e.target.value) || 0)}
          className="w-14 h-7 text-xs text-center"
        />
      </div>
    </div>
  )
}
