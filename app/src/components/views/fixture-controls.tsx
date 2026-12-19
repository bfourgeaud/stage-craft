import { CHANNEL_TYPES } from "@/lib/constants"
import {
  flatChannels,
  isConditionMet,
  isPosition,
  lightUpValues,
  rangesOf,
} from "@/lib/fixture-channels"
import { lampCount } from "@/lib/stage-light"
import { useDMXStore } from "@/lib/stores/dmx-store"
import { useProjectStore } from "@/lib/stores/project-store"
import type { ChannelRange, DMXFixture, FixtureChannel } from "@/lib/types"
import { cn } from "@/lib/utils"
import { throttle } from "@tanstack/pacer"
import { Lightbulb, Trash2 } from "lucide-react"
import { useMemo, useOptimistic, useRef } from "react"
import { FixtureEditDialog } from "../forms/fixture-forms"
import { Button } from "../ui/button"
import { Input } from "../ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select"
import { Slider } from "../ui/slider"
import { Label } from "../ui/label"
import { Switch } from "../ui/switch"
import { FixturePlaceFields } from "../forms/place-fields"

const CHANNEL_COLORS = Object.fromEntries(
  CHANNEL_TYPES.map(({ value, color }) => [value, color]),
)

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
  const { removeFixture, updateFixture } = useProjectStore()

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

  const valueAt = (offset: number) => getChannelValue(fixture, offset)

  const setValues = (values: { offset: number; value: number }[]) =>
    setChannels(
      values.map(({ offset, value }) => ({
        channel: fixture.startChannel + offset,
        value,
      })),
    )

  // Switching a moving head off leaves it where it looks.
  const switchOff = () =>
    setValues(
      flatChannels(fixture.channels)
        .filter((channel) => !isPosition(channel))
        .map(({ offset }) => ({ offset, value: 0 })),
    )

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
              {fixture.source && ` · ${fixture.source.mode}`}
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
            title="Full light, without strobe, wheel or program"
            onClick={() => setValues(lightUpValues(fixture))}
          >
            On
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="flex-1"
            onClick={switchOff}
          >
            Off
          </Button>
        </div>

        {lampCount(fixture) > 1 && (
          <div
            className="flex items-center justify-between gap-2"
            title="For spots on a bar, each with its own bracket. Off for a fixture made of one solid block."
          >
            <Label htmlFor="separate-lamps" className="text-xs">
              Aim each lamp separately
            </Label>
            <Switch
              id="separate-lamps"
              checked={fixture.physical?.separateLamps ?? false}
              onCheckedChange={(separateLamps) =>
                updateFixture(fixture.id, {
                  physical: { ...fixture.physical, separateLamps },
                })
              }
            />
          </div>
        )}
      </div>

      {/* Channel sliders */}
      <div className="flex custom-scrollbar min-h-0 flex-1 flex-col gap-1.5 overflow-auto px-3 pb-3">
        <FixturePlaceFields key={fixture.id} fixture={fixture} />
        {fixture.channels.map((item, idx) =>
          item.type === "group" ? (
            item.channels.length > 0 && (
              <div
                key={`slider-group-${idx}`}
                className="flex flex-col gap-1.5"
              >
                <p className="truncate text-xs text-muted-foreground">
                  {item.label}
                </p>
                {item.channels.map((ch) => (
                  <ChannelSlider
                    key={ch.offset}
                    channel={ch}
                    valueAt={valueAt}
                    onChange={(value) =>
                      handleChannelChange(fixture, ch.offset, value)
                    }
                    absoluteChannel={fixture.startChannel + ch.offset}
                  />
                ))}
              </div>
            )
          ) : (
            <ChannelSlider
              key={item.offset}
              channel={item}
              valueAt={valueAt}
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
  valueAt,
  onChange,
  absoluteChannel,
}: {
  channel: FixtureChannel
  /** Value of any channel of the fixture: one may change what another does. */
  valueAt: (offset: number) => number
  onChange: (value: number) => void
  absoluteChannel: number
}) {
  const value = valueAt(channel.offset)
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

  const choices = rangesOf(channel).filter(({ when }) =>
    isConditionMet(when, valueAt),
  )
  const current = choices.findIndex(
    ({ from, to }) => value >= from && value <= to,
  )

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <div
          className={cn(
            "h-2.5 w-2.5 shrink-0 rounded-full",
            CHANNEL_COLORS[channel.type],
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
          className="h-7 w-12 shrink-0 [appearance:textfield] px-1 text-center text-xs [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
      </div>
      {choices.length > 1 && (
        <Select
          value={String(current)}
          onValueChange={(index) =>
            handleChange(valueIn(choices[Number(index)]))
          }
        >
          <SelectTrigger
            size="sm"
            aria-label={`${channel.label} function`}
            className="ml-auto h-6! w-[calc(100%-5.125rem)] px-2 py-0 text-[11px] text-muted-foreground"
          >
            <SelectValue placeholder="Not described" />
          </SelectTrigger>
          <SelectContent>
            {choices.map(({ from, to, label }, index) => (
              <SelectItem key={index} value={String(index)} className="text-xs">
                {label}
                <span className="text-muted-foreground tabular-nums">
                  {from}-{to}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  )
}

/** Away from the edges of the range: not all fixtures agree on them. */
const valueIn = ({ from, to }: ChannelRange) =>
  from === 0 ? 0 : Math.floor((from + to) / 2)
