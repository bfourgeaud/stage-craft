import { useDMXStore } from "@/lib/stores/dmx-store"
import { DMXFixture, FixtureChannel } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Input } from "../ui/input"
import { ScrollArea } from "../ui/scroll-area"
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
  orientation = "horizontal",
}: {
  fixture: DMXFixture
  orientation?: "horizontal" | "vertical"
}) {
  const { universe, setChannel } = useDMXStore()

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

  return (
    <ScrollArea className="flex-1 pr-3">
      <div
        className={cn("gap-3", { "flex flex-row": orientation === "vertical" })}
      >
        {fixture.channels.map((channel) => (
          <ChannelSlider
            key={channel.offset}
            channel={channel}
            value={getChannelValue(fixture, channel.offset)}
            onChange={(value) =>
              handleChannelChange(fixture, channel.offset, value)
            }
            absoluteChannel={fixture.startChannel + channel.offset}
            orientation={orientation}
          />
        ))}
      </div>
    </ScrollArea>
  )
}

export function ChannelSlider({
  channel,
  value,
  onChange,
  absoluteChannel,
  orientation = "horizontal",
}: {
  channel: FixtureChannel
  value: number
  onChange: (value: number) => void
  absoluteChannel: number
  orientation?: "horizontal" | "vertical"
}) {
  return (
    <div className="space-y-1.5">
      <div
        className={cn("flex", {
          "flex-col items-center": orientation === "vertical",
          "flex-row items-center justify-between": orientation === "horizontal",
        })}
      >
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
      <div
        className={cn("flex gap-2", {
          "flex-col": orientation === "vertical",
          "flex-row items-center": orientation === "horizontal",
        })}
      >
        <Slider
          value={[value]}
          onValueChange={([v]) => onChange(v)}
          min={0}
          max={255}
          step={1}
          className="flex-1"
          orientation={orientation}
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
