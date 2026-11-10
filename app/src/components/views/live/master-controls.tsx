import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import { getFixtureIntensityChannels } from "@/lib/dmx-utils"
import { useDMXStore } from "@/lib/stores/dmx-store"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import { invoke } from "@tauri-apps/api/core"
import { ChevronDown, SlidersHorizontal } from "lucide-react"
import { useEffect, useMemo, useState } from "react"

/** Master light and sound levels; per-fixture faders folded away. */
export function MasterControls() {
  const fixtures = useProjectStore((s) => s.project?.fixtures)
  const masterVolume = usePlaybackStore((s) => s.masterVolume)
  const setMasterVolume = usePlaybackStore((s) => s.setMasterVolume)
  const [masterIntensity, setMasterIntensity] = useState(100)

  const masterChannels = useMemo(
    () =>
      fixtures?.flatMap((fixture) =>
        getFixtureIntensityChannels(fixture).map(
          (channel) => fixture.startChannel + channel.offset,
        ),
      ) ?? [],
    [fixtures],
  )

  // The master is applied by the Rust output thread, as a last stage just
  // before sending: it never touches the universe or a running fade.
  useEffect(() => {
    invoke("set_dmx_master", {
      percent: masterIntensity,
      channels: masterChannels,
    })
  }, [masterIntensity, masterChannels])

  // The fader only exists during the live and starts at 100% when it comes back.
  useEffect(
    () => () => {
      invoke("set_dmx_master", { percent: 100, channels: [] })
    },
    [],
  )

  return (
    <Card size="sm" className="shrink-0">
      <CardContent className="space-y-3">
        <LevelSlider
          label="Light master"
          value={masterIntensity}
          onChange={setMasterIntensity}
        />
        <LevelSlider
          label="Sound master"
          value={masterVolume}
          onChange={(v) => void setMasterVolume(v)}
        />
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="group w-full justify-between px-0 text-muted-foreground"
            >
              <span className="flex items-center gap-2">
                <SlidersHorizontal />
                Fixture faders (advanced)
              </span>
              <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-3 pt-2">
            <FixtureFaders />
          </CollapsibleContent>
        </Collapsible>
      </CardContent>
    </Card>
  )
}

function LevelSlider({
  label,
  value,
  onChange,
}: {
  label: string
  value: number
  onChange: (value: number) => void
}) {
  // One line each: the right column keeps its height for Now playing.
  return (
    <div className="flex items-center gap-3">
      <Label className="w-24 shrink-0">{label}</Label>
      <Slider
        value={[value]}
        onValueChange={([v]) => onChange(v)}
        max={100}
        step={1}
        className="flex-1"
      />
      <span className="w-10 text-right text-sm text-muted-foreground tabular-nums">
        {value}%
      </span>
    </div>
  )
}

function FixtureFaders() {
  const fixtures = useProjectStore((s) => s.project?.fixtures) ?? []
  const universe = useDMXStore((s) => s.universe)
  const setChannel = useDMXStore((s) => s.setChannel)

  const faders = fixtures.flatMap((fixture) => {
    const channel = getFixtureIntensityChannels(fixture).find(
      (c) => c.type === "intensity",
    )
    return channel
      ? [{ fixture, address: fixture.startChannel + channel.offset }]
      : []
  })

  if (faders.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No fixture with an intensity channel.
      </p>
    )
  }

  return faders.map(({ fixture, address }) => {
    const value = universe[address - 1]
    return (
      <div key={fixture.id} className="flex items-center gap-3">
        <span className="w-28 truncate text-sm">{fixture.name}</span>
        <Slider
          value={[value]}
          onValueChange={([v]) => setChannel(address, v)}
          max={255}
          step={1}
          className="flex-1"
        />
        <span className="w-8 text-right text-xs text-muted-foreground tabular-nums">
          {value}
        </span>
      </div>
    )
  })
}
