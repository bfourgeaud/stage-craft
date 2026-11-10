import { compressUniverse, decompressUniverse } from "@/lib/dmx-utils"
import { useDMXStore } from "@/lib/stores/dmx-store"
import {
  useProjectStore,
  useProjectStoreShallow,
} from "@/lib/stores/project-store"
import { DMXUniversePreset } from "@/lib/types"
import { cn } from "@/lib/utils"
import { confirm } from "@tauri-apps/plugin-dialog"
import { Save, TrashIcon, Upload } from "lucide-react"
import { ComponentProps, useEffect, useState } from "react"
import { Button } from "../ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog"
import { EditableText } from "../ui/editable-text"
import { Input } from "../ui/input"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemTitle,
} from "../ui/item"

export function LightPresets({ className, ...props }: ComponentProps<"div">) {
  const presets = useProjectStoreShallow((s) => s.project?.presets ?? [])
  const { removePreset, updatePreset } = useProjectStore()
  const { setUniverse, universe } = useDMXStore()

  const [selected, setSelected] = useState<string | null>(null)

  const handleDelete = (id: string) => async (e: React.MouseEvent) => {
    e.stopPropagation()

    const confirmation = await confirm(
      "Are you sure you want to delete this preset?",
      { title: "Deleting preset", kind: "warning" },
    )

    if (confirmation) removePreset(id)
  }

  const handleUpdate = (id: string) => async (e: React.MouseEvent) => {
    e.stopPropagation()

    const confirmation = await confirm(
      "Are you sure you want to replace this preset?",
      { title: "Replace preset", kind: "warning" },
    )

    if (confirmation) updatePreset(id, { universe: compressUniverse(universe) })
  }

  const handleSelect = (preset: DMXUniversePreset) => (e: React.MouseEvent) => {
    e.stopPropagation()
    setSelected(preset.id)

    const fullUniverse = decompressUniverse(preset.universe)
    setUniverse(fullUniverse)
  }

  return (
    <ItemGroup className={cn("p-1", className)} {...props}>
      {presets.map((preset) => (
        <Item
          key={preset.id}
          onClick={handleSelect(preset)}
          className={cn(
            "cursor-pointer hover:bg-muted",
            selected === preset.id && "bg-muted",
          )}
          size={"sm"}
        >
          <ItemContent>
            <ItemTitle>
              <EditableText
                value={preset.label}
                onSave={(newLabel) =>
                  updatePreset(preset.id, { label: newLabel })
                }
                className="line-clamp-1"
              />
            </ItemTitle>
          </ItemContent>
          <ItemActions className="opacity-0 transition-opacity group-hover/item:opacity-100">
            <TrashIcon
              className="size-4 hover:text-destructive/50"
              onClick={handleDelete(preset.id)}
            />
            <Upload className="size-4" onClick={handleUpdate(preset.id)} />
          </ItemActions>
        </Item>
      ))}
    </ItemGroup>
  )
}

export function AddPresetButton({
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, "onClick">) {
  const { addPreset } = useProjectStore()
  const { universe } = useDMXStore()
  const [isOpen, setIsOpen] = useState(false)

  const [name, setName] = useState<string>()

  const handleSavePreset = () => {
    addPreset({
      label: name ?? "New preset",
      universe: compressUniverse(universe),
    })
    setIsOpen(false)
  }

  useEffect(() => setName(undefined), [isOpen])

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>
        <Button {...props}>
          {children ?? (
            <>
              <Save className="h-4 w-4" />
              Save current lights
            </>
          )}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Set preset name</DialogTitle>
        </DialogHeader>
        <div>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Display name"
            onKeyDown={(e) => {
              if (e.key === "Enter" && name?.trim()) handleSavePreset()
            }}
          />
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant={"ghost"}>Cancel</Button>
          </DialogClose>
          <Button disabled={!name?.trim()} onClick={handleSavePreset}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
