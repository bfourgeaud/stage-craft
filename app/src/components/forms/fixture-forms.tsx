import { CHANNEL_TYPES } from "@/lib/constants"
import { calculateNextChannel } from "@/lib/dmx-utils"
import { useFixtureLibraryStore } from "@/lib/stores/fixture-library-store"
import {
  useProjectStore,
  useProjectStoreShallow,
} from "@/lib/stores/project-store"
import {
  DMXFixture,
  FixtureChannel,
  FixtureChannelGroup,
  FixtureLayoutType,
  LAYOUT_TYPES,
} from "@/lib/types"
import { zodResolver } from "@hookform/resolvers/zod"
import {
  CircleDotDashedIcon,
  EllipsisIcon,
  GripIcon,
  Layers,
  Lightbulb,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react"
import { useEffect, useState } from "react"
import {
  Controller,
  FieldPath,
  FormProvider,
  SubmitHandler,
  useFieldArray,
  useForm,
  useFormContext,
  useWatch,
} from "react-hook-form"
import { v4 as uuid } from "uuid"
import { z } from "zod"
import { Button } from "../ui/button"
import { ButtonGroup } from "../ui/button-group"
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
import { Field, FieldContent, FieldLabel } from "../ui/field"
import { Input } from "../ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "../ui/input-group"
import { Label } from "../ui/label"
import { InputGroupNumberInput } from "../ui/number-input"
import { RadioGroup, RadioGroupItem } from "../ui/radio-group"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select"
import { Switch } from "../ui/switch"

const channelSchema = z.object({
  label: z.string().min(1, "Le nom est requis"),
  type: z.enum(CHANNEL_TYPES.map(({ value }) => value)),
})

const groupSchema = z.object({
  type: z.literal("group"),
  label: z.string().min(1, "Le nom du groupe est requis"),
  instances: z.number().min(1).default(1),
  channels: z.array(channelSchema).min(1, "Le groupe ne peut pas être vide"),
})

const fixtureFormSchema = z.object({
  name: z.string().min(1, "Le nom est requis"),
  startChannel: z.number().min(1).max(512),
  layout: z.object({
    type: z.enum(["line", "grid", "circle"]),
    spacing: z.number().default(2),
  }),
  channels: z
    .array(z.discriminatedUnion("type", [groupSchema, channelSchema]))
    .min(1, "Ajoutez au moins un canal ou un groupe"),
})

type FixtureFormValues = z.infer<typeof fixtureFormSchema>

const defaultValues: FixtureFormValues = {
  name: "",
  startChannel: 1,
  layout: {
    type: "line",
    spacing: 2,
  },
  channels: [
    {
      type: "intensity",
      label: "Intensity",
    },
  ],
}

export function FixtureAddNew() {
  const [savePreset, setSavePreset] = useState(false)
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false)
  const [selectedPreset, setSelectedPreset] = useState<string>()
  const { addDefinition: addPreset, lib: availablePresets } =
    useFixtureLibraryStore()
  const { addFixture } = useProjectStore()
  const projectFixtures = useProjectStoreShallow(
    (s) => s.project?.fixtures ?? [],
  )

  const form = useForm({
    resolver: zodResolver(fixtureFormSchema),
    defaultValues: defaultValues,
  })

  const { setValue, reset } = form

  useEffect(() => {
    if (!selectedPreset || !availablePresets[selectedPreset]) return
    const preset = availablePresets[selectedPreset]
    setValue("name", preset.name)
    setValue("layout", preset.layout)
    setValue("channels", preset.channels)
  }, [selectedPreset, availablePresets, setValue])

  useEffect(() => {
    if (isAddDialogOpen) {
      const nextChannel = calculateNextChannel(projectFixtures)
      reset({ ...defaultValues, startChannel: nextChannel })
      setSelectedPreset(undefined)
      setSavePreset(false)
    }
    // Only when the dialog opens: a fixture added meanwhile must not reset
    // what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAddDialogOpen, reset])

  const onSubmit: SubmitHandler<FixtureFormValues> = (data) => {
    const values = transformStackToFixture(data)
    addFixture(values)

    if (savePreset) addPreset(values)
    setIsAddDialogOpen(false)
  }

  const startChannel = useWatch({ control: form.control, name: "startChannel" })

  const nbChannels = useWatch({
    control: form.control,
    name: "channels",
    compute: (channels) =>
      channels.reduce(
        (acc, item) => acc + (item.type === "group" ? item.channels.length : 1),
        0,
      ),
  })

  return (
    <Dialog open={isAddDialogOpen} onOpenChange={setIsAddDialogOpen}>
      <DialogTrigger asChild>
        <Button variant="secondary" className="mx-3 mb-3">
          <Plus className="h-4 w-4" />
          Add new Fixture
        </Button>
      </DialogTrigger>
      <DialogContent>
        <FormProvider {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)}>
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
                  {...form.register("name", { required: true })}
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
                  {...form.register("startChannel", {
                    valueAsNumber: true,
                    required: true,
                  })}
                />
                <p className="text-xs text-muted-foreground">
                  {`Will use channels ${startChannel} - ${startChannel + nbChannels - 1}`}
                </p>
              </div>

              <div className="grid gap-2">
                <Label>Layout</Label>
                <FixtureLayoutField />
              </div>

              {/* Custom channel configuration */}
              <FixtureStackEditor />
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
              <div className="flex items-center gap-2">
                <DialogClose asChild>
                  <Button type="reset" variant="outline">
                    Cancel
                  </Button>
                </DialogClose>
                <Button type="submit" disabled={!form.formState.isValid}>
                  Add Fixture
                </Button>
              </div>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  )
}

const getLayouytIcon = (type: FixtureLayoutType) => {
  switch (type) {
    case "line":
      return EllipsisIcon
    case "grid":
      return GripIcon
    case "circle":
      return CircleDotDashedIcon
  }
}

function FixtureLayoutField() {
  const { control } = useFormContext<FixtureFormValues>()
  return (
    <Controller
      control={control}
      name="layout.type"
      render={({ field }) => (
        <RadioGroup
          value={field.value}
          onValueChange={(v) => field.onChange(v)}
          className="flex max-w-sm items-center gap-2"
        >
          {LAYOUT_TYPES.map((t) => {
            const Icon = getLayouytIcon(t)
            return (
              <FieldLabel htmlFor={t}>
                <Field orientation="horizontal">
                  <FieldContent className="items-center">
                    <Icon />
                  </FieldContent>
                  <RadioGroupItem value={t} id={t} className="hidden" />
                </Field>
              </FieldLabel>
            )
          })}
        </RadioGroup>
      )}
    />
  )
}

function GroupEditor({
  groupIdx,
  onRemove,
}: {
  groupIdx: number
  onRemove: () => void
}) {
  const { control } = useFormContext<FixtureFormValues>()
  const { fields, append, remove } = useFieldArray({
    control,
    name: `channels.${groupIdx}.channels`,
  })
  return (
    <div className="grid gap-2">
      <ButtonGroup className="w-full">
        <ButtonGroup className="grow">
          <InputGroup>
            <InputGroupAddon align={"inline-start"}>
              <Layers />
            </InputGroupAddon>
            <Controller
              name={`channels.${groupIdx}.label`}
              control={control}
              render={({ field }) => (
                <InputGroupInput {...field} placeholder="Group Label" />
              )}
            />
            {/* <Separator orientation="vertical" className="mx-2" /> */}
            <InputGroupText>
              <Lightbulb />
            </InputGroupText>
            <Controller
              name={`channels.${groupIdx}.instances`}
              control={control}
              render={({ field }) => (
                <InputGroupNumberInput
                  {...field}
                  min={0}
                  placeholder="instances"
                  className="w-12 flex-none [appearance:textfield] text-center [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
              )}
            />
          </InputGroup>
          <Button
            size="icon"
            variant="outline"
            onClick={() => append({ label: "New Channel", type: "intensity" })}
          >
            <Plus />
          </Button>
          {/* <Button
            size="icon"
            variant="outline"
            onClick={() => append({ label: "UNUSED", type: "empty" })}
          >
            <FastForward />
          </Button> */}
        </ButtonGroup>
        <ButtonGroup>
          <Button size="icon" variant="ghost" onClick={onRemove}>
            <Trash2 />
          </Button>
        </ButtonGroup>
      </ButtonGroup>

      {/* Liste des canaux à l'intérieur de ce bloc */}
      <div className="ml-2 grid gap-2 border-l-2 border-muted pl-2">
        {fields.map((_, channelIdx) => (
          <ChannelEditor
            key={`${groupIdx}.${channelIdx}`}
            name={`channels.${groupIdx}.channels.${channelIdx}`}
            onRemove={() => remove(channelIdx)}
          />
        ))}
      </div>
    </div>
  )
}

function FixtureStackEditor() {
  const { control } = useFormContext<FixtureFormValues>()
  const {
    fields: groups,
    append,
    remove,
  } = useFieldArray({
    control,
    name: "channels",
  })

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between">
        <Label>Channels</Label>
        <ButtonGroup>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              append({
                type: "intensity",
                label: "Intensity",
              })
            }
          >
            <Plus />
            Add
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              append({
                type: "group",
                label: "",
                instances: 1,
                channels: [],
              })
            }
          >
            <Layers />
            Group
          </Button>
          {/* <Button
            variant="outline"
            size="sm"
            onClick={() => append({ label: "UNUSED", type: "empty" })}
          >
            <FastForward />
            Skip
          </Button> */}
        </ButtonGroup>
      </div>
      <div className="grid custom-scrollbar h-full max-h-75 gap-2 overflow-auto">
        {groups.map((group, groupIdx) =>
          group.type === "group" ? (
            <GroupEditor
              key={groupIdx}
              groupIdx={groupIdx}
              onRemove={() => remove(groupIdx)}
            />
          ) : (
            <ChannelEditor
              key={groupIdx}
              name={`channels.${groupIdx}`}
              onRemove={() => remove(groupIdx)}
            />
          ),
        )}
      </div>
    </div>
  )
}

