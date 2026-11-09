import { FitAspect } from "@/components/blocks/fit-aspect"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useDMXStore } from "@/lib/stores/dmx-store"
import { useProjectStore } from "@/lib/stores/project-store"
import { type DMXFixture } from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  ChevronRight,
  Grid3X3,
  Lightbulb,
  Pencil,
  Save,
  Settings2,
  Theater,
} from "lucide-react"
import { useMemo, useState } from "react"
import { FixtureAddNew, FixtureEditDialog } from "../forms/fixture-forms"
import { DmxUniverseOverview } from "./dmx-universe"
import { FixtureControls } from "./fixture-controls"
import { AddPresetButton, LightPresets } from "./lightening-presets"
import { StageOverview } from "./stage-overview"

export function FixtureConfig() {
  const { project } = useProjectStore()
  const { universe } = useDMXStore()
  const [selectedFixtureId, setSelectedFixtureId] = useState<string | null>(
    null,
  )

  const selectedFixture = useMemo(
    () => project?.fixtures.find((f) => f.id === selectedFixtureId) || null,
    [project?.fixtures, selectedFixtureId],
  )

  return (
    <div className="h-full flex">
      {/* Left column: fixture list / presets, with the inspector below */}
      <aside className="w-80 shrink-0 border-r border-border flex flex-col bg-card">
        <Tabs
          defaultValue="fixtures"
          className={cn(
            "min-h-0",
            selectedFixture ? "basis-2/5 shrink-0" : "flex-1",
          )}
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

          <TabsContent value="fixtures" className="flex min-h-0 flex-col gap-2">
            <ScrollArea className="min-h-0 flex-1">
              {project?.fixtures.length === 0 ? (
                <div className="p-4 text-center">
                  <Lightbulb className="h-8 w-8 mx-auto text-muted-foreground/30 mb-2" />
                  <p className="text-xs text-muted-foreground">No fixtures</p>
                </div>
              ) : (
                <div className="p-1">
                  {project?.fixtures.map((fixture) => (
                    <div
                      key={fixture.id}
                      onClick={() =>
                        setSelectedFixtureId(
                          selectedFixtureId === fixture.id ? null : fixture.id,
                        )
                      }
                      className={cn(
                        "w-full flex items-center gap-2 p-2 rounded-md text-left text-sm transition-colors cursor-pointer group",
                        selectedFixtureId === fixture.id
                          ? "bg-primary/10 text-primary"
                          : "hover:bg-muted",
                      )}
                    >
                      <Lightbulb className="h-4 w-4 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="font-medium truncate">{fixture.name}</p>
                        <p className="text-[10px] text-muted-foreground">
                          Ch {fixture.startChannel} · {fixture.channelCount} ch
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <FixtureEditDialog
                          fixture={fixture}
                          trigger={
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-6 w-6 opacity-0 group-hover:opacity-100 transition-opacity"
                              onClick={(e) => e.stopPropagation()}
                              title="Edit fixture"
                            >
                              <Pencil className="h-3 w-3" />
                            </Button>
                          }
                        />
                        <ChevronRight
                          className={cn(
                            "h-4 w-4 text-muted-foreground transition-transform",
                            selectedFixtureId === fixture.id && "rotate-90",
                          )}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </ScrollArea>
            {/* <FixtureAdd /> */}
            <FixtureAddNew />
          </TabsContent>

          <TabsContent value="presets" className="flex min-h-0 flex-col gap-2">
            <ScrollArea className="min-h-0 flex-1">
              <LightPresets />
            </ScrollArea>
            <AddPresetButton variant="secondary" className="mx-3 mb-3">
              <Save className="h-4 w-4" />
              Save current lights
            </AddPresetButton>
          </TabsContent>
        </Tabs>

        {/* Stays visible on both tabs: adjust the lights, then save a preset */}
        <FixtureControls
          fixture={selectedFixture}
          onDelete={() => setSelectedFixtureId(null)}
        />
      </aside>

      {/* Main Content Area */}
      <div className="h-full min-w-0 flex-1 flex flex-col">
        {/* Header */}
        <div className="p-4 border-b border-border flex items-center justify-between">
          <div>
            <h2 className="text-xl font-semibold">Fixture Configuration</h2>
            <p className="text-sm text-muted-foreground">
              Position fixtures on stage and configure DMX channels
            </p>
          </div>
        </div>

        <Tabs
          defaultValue="stage"
          className="flex-1 min-h-0 flex flex-col overflow-hidden"
        >
          <TabsList className="px-4 py-2 border-b border-border shrink-0">
            <TabsTrigger value="stage" className="gap-2">
              <Theater className="h-4 w-4" />
              Stage View
            </TabsTrigger>
            <TabsTrigger value="dmx" className="gap-2">
              <Grid3X3 className="h-4 w-4" />
              DMX Universe
            </TabsTrigger>
          </TabsList>

          {/* Stage View */}
          <TabsContent value="stage" className="flex min-h-0 flex-col p-4">
            <FitAspect ratio={16 / 9}>
              <StageOverview
                selectedFixtureId={selectedFixture?.id}
                onFixtureSelect={(f) => setSelectedFixtureId(f?.id ?? null)}
              />
            </FitAspect>
          </TabsContent>

          {/* DMX Universe: 32 x 16 square cells */}
          <TabsContent value="dmx" className="flex min-h-0 flex-col gap-2 p-4">
            <FitAspect ratio={2}>
              <DmxUniverseOverview
                selectedFixture={selectedFixture}
                setSelectedFixture={(f) => setSelectedFixtureId(f?.id ?? null)}
                universe={universe}
                fixtures={project?.fixtures ?? []}
              />
            </FitAspect>
            <p className="shrink-0 text-xs text-muted-foreground">
              Each cell represents a DMX channel (1-512). Highlighted channels
              belong to configured fixtures. Click to select.
            </p>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  )
}
