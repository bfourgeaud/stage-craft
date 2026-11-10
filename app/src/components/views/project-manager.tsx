import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useProjectStore } from "@/lib/stores/project-store"
import {
  FolderOpen,
  PackageOpen,
  PackagePlus,
  Plus,
  Save,
  Trash2,
  Upload,
} from "lucide-react"
import { useState } from "react"

interface ProjectManagerProps {
  onProjectLoaded: () => void
}

export function ProjectManager({ onProjectLoaded }: ProjectManagerProps) {
  const {
    project,
    isDirty,
    open,
    save,
    create,
    setProject,
    exportPack,
    importPack,
  } = useProjectStore()

  const [newProjectName, setNewProjectName] = useState("")
  const [newProjectDescription, setNewProjectDescription] = useState("")
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false)

  const handleCreateProject = () => {
    if (!newProjectName.trim()) return

    create(newProjectName.trim(), newProjectDescription.trim())
    setNewProjectName("")
    setNewProjectDescription("")
    setIsCreateDialogOpen(false)
    onProjectLoaded()
  }

  const handleOpenProject = async () => {
    try {
      if (await open()) {
        onProjectLoaded()
      }
    } catch (error) {
      console.error("Failed to open project:", error)
    }
  }

  const handleImportPack = async () => {
    if (await importPack()) {
      onProjectLoaded()
    }
  }

  return (
    <div className="h-full overflow-auto p-6">
      <div className="mx-auto max-w-4xl">
        <div className="mb-8">
          <h2 className="text-2xl font-bold text-foreground">
            Project Manager
          </h2>
          <p className="mt-1 text-muted-foreground">
            Create, load, or manage your theatre production projects
          </p>
        </div>

        {/* Current Project */}
        {project && (
          <Card className="mb-6 border-primary/20">
            <CardHeader>
              <div className="flex items-start justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <FolderOpen className="h-5 w-5 text-primary" />
                    {project.name}
                    {isDirty && (
                      <span className="text-sm text-muted-foreground">
                        (unsaved)
                      </span>
                    )}
                  </CardTitle>
                  <CardDescription className="mt-1">
                    {project.description || "No description"}
                  </CardDescription>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={save}>
                    <Save className="mr-2 h-4 w-4" />
                    Save
                  </Button>
                  <Button variant="outline" size="sm" onClick={exportPack}>
                    <PackagePlus className="mr-2 h-4 w-4" />
                    Export Pack
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => setProject(null)}
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    Close
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-3 gap-4 text-sm">
                <div className="rounded-lg bg-muted/50 p-3">
                  <p className="text-muted-foreground">Fixtures</p>
                  <p className="text-2xl font-bold">
                    {project.fixtures.length}
                  </p>
                </div>
                <div className="rounded-lg bg-muted/50 p-3">
                  <p className="text-muted-foreground">Scenes</p>
                  <p className="text-2xl font-bold">{project.scenes.length}</p>
                </div>
                <div className="rounded-lg bg-muted/50 p-3">
                  <p className="text-muted-foreground">Media Assets</p>
                  <p className="text-2xl font-bold">
                    {project.mediaAssets.length}
                  </p>
                </div>
              </div>
              <p className="mt-4 text-xs text-muted-foreground">
                Last updated: {new Date(project.updatedAt).toLocaleString()}
              </p>
            </CardContent>
          </Card>
        )}

        {/* Actions */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {/* Create New Project */}
          <Dialog
            open={isCreateDialogOpen}
            onOpenChange={setIsCreateDialogOpen}
          >
            <DialogTrigger asChild>
              <Card className="group cursor-pointer transition-colors hover:border-primary/50">
                <CardContent className="flex min-h-45 flex-col items-center justify-center p-6 text-center">
                  <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 transition-colors group-hover:bg-primary/20">
                    <Plus className="h-6 w-6 text-primary" />
                  </div>
                  <h3 className="font-semibold text-foreground">
                    Create New Project
                  </h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Start a fresh production
                  </p>
                </CardContent>
              </Card>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Create New Project</DialogTitle>
                <DialogDescription>
                  Enter the details for your new theatre production project.
                </DialogDescription>
              </DialogHeader>
              <div className="grid gap-4 py-4">
                <div className="grid gap-2">
                  <Label htmlFor="name">Project Name</Label>
                  <Input
                    id="name"
                    placeholder="My Theatre Production"
                    value={newProjectName}
                    onChange={(e) => setNewProjectName(e.target.value)}
                    onKeyDown={(e) =>
                      e.key === "Enter" && handleCreateProject()
                    }
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="description">Description (optional)</Label>
                  <Textarea
                    id="description"
                    placeholder="Notes about this production..."
                    value={newProjectDescription}
                    onChange={(e) => setNewProjectDescription(e.target.value)}
                  />
                </div>
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => setIsCreateDialogOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  onClick={handleCreateProject}
                  disabled={!newProjectName.trim()}
                >
                  Create Project
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Import Project */}
          <Card
            className="group cursor-pointer transition-colors hover:border-primary/50"
            onClick={handleOpenProject}
          >
            <CardContent className="flex min-h-45 flex-col items-center justify-center p-6 text-center">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-accent/10 transition-colors group-hover:bg-accent/20">
                <Upload className="h-6 w-6 text-accent" />
              </div>
              <h3 className="font-semibold text-foreground">Open Project</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Load a .theatre file
              </p>
            </CardContent>
          </Card>

          {/* Import Pack */}
          <Card
            className="group cursor-pointer transition-colors hover:border-primary/50"
            onClick={handleImportPack}
          >
            <CardContent className="flex min-h-45 flex-col items-center justify-center p-6 text-center">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-accent/10 transition-colors group-hover:bg-accent/20">
                <PackageOpen className="h-6 w-6 text-accent" />
              </div>
              <h3 className="font-semibold text-foreground">Import Pack</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Unpack a .theatrepack into a project folder
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
