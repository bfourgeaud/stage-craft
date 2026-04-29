import { createContext, PropsWithChildren, useContext } from "react"

const SceneContext = createContext<string | undefined>(undefined)

export function SceneProvider({
  sceneId,
  children,
}: PropsWithChildren<{ sceneId: string }>) {
  return (
    <SceneContext.Provider value={sceneId}>{children}</SceneContext.Provider>
  )
}

export function useCurrentSceneId() {
  const context = useContext(SceneContext)
  if (context === undefined) {
    throw new Error("useCurrentSceneId must be used within a SceneProvider")
  }
  return context
}
