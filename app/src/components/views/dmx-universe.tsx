import { DMXFixture } from "@/lib/types"
import { cn } from "@/lib/utils"

const defaultVars = {
  "--dmx-unset": "#191B1D",
  "--dmx-set": "#F6722B",
} as React.CSSProperties

export function DmxUniverseOverview({
  className,
  universe,
  fixtures,
  selectedFixture,
  setSelectedFixture,
}: {
  className?: string
  universe: Uint8Array
  fixtures: DMXFixture[]
  selectedFixture?: DMXFixture | null
  setSelectedFixture?: (fixture: DMXFixture | null) => void
}) {
  return (
    <div
      className={cn("group/dmx-universe grid grid-cols-32 gap-px", className)}
      style={defaultVars}
    >
      {Array.from(universe).map((value, i) => {
        const fixture = fixtures.find(
          (f) =>
            i + 1 >= f.startChannel && i + 1 < f.startChannel + f.channelCount,
        )
        return (
          <div
            key={i}
            className={cn(
              "aspect-square cursor-pointer rounded-sm transition-colors",
              fixture && "ring-1 ring-primary/30",
              fixture &&
                selectedFixture?.id === fixture.id &&
                "ring-2 ring-primary",
            )}
            style={{
              backgroundColor:
                value > 0
                  ? `color-mix(in srgb, var(--dmx-set) ${(value / 255) * 100}%, transparent)`
                  : `var(--dmx-unset)`,
            }}
            title={`Ch ${i + 1}: ${value}${fixture ? ` (${fixture.name})` : ""}`}
            onClick={() => setSelectedFixture?.(fixture ?? null)}
          />
        )
      })}
    </div>
  )
}
