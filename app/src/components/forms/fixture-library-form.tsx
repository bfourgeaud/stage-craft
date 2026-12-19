import { DEFAULT_STAGE } from "@/lib/stage-measure"
import { useProjectStore } from "@/lib/stores/project-store"
import { calculateNextChannel } from "@/lib/dmx-utils"
import { flatChannels } from "@/lib/fixture-channels"
import {
  fitsInUniverse,
  patchSchema,
  withPatch,
  type PatchValues,
} from "@/lib/fixture-patch"
import { CHANNEL_TYPES } from "@/lib/constants"
import {
  libraryModes,
  loadLibrary,
  readLibraryFile,
  searchLibrary,
  type FixtureLibrary,
  type LibraryEntry,
  type LibraryMode,
} from "@/lib/ofl/library"
import { useFixtureLibraryStore } from "@/lib/stores/fixture-library-store"
import { errorMessage } from "@/lib/stores/notification-store"
import type { DMXFixture, FixtureDefinition } from "@/lib/types"
import { cn } from "@/lib/utils"
import { zodResolver } from "@hookform/resolvers/zod"
import { FileUp, Search, Trash2 } from "lucide-react"
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import { FormProvider, useForm } from "react-hook-form"
import { Button } from "../ui/button"
import { DialogClose, DialogFooter } from "../ui/dialog"
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group"
import { Label } from "../ui/label"
import { ScrollArea } from "../ui/scroll-area"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select"
import { PatchFields } from "./fixture-patch-fields"

const MAX_SHOWN = 80

/** A model to choose: one of the user or built in, or one of the library. */
type Model =
  | { source: "own"; id: string; definition: FixtureDefinition }
  | { source: "library"; entry: LibraryEntry }

const modelId = (model: Model) =>
  model.source === "own" ? model.id : model.entry.key

const modesOf = (model: Model): LibraryMode[] =>
  model.source === "own"
    ? [{ name: "", definition: model.definition }]
    : libraryModes(model.entry)

