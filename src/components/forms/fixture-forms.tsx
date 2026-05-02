import { CHANNEL_TYPES } from "@/lib/constants"
import { calculateNextChannel } from "@/lib/dmx-utils"
import { useFixtureLibraryStore } from "@/lib/stores/fixture-library-store"
import {
  useProjectStore,
  useProjectStoreShallow,
} from "@/lib/stores/project-store"
import { DMXFixture, FixtureChannel } from "@/lib/types"
import { cn } from "@/lib/utils"
import { GripVertical, Plus, Trash2 } from "lucide-react"
import { useEffect, useState } from "react"
import {
  Controller,
  SubmitHandler,
  useFieldArray,
  useForm,
} from "react-hook-form"
import { Button } from "../ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog"
import { Input } from "../ui/input"
import { Label } from "../ui/label"
import { ScrollArea } from "../ui/scroll-area"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select"
import { Switch } from "../ui/switch"

type DMXFixtureFormInput = Omit<
  DMXFixture,
  "id" | "stagePosition" | "channelCount"
>

const DEFAULT_CHANNEL: FixtureChannel = {
  label: "Ch1",
  offset: 0,
  type: "intensity",
  defaultValue: 0,
}

export function FixtureAdd() {
  const [savePreset, setSavePreset] = useState(false)
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false)
  const [selectedPreset, setSelectedPreset] = useState<string>()
  const { addDefinition: addPreset, lib: availablePresets } =
    useFixtureLibraryStore()
  const { addFixture } = useProjectStore()
  const projectFixtures = useProjectStoreShallow(
    (s) => s.project?.fixtures ?? [],
  )

  const {
    control,
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors, isValid },
  } = useForm<DMXFixtureFormInput>({
    defaultValues: {
      name: "",
      startChannel: 1,
      channels: [{ ...DEFAULT_CHANNEL }],
    },
  })

  const { fields, append, remove } = useFieldArray({
    control,
    name: "channels",
  })

  useEffect(() => {
    if (!selectedPreset || !availablePresets[selectedPreset]) return
    const preset = availablePresets[selectedPreset]

    reset({
      name: preset.name,
      channels: [...preset.channels],
    })
  }, [selectedPreset, availablePresets, reset])

  useEffect(() => {
    if (isAddDialogOpen) {
      const nextChannel = calculateNextChannel(projectFixtures)
      reset({
        name: "",
        startChannel: nextChannel,
        channels: [{ ...DEFAULT_CHANNEL }],
      })
      setSelectedPreset(undefined)
      setSavePreset(false)
    }
  }, [isAddDialogOpen, reset])

  const onSubmit: SubmitHandler<DMXFixtureFormInput> = ({
    name,
    startChannel,
    channels,
  }) => {
    const def = {
      channels,
      name: name.trim(),
      channelCount: channels.length,
    }
    addFixture({
      ...def,
      startChannel,
      stagePosition: { x: 50, y: 50 },
    })

    if (savePreset) {
      setSavePreset(false)
      addPreset(def)
    }
    setIsAddDialogOpen(false)
  }

  const [startChannel, channels] = watch(["startChannel", "channels"])

  return (
    <Dialog open={isAddDialogOpen} onOpenChange={setIsAddDialogOpen}>
      <DialogTrigger asChild>
        <Button size={"lg"} variant="secondary" className="m-4">
          <Plus className="h-4 w-4" />
          Add new Fixture
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={handleSubmit(onSubmit)}>
          <DialogHeader>
            <DialogTitle>Add New Fixture</DialogTitle>
            <DialogDescription>
              Configure a new DMX fixture for your project.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="name">Fixture Name</Label>
              <Input
                placeholder="Front Wash 1"
                {...register("name", { required: true })}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="fixture-type">Use preset</Label>
              <Select
                value={selectedPreset}
                onValueChange={(v) => setSelectedPreset(v)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(availablePresets).map(([id, def]) => (
                    <SelectItem key={id} value={id}>
                      {def.name} ({def.channelCount} ch)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="startChannel">Start Channel (1-512)</Label>
              <Input
                type="number"
                min={1}
                max={512}
                {...register("startChannel", {
                  valueAsNumber: true,
                  required: true,
                })}
              />
              <p className="text-xs text-muted-foreground">
                {`Will use channels ${startChannel} - ${startChannel + channels.length - 1}`}
              </p>
            </div>

            {/* Custom channel configuration */}
            <div className="grid gap-2">
              <div className="flex items-center justify-between">
                <Label>Channels</Label>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    append({
                      ...DEFAULT_CHANNEL,
                      label: `Ch${channels.length}`,
                      offset: channels.length,
                    })
                  }
                >
                  <Plus className="h-3 w-3 mr-1" />
                  Add
                </Button>
              </div>

              <ScrollArea className="border rounded-lg p-3 max-h-64">
                <div className="grid gap-3">
                  {fields.map((ch, idx) => (
                    <div key={`ch${idx}`} className="flex items-center gap-2">
                      <GripVertical className="h-4 w-4 text-muted-foreground shrink-0" />
                      <Input
                        {...register(`channels.${idx}.label`)}
                        placeholder="Channel name"
                        className="flex-1"
                      />
                      <Controller
                        control={control}
                        name={`channels.${idx}.type`}
                        render={({ field }) => (
                          <Select
                            onValueChange={field.onChange}
                            value={field.value}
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
                        )}
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-destructive hover:text-destructive shrink-0"
                        onClick={() => remove(ch.offset)}
                        disabled={channels.length <= 1}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </div>
          </div>
          <DialogFooter className="justify-between">
            <div className="flex items-center space-x-2">
              <Switch
                id="save-preset"
                checked={savePreset}
                onCheckedChange={setSavePreset}
              />
              <Label htmlFor="save-preset">Save as preset</Label>
            </div>
            <div className="flex gap-2 items-center">
              <DialogClose asChild>
                <Button type="reset" variant="outline">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" disabled={!isValid}>
                Add Fixture
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
