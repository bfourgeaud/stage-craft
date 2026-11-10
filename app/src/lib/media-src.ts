import { convertFileSrc } from "@tauri-apps/api/core"

/** The URL a webview can load for a media path (local file, http or data). */
export const mediaSrc = (url: string) =>
  url.startsWith("http") || url.startsWith("data") ? url : convertFileSrc(url)