/** Adds a fixture from a ready-made definition. */
export function FixtureLibraryForm({
  fixtures,
  onAdd,
}: {
  fixtures: DMXFixture[]
  onAdd: (fixture: Omit<DMXFixture, "id">) => void
}) {
  const own = useFixtureLibraryStore((s) => s.lib)
  const removeDefinition = useFixtureLibraryStore((s) => s.removeDefinition)
  const [library, setLibrary] = useState<FixtureLibrary | null>(null)
  const [imported, setImported] = useState<LibraryEntry[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const [model, setModel] = useState<Model | null>(null)
  const [modeIndex, setModeIndex] = useState(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const search = useDeferredValue(query)

  useEffect(() => {
    loadLibrary()
      .then(setLibrary)
      .catch((error: unknown) => setProblem(errorMessage(error)))
  }, [])

  const ownModels = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/)
    return Object.entries(own)
      .filter(([, { name, manufacturer }]) => {
        const text = `${manufacturer ?? "My models"} ${name}`.toLowerCase()
        return words.every((word) => text.includes(word))
      })
      .map(([id, definition]): Model => ({ source: "own", id, definition }))
  }, [own, search])
  const found = useMemo(
    () => searchLibrary([...imported, ...(library?.entries ?? [])], search),
    [imported, library, search],
  )
  const models: Model[] = [
    ...ownModels,
    ...found
      .slice(0, MAX_SHOWN)
      .map((entry): Model => ({ source: "library", entry })),
  ]

  const modes = useMemo(() => (model ? modesOf(model) : []), [model])
  const definition = modes[modeIndex]?.definition

  const form = useForm<PatchValues>({
    resolver: zodResolver(patchSchema),
    defaultValues: { name: "", startChannel: 1, beamAngle: 25 },
  })

  const prepare = ({ definition }: LibraryMode, name: string) =>
    form.reset({
      name,
      startChannel: calculateNextChannel(fixtures, definition.channelCount),
      beamAngle: definition.physical?.beamAngle ?? 25,
    })

  const choose = (next: Model) => {
    setProblem(null)
    try {
      const [first] = modesOf(next)
      setModel(next)
      setModeIndex(0)
      prepare(first, first.definition.name)
    } catch (error) {
      console.error("Fixture of the library not readable:", error)
      setModel(null)
      setProblem("This fixture could not be read.")
    }
  }

  const importFile = async (file: File) => {
    setProblem(null)
    try {
      const entry = readLibraryFile(await file.text(), file.name)
      setImported((entries) => [entry, ...entries])
      setQuery("")
      choose({ source: "library", entry })
    } catch (error) {
      setProblem(errorMessage(error))
    }
  }

  const onSubmit = form.handleSubmit((values) => {
    if (
      definition &&
      fitsInUniverse(values.startChannel, definition.channelCount)
    ) {
      onAdd(
        withPatch(
          definition,
          values,
          fixtures,
          useProjectStore.getState().project?.stage ?? DEFAULT_STAGE,
        ),
      )
    }
  })

  return (
    <FormProvider {...form}>
      <form onSubmit={onSubmit} className="grid gap-4">
        <div className="grid h-96 grid-cols-2 gap-4">
          <div className="flex min-h-0 flex-col gap-2">
            <InputGroup>
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Brand or model"
                aria-label="Search a fixture"
              />
            </InputGroup>
            <ScrollArea className="min-h-0 flex-1 rounded-md border">
              <div className="p-1">
                {models.map((item) => (
                  <ModelRow
                    key={`${item.source}-${modelId(item)}`}
                    model={item}
                    isSelected={
                      model?.source === item.source &&
                      modelId(model) === modelId(item)
                    }
                    onSelect={() => choose(item)}
                    onRemove={() => {
                      if (item.source !== "own") return
                      void removeDefinition(item.id)
                      setModel(null)
                    }}
                  />
                ))}
                {found.length > MAX_SHOWN && (
                  <p className="p-2 text-xs text-muted-foreground">
                    {found.length - MAX_SHOWN} more: type a brand or a model.
                  </p>
                )}
                {models.length === 0 && (
                  <p className="p-2 text-xs text-muted-foreground">
                    No fixture found. Describe it yourself in the Custom tab.
                  </p>
                )}
              </div>
            </ScrollArea>
          </div>

          {definition ? (
            <div className="flex min-h-0 flex-col gap-3">
              {modes.length > 1 && (
                <div className="grid gap-2">
                  <Label htmlFor="fixture-mode">
                    Mode (as set on the fixture)
                  </Label>
                  <Select
                    value={String(modeIndex)}
                    onValueChange={(value) => {
                      setModeIndex(Number(value))
                      prepare(modes[Number(value)], form.getValues("name"))
                    }}
                  >
                    <SelectTrigger id="fixture-mode" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {modes.map(({ name, definition }, index) => (
                        <SelectItem key={name} value={String(index)}>
                          {name} ({definition.channelCount} ch)
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <PatchFields
                channels={definition.channels}
                channelCount={definition.channelCount}
                fixtures={fixtures}
              />
              <ChannelList definition={definition} />
            </div>
          ) : (
            <p className="m-auto text-sm text-muted-foreground">
              Choose a fixture in the list
            </p>
          )}
        </div>

        {problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}

        <DialogFooter className="items-center sm:justify-between">
          <div className="text-xs text-muted-foreground">
            Fixtures from the Open Fixture Library (open-fixture-library.org)
            {library && `, copy of ${library.date}`}
            <input
              ref={fileInput}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                // The same file can be chosen again after a problem.
                e.target.value = ""
                if (file) void importFile(file)
              }}
            />
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto px-0 py-0 text-xs"
              onClick={() => fileInput.current?.click()}
            >
              <FileUp />
              Import a newer one from a file
            </Button>
          </div>
          <div className="flex gap-2">
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={!definition}>
              Add Fixture
            </Button>
          </div>
        </DialogFooter>
      </form>
    </FormProvider>
  )
}

function ModelRow({
  model,
  isSelected,
  onSelect,
  onRemove,
}: {
  model: Model
  isSelected: boolean
  onSelect: () => void
  onRemove: () => void
}) {
  const { name, detail } =
    model.source === "own"
      ? {
          name: model.definition.name,
          detail: `${model.definition.manufacturer ?? "My models"} · ${model.definition.channelCount} ch`,
        }
      : {
          name: model.entry.name,
          detail: [model.entry.manufacturer, ...model.entry.categories].join(
            " · ",
          ),
        }
  return (
    <div
      className={cn(
        "group flex items-center rounded-md",
        isSelected ? "bg-primary/10 text-primary" : "hover:bg-muted",
      )}
    >
      <button
        type="button"
        aria-pressed={isSelected}
        className="min-w-0 flex-1 px-2 py-1.5 text-left"
        onClick={onSelect}
      >
        <span className="block truncate text-sm font-medium">{name}</span>
        <span className="block truncate text-[11px] text-muted-foreground">
          {detail}
        </span>
      </button>
      {model.source === "own" && !model.definition.isBuiltIn && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          aria-label={`Remove ${name} from my models`}
          title="Remove from my models"
          onClick={onRemove}
        >
          <Trash2 className="size-3.5" />
        </Button>
      )}
    </div>
  )
}

const TYPE_COLORS = Object.fromEntries(
  CHANNEL_TYPES.map(({ value, color }) => [value, color]),
)

/** To check the model against the manual before adding it. */
function ChannelList({ definition }: { definition: FixtureDefinition }) {
  const channels = flatChannels(definition.channels).sort(
    (a, b) => a.offset - b.offset,
  )
  return (
    <ScrollArea className="min-h-0 flex-1 rounded-md border">
      <ol className="p-2 text-xs">
        {channels.map(({ offset, label, type }) => (
          <li key={offset} className="flex items-center gap-2 py-0.5">
            <span className="w-6 text-right text-muted-foreground tabular-nums">
              {offset + 1}
            </span>
            <span
              className={cn("size-2 shrink-0 rounded-full", TYPE_COLORS[type])}
            />
            <span className="truncate">{label}</span>
          </li>
        ))}
      </ol>
    </ScrollArea>
  )
}