function ChannelEditor({
  name,
  onRemove,
}: {
  name: FieldPath<FixtureFormValues>
  onRemove: () => void
}) {
  const { control, register } = useFormContext<FixtureFormValues>()
  return (
    <div className="flex items-center gap-2">
      <div className="flex flex-1 items-center gap-2">
        <Input
          {...register(`${name}.label` as FieldPath<FixtureFormValues>)}
          placeholder="Nom du canal (ex: Red)"
        />

        <Controller
          control={control}
          name={`${name}.type` as FieldPath<FixtureFormValues>}
          render={({ field: { onChange, value } }) => (
            <Select
              onValueChange={onChange}
              value={value as FixtureChannel["type"]}
            >
              <SelectTrigger className="h-8 w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CHANNEL_TYPES.map((t) => (
                  <SelectItem key={t.value} value={t.value}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
      </div>

      <Button variant="ghost" size="icon" onClick={onRemove}>
        <Trash2 className="h-3 w-3" />
      </Button>
    </div>
  )
}

const transformStackToFixture = ({ channels, ...data }: FixtureFormValues) => ({
  ...data,
  ...transformer(channels),
})

const transformer = (
  groups: FixtureFormValues["channels"],
  startIdx = 0,
): { channels: DMXFixture["channels"]; channelCount: number } => {
  let currentOffset = startIdx

  const channels = groups.reduce((acc: DMXFixture["channels"], item) => {
    if (item.type === "empty") {
      currentOffset++
      return acc
    }

    switch (item.type) {
      case "group": {
        const { channels, ...data } = item
        const { channels: groupChannels, channelCount: nextOffset } =
          transformer(channels, currentOffset)
        currentOffset = nextOffset
        return [
          ...acc,
          {
            id: uuid(),
            ...data,
            channels: groupChannels,
          } as FixtureChannelGroup,
        ]
      }
      default: {
        const channel = { ...item, offset: currentOffset }
        currentOffset++
        return [...acc, channel as FixtureChannel]
      }
    }
  }, [])

  return { channels, channelCount: currentOffset }
}

const fixtureToFormValues = (fixture: DMXFixture): FixtureFormValues => ({
  name: fixture.name,
  startChannel: fixture.startChannel,
  layout: fixture.layout || { type: "line", spacing: 2 },
  channels: fixture.channels.map((item) => {
    if (item.type === "group") {
      return {
        type: "group" as const,
        label: item.label,
        instances: item.instances || 1,
        channels: item.channels.map((c) => ({
          label: c.label,
          type: c.type,
        })),
      }
    } else {
      return {
        type: item.type,
        label: item.label,
      }
    }
  }),
})

export function FixtureEditDialog({
  fixture,
  trigger,
  open: controlledOpen,
  onOpenChange: setControlledOpen,
}: {
  fixture: DMXFixture
  trigger?: React.ReactNode
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const isOpen =
    controlledOpen !== undefined ? controlledOpen : uncontrolledOpen
  const setIsOpen =
    setControlledOpen !== undefined ? setControlledOpen : setUncontrolledOpen

  const [savePreset, setSavePreset] = useState(false)
  const { addDefinition: addPreset } = useFixtureLibraryStore()
  const { updateFixture } = useProjectStore()

  const form = useForm({
    resolver: zodResolver(fixtureFormSchema),
    defaultValues: fixtureToFormValues(fixture),
  })

  const { reset } = form

  useEffect(() => {
    if (isOpen) {
      reset(fixtureToFormValues(fixture))
      setSavePreset(false)
    }
  }, [isOpen, fixture, reset])

  const onSubmit: SubmitHandler<FixtureFormValues> = (data) => {
    const values = transformStackToFixture(data)
    updateFixture(fixture.id, values)

    if (savePreset) {
      addPreset(values)
    }
    setIsOpen(false)
  }

  const startChannel = useWatch({ control: form.control, name: "startChannel" })

  const nbChannels = useWatch({
    control: form.control,
    name: "channels",
    compute: (channels) =>
      channels.reduce(
        (acc, item) => acc + (item.type === "group" ? item.channels.length : 1),
        0,
      ),
  })

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      {trigger !== undefined ? (
        <DialogTrigger asChild>{trigger}</DialogTrigger>
      ) : (
        <DialogTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            title="Edit fixture"
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        </DialogTrigger>
      )}
      <DialogContent>
        <FormProvider {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)}>
            <DialogHeader>
              <DialogTitle>Edit Fixture</DialogTitle>
              <DialogDescription>
                Modify configuration for {fixture.name}.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <div className="grid gap-2">
                <Label htmlFor="name">Fixture Name</Label>
                <Input
                  placeholder="Front Wash 1"
                  {...form.register("name", { required: true })}
                />
              </div>

              <div className="grid gap-2">
                <Label htmlFor="startChannel">Start Channel (1-512)</Label>
                <Input
                  type="number"
                  min={1}
                  max={512}
                  {...form.register("startChannel", {
                    valueAsNumber: true,
                    required: true,
                  })}
                />
                <p className="text-xs text-muted-foreground">
                  {`Will use channels ${startChannel} - ${startChannel + nbChannels - 1}`}
                </p>
              </div>

              <div className="grid gap-2">
                <Label>Layout</Label>
                <FixtureLayoutField />
              </div>

              {/* Custom channel configuration */}
              <FixtureStackEditor />
            </div>
            <DialogFooter className="justify-between">
              <div className="flex items-center space-x-2">
                <Switch
                  id={`save-preset-edit-${fixture.id}`}
                  checked={savePreset}
                  onCheckedChange={setSavePreset}
                />
                <Label htmlFor={`save-preset-edit-${fixture.id}`}>
                  Save as preset
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <DialogClose asChild>
                  <Button type="reset" variant="outline">
                    Cancel
                  </Button>
                </DialogClose>
                <Button type="submit" disabled={!form.formState.isValid}>
                  Save Changes
                </Button>
              </div>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  )
}
