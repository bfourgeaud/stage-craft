// What can go wrong with the media of the projection window, in plain words.

const PROBE_LIMIT_MS = 5_000

/** The video has no picture: its sound may play, over a black screen. */
export const NO_PICTURE =
  "its pictures cannot be decoded (unsupported format, such as H.265). Convert it to MP4 (H.264)"

/** `code`: the one of `MediaError`. */
export const describeVideoError = (code: number | undefined) => {
  switch (code) {
    case 2: // MEDIA_ERR_NETWORK
      return "the file could not be read to its end"
    case 3: // MEDIA_ERR_DECODE
      return "the file is damaged, or in an unsupported format"
    default:
      return "the file is missing, or in an unsupported format. MP4 (H.264) always works"
  }
}

/** Loads the beginning of a video. Resolves with what is wrong, or null. */
export const probeVideo = (src: string) =>
  new Promise<string | null>((resolve) => {
    const video = document.createElement("video")
    const settle = (problem: string | null) => {
      clearTimeout(timer)
      video.onloadeddata = video.onerror = null
      // Frees the decoder now, not at the next garbage collection.
      video.removeAttribute("src")
      video.load()
      resolve(problem)
    }
    const timer = setTimeout(
      () => settle("it takes too long to load"),
      PROBE_LIMIT_MS,
    )
    video.onloadeddata = () => settle(video.videoWidth > 0 ? null : NO_PICTURE)
    video.onerror = () => settle(describeVideoError(video.error?.code))
    video.muted = true
    video.preload = "auto"
    video.src = src
  })
