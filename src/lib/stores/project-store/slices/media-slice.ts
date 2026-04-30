import { MediaAsset } from "@/lib/types"
import { v4 as uuid } from "uuid"
import { ProjectStateCreator } from "../types"
import { applyProjectChange } from "../utils"

export interface MediaSlice {
  addAsset: (asset: Omit<MediaAsset, "id">) => void
  removeAsset: (id: string) => void
}

export const createMediaSlice: ProjectStateCreator<MediaSlice> = (set) => ({
  addAsset: (asset) =>
    applyProjectChange(set, (p) => {
      const isDuplicate = p.mediaAssets.some((a) => a.url === asset.url)
      if (isDuplicate) return
      p.mediaAssets.push({ ...asset, id: uuid() })
    }),

  removeAsset: (id) =>
    applyProjectChange(set, (p) => {
      p.mediaAssets = p.mediaAssets.filter((a) => a.id !== id)
    }),
})
