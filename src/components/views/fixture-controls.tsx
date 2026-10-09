import { useDMXStore } from "@/lib/stores/dmx-store"
import { useProjectStore } from "@/lib/stores/project-store"
import { DMXFixture, FixtureChannel } from "@/lib/types"
import { cn } from "@/lib/utils"
import { throttle } from "@tanstack/pacer"
import { Lightbulb, MinusIcon, PlusIcon, Trash2 } from "lucide-react"
import { useMemo, useOptimistic, useRef } from "react"
import { FixtureEditDialog } from "../forms/fixture-forms"
import { Button } from "../ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card"
import {
  InputGroup,
  InputGroupButton,
  InputGroupInput,
} from "../ui/input-group"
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
  onDelete,
  className,
}: {
  fixture: DMXFixture | null
  orientation?: "horizontal" | "vertical"
  onDelete?: () => void
  className?: string
}) {
  const { universe, setChannel, setChannels } = useDMXStore()
  const { removeFixture } = useProjectStore()

  if (!fixture)
    return (
      <Card className={cn("w-80 shrink-0", className)}>
        <CardContent className="text-center text-muted-foreground">
          No fixture selected
        </CardContent>
      </Card>
    )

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
    <Card className={cn("w-80 shrink-0 h-full", className)}>
      <CardHeader className="pb-3 shrink-0">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2">
            <Lightbulb className="h-4 w-4" />
            {fixture.name}
          </CardTitle>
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
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">
            Ch {fixture.startChannel}-
            {fixture.startChannel + fixture.channelCount - 1}
          </span>
        </div>
      </CardHeader>
      <CardContent className="flex-1 flex flex-col overflow-hidden">
        {/* Quick actions */}
        <div className="flex gap-2 mb-4 shrink-0">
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

        {/* Channel sliders */}
        <div
          className={cn(
            "flex-1 h-full pr-3 overflow-auto custom-scrollbar flex gap-3",
            {
              "flex-row": orientation === "vertical",
              "flex-col": orientation === "horizontal",
            },
          )}
        >
          {fixture.channels.map((item, idx) =>
            item.type === "group" ? (
              <div key={`slider-group-${idx}`} className="flex flex-col gap-2">
                <p>{item.label}</p>
                {item.channels.map((ch) => (
                  <ChannelSlider
                    key={ch.offset}
                    channel={ch}
                    value={getChannelValue(fixture, ch.offset)}
                    onChange={(value) =>
                      handleChannelChange(fixture, ch.offset, value)
                    }
                    absoluteChannel={fixture.startChannel + ch.offset}
                    orientation={orientation}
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
                orientation={orientation}
              />
            ),
          )}
        </div>
      </CardContent>
    </Card>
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
          value={[optimisticValue]}
          onValueChange={([v]) => handleChange(v)}
          min={0}
          max={255}
          step={1}
          className="flex-1"
          orientation={orientation}
        />
        <InputGroup className="w-26 text-xs text-center shrink-0">
          <InputGroupButton
            onClick={() => handleChange(clamp(optimisticValue - 1))}
          >
            <MinusIcon />
          </InputGroupButton>
          <InputGroupInput
            type="number"
            min={0}
            max={255}
            value={optimisticValue}
            onChange={(e) => {
              const val = parseInt(e.target.value)
              handleChange(isNaN(val) ? 0 : clamp(val))
            }}
            className="[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none text-center"
          />
          <InputGroupButton
            onClick={() => handleChange(clamp(optimisticValue + 1))}
          >
            <PlusIcon />
          </InputGroupButton>
        </InputGroup>
      </div>
    </div>
  )
}
