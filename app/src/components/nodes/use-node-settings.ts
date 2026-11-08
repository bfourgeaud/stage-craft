import { useCurrentSceneId } from "@/lib/contexts/scene-context"
import { useProjectStore } from "@/lib/stores/project-store"
import { NodeData } from "@/lib/types"
import { useState } from "react"

export function useNodeSettings<T extends NodeData | undefined>(
  nodeId: string,
  initialData: T,
) {
  const sceneId = useCurrentSceneId()
  const update = useProjectStore((s) => s.updateNode)
  const [localData, setLocalData] = useState(initialData)

  const handleSave = () => {
    update(sceneId, nodeId, { data: localData })
  }

  return {
    localData,
    setLocalData,
    handleSave,
  }
}
