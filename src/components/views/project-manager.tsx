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
import { useProjectHistory, useProjectStore } from "@/lib/stores/project-store"
import { Download, FolderOpen, Plus, Trash2, Upload } from "lucide-react"
import { useEffect, useRef, useState } from "react"

interface ProjectManagerProps {
  onProjectLoaded: () => void
}

export function ProjectManager({ onProjectLoaded }: ProjectManagerProps) {
  const { project, isDirty, open, createProject, autoLoadLast } =
    useProjectStore()

  // UI Undo/Redo
  const { undo, redo, canUndo, canRedo } = useProjectHistory()

  const [newProjectName, setNewProjectName] = useState("")
  const [newProjectDescription, setNewProjectDescription] = useState("")
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Auto-load au démarrage
  useEffect(() => {
    autoLoadLast().then(() => {
      if (useProjectStore.getState().project) onProjectLoaded()
    })
  }, [])

  const handleCreateProject = () => {
    if (!newProjectName.trim()) return
    createProject(newProjectName.trim(), newProjectDescription.trim())
    setNewProjectName("")
    setNewProjectDescription("")
    setIsCreateDialogOpen(false)
    onProjectLoaded()
  }

  const handleExportProject = () => {
    const json = exportProject()
    if (!json) return

    const blob = new Blob([json], { type: "application/json" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `${project?.name || "project"}.theatre`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleImportProject = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return

    const reader = new FileReader()
    reader.onload = (e) => {
      const content = e.target?.result as string
      try {
        const projectData = JSON.parse(content)
        loadProject(projectData)
        setImportError(null)
        onProjectLoaded()
      } catch {
        setImportError(
          "Invalid project file. Please select a valid .theatre file.",
        )
      }
    }
    reader.readAsText(file)

    // Reset input
    if (fileInputRef.current) {
      fileInputRef.current.value = ""
    }
  }

  return (
    <div className="h-full overflow-auto p-6">
      <div className="max-w-4xl mx-auto">
        <div className="mb-8">
          <h2 className="text-2xl font-bold text-foreground">
            Project Manager
          </h2>
          <p className="text-muted-foreground mt-1">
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
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleExportProject}
                  >
                    <Download className="h-4 w-4 mr-2" />
                    Export
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={clearProject}
                  >
                    <Trash2 className="h-4 w-4 mr-2" />
                    Close
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-3 gap-4 text-sm">
                <div className="bg-muted/50 rounded-lg p-3">
                  <p className="text-muted-foreground">Fixtures</p>
                  <p className="text-2xl font-bold">
                    {project.fixtures.length}
                  </p>
                </div>
                <div className="bg-muted/50 rounded-lg p-3">
                  <p className="text-muted-foreground">Scenes</p>
                  <p className="text-2xl font-bold">{project.scenes.length}</p>
                </div>
                <div className="bg-muted/50 rounded-lg p-3">
                  <p className="text-muted-foreground">Media Assets</p>
                  <p className="text-2xl font-bold">
                    {project.mediaAssets.length}
                  </p>
                </div>
              </div>
              <p className="text-xs text-muted-foreground mt-4">
                Last updated: {new Date(project.updatedAt).toLocaleString()}
              </p>
            </CardContent>
          </Card>
        )}

        {/* Actions */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Create New Project */}
          <Dialog
            open={isCreateDialogOpen}
            onOpenChange={setIsCreateDialogOpen}
          >
            <DialogTrigger asChild>
              <Card className="cursor-pointer hover:border-primary/50 transition-colors group">
                <CardContent className="p-6 flex flex-col items-center justify-center text-center min-h-[180px]">
                  <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center mb-4 group-hover:bg-primary/20 transition-colors">
                    <Plus className="h-6 w-6 text-primary" />
                  </div>
                  <h3 className="font-semibold text-foreground">
                    Create New Project
                  </h3>
                  <p className="text-sm text-muted-foreground mt-1">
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
            className="cursor-pointer hover:border-primary/50 transition-colors group"
            onClick={() => fileInputRef.current?.click()}
          >
            <CardContent className="p-6 flex flex-col items-center justify-center text-center min-h-[180px]">
              <div className="w-12 h-12 rounded-full bg-accent/10 flex items-center justify-center mb-4 group-hover:bg-accent/20 transition-colors">
                <Upload className="h-6 w-6 text-accent" />
              </div>
              <h3 className="font-semibold text-foreground">Import Project</h3>
              <p className="text-sm text-muted-foreground mt-1">
                Load a .theatre file
              </p>
              {importError && (
                <p className="text-sm text-destructive mt-2">{importError}</p>
              )}
            </CardContent>
          </Card>
          <input
            ref={fileInputRef}
            type="file"
            accept=".theatre,.json"
            className="hidden"
            onChange={handleImportProject}
          />
        </div>
      </div>
    </div>
  )
}
