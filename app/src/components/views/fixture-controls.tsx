import { useDMXStore } from "@/lib/stores/dmx-store"
import { useProjectStore } from "@/lib/stores/project-store"
import { DMXFixture, FixtureChannel } from "@/lib/types"
import { cn } from "@/lib/utils"
import { throttle } from "@tanstack/pacer"
import { Lightbulb, Trash2 } from "lucide-react"
import { useMemo, useOptimistic, useRef } from "react"
import { FixtureEditDialog } from "../forms/fixture-forms"
import { Button } from "../ui/button"
import { Input } from "../ui/input"
import { Slider } from "../ui/slider"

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

export function FixtureControls({
  fixture,
  onDelete,
  className,
}: {
  fixture: DMXFixture | null
  onDelete?: () => void
  className?: string
}) {
  const { universe, setChannel, setChannels } = useDMXStore()
  const { removeFixture } = useProjectStore()

  if (!fixture) return null

  const getChannelValue = (
    fixture: DMXFixture,
    channelOffset: number,
  ): number => {
    const absoluteChannel = fixture.startChannel + channelOffset
    return universe[absoluteChannel - 1] || 0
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
    const channels = Array.from({ length: fixture.channelCount }, (_, i) => ({
      channel: fixture.startChannel + i,
      value,
    }))
    setChannels(channels)
  }

  return (
    <section
      className={cn(
        "flex min-h-0 flex-1 flex-col border-t border-border",
        className,
      )}
    >
      <div className="shrink-0 space-y-2 p-3">
        <div className="flex items-center gap-2">
          <Lightbulb className="h-4 w-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{fixture.name}</p>
            <p className="text-[10px] text-muted-foreground">
              Ch {fixture.startChannel}-
              {fixture.startChannel + fixture.channelCount - 1}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <FixtureEditDialog fixture={fixture} />
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-destructive hover:text-destructive"
              onClick={() => {
                removeFixture(fixture.id)
                onDelete?.()
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {/* Quick actions */}
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            className="flex-1"
            onClick={() => handleSetAllChannels(fixture, 255)}
          >
            Full
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="flex-1"
            onClick={() => handleSetAllChannels(fixture, 0)}
          >
            Off
          </Button>
        </div>
      </div>

      {/* Channel sliders */}
      <div className="custom-scrollbar flex min-h-0 flex-1 flex-col gap-1.5 overflow-auto px-3 pb-3">
        {fixture.channels.map((item, idx) =>
          item.type === "group" ? (
            <div key={`slider-group-${idx}`} className="flex flex-col gap-1.5">
              <p className="truncate text-xs text-muted-foreground">
                {item.label}
              </p>
              {item.channels.map((ch) => (
                <ChannelSlider
                  key={ch.offset}
                  channel={ch}
                  value={getChannelValue(fixture, ch.offset)}
                  onChange={(value) =>
                    handleChannelChange(fixture, ch.offset, value)
                  }
                  absoluteChannel={fixture.startChannel + ch.offset}
                />
              ))}
            </div>
          ) : (
            <ChannelSlider
              key={item.offset}
              channel={item}
              value={getChannelValue(fixture, item.offset)}
              onChange={(value) =>
                handleChannelChange(fixture, item.offset, value)
              }
              absoluteChannel={fixture.startChannel + item.offset}
            />
          ),
        )}
      </div>
    </section>
  )
}

export function ChannelSlider({
  channel,
  value,
  onChange,
  absoluteChannel,
}: {
  channel: FixtureChannel
  value: number
  onChange: (value: number) => void
  absoluteChannel: number
}) {
  const [optimisticValue, setOptimisticValue] = useOptimistic(value)

  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  const throttledChange = useMemo(
    () =>
      throttle((val: number) => onChangeRef.current(val), {
        wait: 25,
        leading: true,
        trailing: true,
      }),
    [],
  )

  const clamp = (val: number) => Math.min(255, Math.max(0, val))

  const handleChange = (val: number) => {
    const newVal = clamp(val)
    setOptimisticValue(newVal)
    throttledChange(newVal)
  }

  if (channel.type === "empty") return null
  return (
    <div className="flex items-center gap-2">
      <div
        className={cn(
          "h-2.5 w-2.5 shrink-0 rounded-full",
          getChannelColor(channel.type),
        )}
      />
      <div className="w-16 shrink-0 leading-none">
        <p className="truncate text-xs font-medium" title={channel.label}>
          {channel.label}
        </p>
        <p className="mt-0.5 text-[10px] text-muted-foreground">
          Ch {absoluteChannel}
        </p>
      </div>
      <Slider
        value={[optimisticValue]}
        onValueChange={([v]) => handleChange(v)}
        min={0}
        max={255}
        step={1}
        className="min-w-0 flex-1"
      />
      <Input
        type="number"
        min={0}
        max={255}
        value={optimisticValue}
        onChange={(e) => {
          const val = parseInt(e.target.value)
          handleChange(isNaN(val) ? 0 : clamp(val))
        }}
        aria-label={`${channel.label} value`}
        className="h-7 w-12 shrink-0 px-1 text-center text-xs [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
    </div>
  )
}
