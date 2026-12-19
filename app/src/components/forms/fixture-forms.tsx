import { DEFAULT_STAGE } from "@/lib/stage-measure"
import { CHANNEL_TYPES } from "@/lib/constants"
import { calculateNextChannel } from "@/lib/dmx-utils"
import { DEFAULT_BEAM_ANGLE } from "@/lib/fixture-channels"
import { fitsInUniverse, patchSchema, withPatch } from "@/lib/fixture-patch"
import { useFixtureLibraryStore } from "@/lib/stores/fixture-library-store"
import {
  useProjectStore,
  useProjectStoreShallow,
} from "@/lib/stores/project-store"
import {
  ChannelRange,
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
  Library,
  Lightbulb,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react"
import { useEffect, useState } from "react"
import {
  Control,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs"
import { FixtureLibraryForm } from "./fixture-library-form"
import { PatchFields } from "./fixture-patch-fields"

const channelSchema = z.object({
  label: z.string().min(1, "Le nom est requis"),
  type: z.enum(CHANNEL_TYPES.map(({ value }) => value)),
  // Not edited here, but kept with the channel while its type does not change.
  ranges: z.custom<ChannelRange[]>().optional(),
  defaultValue: z.number().optional(),
})

const groupSchema = z.object({
  type: z.literal("group"),
  label: z.string().min(1, "Le nom du groupe est requis"),
  instances: z.number().min(1),
  channels: z.array(channelSchema).min(1, "Le groupe ne peut pas être vide"),
})

const fixtureFormSchema = patchSchema.extend({
  layout: z.object({
    type: z.enum(["line", "grid", "circle"]),
    spacing: z.number(),
  }),
  channels: z
    .array(z.discriminatedUnion("type", [groupSchema, channelSchema]))
    .min(1, "Ajoutez au moins un canal ou un groupe"),
})

type FixtureFormValues = z.infer<typeof fixtureFormSchema>

const defaultValues: FixtureFormValues = {
  name: "",
  startChannel: 1,
  beamAngle: DEFAULT_BEAM_ANGLE,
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
  const [isOpen, setIsOpen] = useState(false)
  const addFixture = useProjectStore((s) => s.addFixture)
  const fixtures = useProjectStoreShallow((s) => s.project?.fixtures ?? [])

  const add = (fixture: Omit<DMXFixture, "id">) => {
    addFixture(fixture)
    setIsOpen(false)
  }

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>
        <Button variant="secondary" className="mx-3 mb-3">
          <Plus className="h-4 w-4" />
          Add new Fixture
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Add New Fixture</DialogTitle>
          <DialogDescription>
            Choose it in the library, where its channels are already described,
            or describe it yourself.
          </DialogDescription>
        </DialogHeader>
        {/* Closed, the dialog unmounts both forms: they start afresh. */}
        <Tabs defaultValue="library" className="gap-4">
          <TabsList>
            <TabsTrigger value="library">
              <Library />
              Library
            </TabsTrigger>
            <TabsTrigger value="custom">
              <Pencil />
              Custom
            </TabsTrigger>
          </TabsList>
          <TabsContent value="library">
            <FixtureLibraryForm fixtures={fixtures} onAdd={add} />
          </TabsContent>
          <TabsContent value="custom">
            <FixtureCustomForm fixtures={fixtures} onAdd={add} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}

/** For a fixture that is not in the library: its channels, one by one. */
function FixtureCustomForm({
  fixtures,
  onAdd,
}: {
  fixtures: DMXFixture[]
  onAdd: (fixture: Omit<DMXFixture, "id">) => void
}) {
  const [savePreset, setSavePreset] = useState(false)
  const addPreset = useFixtureLibraryStore((s) => s.addDefinition)
  const form = useForm({
    resolver: zodResolver(fixtureFormSchema),
    defaultValues: {
      ...defaultValues,
      startChannel: calculateNextChannel(fixtures),
    },
  })
  const stack = useStack(form.control)

  const onSubmit: SubmitHandler<FixtureFormValues> = ({ layout, ...data }) => {
    const definition = {
      name: data.name,
      layout,
      ...transformer(data.channels),
      physical: { beamAngle: data.beamAngle },
    }
    if (!fitsInUniverse(data.startChannel, definition.channelCount)) return
    if (savePreset) void addPreset(definition)
    onAdd(
      withPatch(
        definition,
        data,
        fixtures,
        useProjectStore.getState().project?.stage ?? DEFAULT_STAGE,
      ),
    )
  }

  return (
    <FormProvider {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-4">
        <PatchFields
          channels={stack.channels}
          channelCount={stack.channelCount}
          fixtures={fixtures}
        />

        <div className="grid gap-2">
          <Label>Layout</Label>
          <FixtureLayoutField />
        </div>
        <FixtureStackEditor />
        <DialogFooter className="sm:justify-between">
          <SavePresetSwitch checked={savePreset} onChange={setSavePreset} />
          <div className="flex items-center gap-2">
            <DialogClose asChild>
              <Button type="button" variant="outline">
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
  )
}

function SavePresetSwitch({
  checked,
  onChange,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <div className="flex items-center space-x-2">
      <Switch id="save-preset" checked={checked} onCheckedChange={onChange} />
      <Label htmlFor="save-preset">Save to my models</Label>
    </div>
  )
}

/** The channels being edited, as they will be saved. */
const useStack = (control: Control<FixtureFormValues>) =>
  transformer(useWatch({ control, name: "channels" }))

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
  const { control, register, setValue } = useFormContext<FixtureFormValues>()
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
              onValueChange={(type) => {
                onChange(type)
                // They described the previous type.
                setValue(
                  `${name}.ranges` as FieldPath<FixtureFormValues>,
                  undefined,
                )
                setValue(
                  `${name}.defaultValue` as FieldPath<FixtureFormValues>,
                  undefined,
                )
              }}
              value={value as FixtureChannel["type"]}
            >
              <SelectTrigger className="h-8 w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CHANNEL_TYPES.filter(
                  (t) => !t.libraryOnly || t.value === value,
                ).map((t) => (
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

const transformer = (
  groups: FixtureFormValues["channels"],
  startIdx = 0,
): { channels: DMXFixture["channels"]; channelCount: number } => {
  let currentOffset = startIdx

  const channels = groups.reduce((acc: DMXFixture["channels"], item) => {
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

type FormChannel = z.infer<typeof channelSchema>

const UNUSED = { type: "empty" as const, label: "Not used" }

const fixtureToFormValues = (fixture: DMXFixture): FixtureFormValues => {
  let next = 0
  // Older projects left the unused channels out: they come back in their
  // place, or the channels after them would move.
  const withGaps = (channels: FixtureChannel[]): FormChannel[] =>
    channels.flatMap(({ offset, label, type, ranges, defaultValue }) => {
      const gap = Array.from({ length: Math.max(0, offset - next) }, () => ({
        ...UNUSED,
      }))
      next = offset + 1
      return [...gap, { label, type, ranges, defaultValue }]
    })

  return {
    name: fixture.name,
    startChannel: fixture.startChannel,
    beamAngle: fixture.physical?.beamAngle ?? DEFAULT_BEAM_ANGLE,
    layout: fixture.layout || { type: "line", spacing: 2 },
    channels: [
      ...fixture.channels.flatMap((item): FixtureFormValues["channels"] =>
        item.type === "group"
          ? [
              {
                type: "group" as const,
                label: item.label,
                instances: item.instances || 1,
                channels: withGaps(item.channels),
              },
            ]
          : withGaps([item]),
      ),
      ...Array.from(
        { length: Math.max(0, fixture.channelCount - next) },
        () => ({
          ...UNUSED,
        }),
      ),
    ],
  }
}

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
  const addPreset = useFixtureLibraryStore((s) => s.addDefinition)
  const updateFixture = useProjectStore((s) => s.updateFixture)
  const otherFixtures = useProjectStoreShallow((s) =>
    (s.project?.fixtures ?? []).filter(({ id }) => id !== fixture.id),
  )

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

  // Its channels are those of the library, described value by value.
  const isFromLibrary = fixture.source !== undefined
  const edited = useStack(form.control)
  const stack = isFromLibrary ? fixture : edited

  const onSubmit: SubmitHandler<FixtureFormValues> = (data) => {
    const { name, startChannel, beamAngle, layout, channels } = data
    if (!fitsInUniverse(startChannel, stack.channelCount)) return
    const definition = {
      name,
      layout,
      ...transformer(channels),
      physical: { ...fixture.physical, beamAngle },
    }
    updateFixture(
      fixture.id,
      isFromLibrary
        ? { name, startChannel, physical: definition.physical }
        : { ...definition, startChannel },
    )
    if (savePreset && !isFromLibrary) void addPreset(definition)
    setIsOpen(false)
  }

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
              <PatchFields
                channels={stack.channels}
                channelCount={stack.channelCount}
                fixtures={otherFixtures}
              />

              {fixture.source ? (
                <p className="text-xs text-muted-foreground">
                  Channels from the Open Fixture Library, mode{" "}
                  {fixture.source.mode}. To change the mode, add the fixture
                  again.
                </p>
              ) : (
                <>
                  <div className="grid gap-2">
                    <Label>Layout</Label>
                    <FixtureLayoutField />
                  </div>
                  <FixtureStackEditor />
                </>
              )}
            </div>
            <DialogFooter className="justify-between">
              {isFromLibrary ? (
                <span />
              ) : (
                <SavePresetSwitch
                  checked={savePreset}
                  onChange={setSavePreset}
                />
              )}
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
