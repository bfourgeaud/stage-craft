import { useProjectStore } from "@/lib/stores/project-store"
import { MediaAssetType } from "@/lib/types"
import { useMemo } from "react"

export function useAssets(type?: MediaAssetType) {
  // Sélectionne uniquement la branche nécessaire
  const allAssets = useProjectStore((s) => s.project?.mediaAssets)

  // Mémoïse le résultat pour que 'assets' garde la même référence
  // tant que la liste dans le store ne change pas
  return useMemo(() => {
    const list = allAssets ?? []
    return type ? list.filter((a) => a.type === type) : list
  }, [allAssets, type])
}
