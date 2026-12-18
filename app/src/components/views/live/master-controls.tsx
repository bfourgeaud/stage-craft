import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import { masterChannels } from "@/lib/dmx-utils"
import { flatChannels } from "@/lib/fixture-channels"
import { useDMXStore } from "@/lib/stores/dmx-store"
import { midiActionLabel, useMidiStore } from "@/lib/stores/midi-store"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { useProjectStore } from "@/lib/stores/project-store"
import { invoke } from "@tauri-apps/api/core"
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  SlidersHorizontal,
} from "lucide-react"
import { useEffect, useMemo } from "react"

/** Master light and sound levels; per-fixture faders folded away. */
export function MasterControls() {
  const fixtures = useProjectStore((s) => s.project?.fixtures)
  const masterVolume = usePlaybackStore((s) => s.masterVolume)
  const setMasterVolume = usePlaybackStore((s) => s.setMasterVolume)
  const masterLight = usePlaybackStore((s) => s.masterLight)
  const setMasterLight = usePlaybackStore((s) => s.setMasterLight)

  const channels = useMemo(
    () => fixtures?.flatMap(masterChannels) ?? [],
    [fixtures],
  )

  // The master is applied by the Rust output thread, as a last stage just
  // before sending: it never touches the universe or a running fade.
  useEffect(() => {
    void invoke("set_dmx_master_channels", { channels })
  }, [channels])

  // The fader only exists during the live: no effect outside.
  useEffect(
    () => () => {
      void invoke("set_dmx_master_channels", { channels: [] })
    },
    [],
  )

  return (
    <Card size="sm" className="shrink-0">
      <CardContent className="space-y-3">
        <LevelSlider
          label="Light master"
          value={masterLight}
          onChange={setMasterLight}
        />
        <LevelSlider
          label="Sound master"
          value={masterVolume}
          onChange={(v) => void setMasterVolume(v)}
        />
        <WaitingFaders />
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

/** Nearer than this, the next move of the fader takes over. */
const FADER_REACH = 2

/** The volume, in percent, of the last sound started. */
const useLastSoundLevel = () =>
  usePlaybackStore((s) => {
    const sounds = s.activeProcesses.filter(
      (p) => p.type === "audio" && !p.fadingOut,
    )
    if (sounds.length === 0) return undefined
    const last = sounds.reduce((a, b) =>
      (b.playId ?? 0) > (a.playId ?? 0) ? b : a,
    )
    return Math.round((last.volume ?? 1) * 100)
  })

/** Faders of the controller that act only once they reach the level on screen. */
function WaitingFaders() {
  const waiting = useMidiStore((s) => s.waiting)
  const levels: Partial<Record<string, number>> = {
    "light-master": usePlaybackStore((s) => s.masterLight),
    "sound-master": usePlaybackStore((s) => s.masterVolume),
    "sound-volume": useLastSoundLevel(),
  }

  return waiting.map(({ action, position }) => {
    const level = levels[action]
    if (level === undefined || Math.abs(level - position) <= FADER_REACH) {
      return null
    }
    const isBelow = position < level
    const Arrow = isBelow ? ArrowUp : ArrowDown
    return (
      <p key={action} className="flex items-center gap-2 text-xs text-primary">
        <Arrow className="size-4 shrink-0" />
        {midiActionLabel(action)} fader at {position}%:{" "}
        {isBelow ? "raise" : "lower"} it to {level}% to take over.
      </p>
    )
  })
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
    const channel = flatChannels(fixture.channels).find(
      ({ type }) => type === "intensity",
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
