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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CHANNEL_TYPES } from "@/lib/constants"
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
  Save,
  Settings2,
  Theater,
  Trash2,
} from "lucide-react"
import { useState } from "react"
import { Badge } from "../ui/badge"
import { DmxUniverseOverview } from "./dmx-universe"
import { FixtureControls } from "./fixture-controls"
import { LightPresets } from "./lightening-presets"
import { StageOverview } from "./stage-overview"

export function FixtureConfig() {
  const { project } = useProjectStore()
  const { add, remove, update } = useFixtureStore()
  const { universe, setChannels } = useDMXStore()
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false)
  const [selectedFixture, setSelectedFixture] = useState<DMXFixture | null>(
    null,
  )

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

  const handleSetAllChannels = (fixture: DMXFixture, value: number) => {
    const channels = fixture.channels.map((ch) => ({
      channel: fixture.startChannel + ch.offset,
      value,
    }))
    setChannels(channels)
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
      <Tabs
        defaultValue="fixtures"
        className="w-64 border-r border-border flex flex-col bg-card gap-2"
      >
        <div className="p-3 border-b border-border flex items-center justify-between">
          <TabsList className="w-full">
            <TabsTrigger value="fixtures">
              <Lightbulb className="size-4" /> Fixtures
            </TabsTrigger>
            <TabsTrigger value="presets">
              <Settings2 className="size-4" />
              Presets
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent
          value="fixtures"
          className="flex flex-col gap-4 justify-between"
        >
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
          <Dialog open={isAddDialogOpen} onOpenChange={setIsAddDialogOpen}>
            <DialogTrigger asChild>
              <Button
                size={"lg"}
                variant="secondary"
                onClick={() =>
                  setNewFixtureStartChannel(getNextAvailableChannel())
                }
                className="m-4"
              >
                <Plus className="h-4 w-4" />
                Add new Fixture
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
        </TabsContent>

        <TabsContent
          value="presets"
          className="flex flex-col gap-4 justify-between"
        >
          <ScrollArea className="flex-1 grow">
            <LightPresets />
          </ScrollArea>
          <Button
            size={"lg"}
            variant="secondary"
            onClick={() => setNewFixtureStartChannel(getNextAvailableChannel())}
            className="m-4"
          >
            <Save className="h-4 w-4" />
            Save current lights
          </Button>
        </TabsContent>
      </Tabs>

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

        <div className="flex gap-4">
          <Tabs defaultValue="stage" className="flex-1 flex flex-col">
            <div className="px-4 py-2 border-b border-border">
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

            <div className="flex">
              {/* Stage View */}
              <TabsContent value="stage" className="flex-1 p-4 mt-0">
                <div className="h-full flex gap-4">
                  {/* Stage Overview */}
                  <div className="flex-1">
                    <StageOverview
                      selectedFixtureId={selectedFixture?.id}
                      onFixtureSelect={(f) => setSelectedFixture(f)}
                      className="shrink-0"
                    />
                  </div>
                </div>
              </TabsContent>

              {/* DMX Universe */}
              <TabsContent
                value="dmx"
                className="flex-1 p-4 mt-0 overflow-auto"
              >
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      DMX Universe Overview
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <DmxUniverseOverview
                      selectedFixture={selectedFixture}
                      setSelectedFixture={setSelectedFixture}
                      universe={universe}
                      fixtures={project?.fixtures ?? []}
                    />
                    <p className="text-xs text-muted-foreground mt-2">
                      Each cell represents a DMX channel (1-512). Highlighted
                      channels belong to configured fixtures. Click to select.
                    </p>
                  </CardContent>
                </Card>
              </TabsContent>

              {/* Selected Fixture Controls */}
              <div className="p-4">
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
                          onClick={() =>
                            handleSetAllChannels(selectedFixture, 0)
                          }
                        >
                          Off
                        </Button>
                      </div>

                      {/* Channel sliders */}
                      <FixtureControls
                        fixture={selectedFixture}
                        //orientation={"vertical"}
                      />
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
            </div>
          </Tabs>
        </div>
      </div>
    </div>
  )
}
