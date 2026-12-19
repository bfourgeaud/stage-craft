import { DEFAULT_STAGE } from "@/lib/stage-measure"
import type { PlaybackSnapshot } from "@/lib/stores/playback-store"
import type { Project } from "@/lib/types"
import { invoke } from "@tauri-apps/api/core"
import { emit } from "@tauri-apps/api/event"
import { beforeEach, describe, expect, it, vi } from "vitest"

// The rules of the show (GO, delays, auto-follow, pause) are in Rust and are
// tested there (`cues.rs`, `playback.rs`). Here: what the store asks the
// engine, and what it shows of its answers.

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }))
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(async () => {}),
  listen: vi.fn(async () => () => {}),
}))
vi.mock("@tauri-apps/plugin-log", () => ({
  error: vi.fn(async () => {}),
  info: vi.fn(async () => {}),
  warn: vi.fn(async () => {}),
}))
vi.mock("sonner", () => {
  const toast = Object.assign(vi.fn(), {
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    promise: vi.fn(),
    dismiss: vi.fn(),
  })
  return { toast }
})
vi.mock("../screen-utils", () => ({
  openProjectionWindow: vi.fn(),
  selectPlaybackScreen: vi.fn(),
}))
vi.mock("./live-prep-store", () => ({
  releaseLiveMedia: vi.fn(),
  useLivePrepStore: { getState: () => ({ start: vi.fn() }) },
}))
const project = vi.hoisted(() => ({ current: null as Project | null }))
vi.mock("./project-store", () => ({
  useProjectStore: { getState: () => ({ project: project.current }) },
}))

const { usePlaybackStore } = await import("./playback-store")
const { useNotificationStore } = await import("./notification-store")
const { useDMXStore } = await import("./dmx-store")

const invokeMock = vi.mocked(invoke)
const emitMock = vi.mocked(emit)

const commands = (name: string) =>
  invokeMock.mock.calls.filter(([command]) => command === name)
const state = () => usePlaybackStore.getState()
const listed = () => state().activeProcesses.map((p) => p.mediaId ?? p.type)
const sound = () => project.current!.mediaAssets[0]
const clip = () => project.current!.mediaAssets[1]

/** Where the engine says the show is. */
const snapshot = (changes: Partial<PlaybackSnapshot> = {}) =>
  state().applySnapshot({
    isLive: true,
    isPlaying: false,
    isPaused: false,
    hasEnded: false,
    current: null,
    next: null,
    waiting: null,
    go: { kind: "cue" },
    ...changes,
  })

/** A cue of the engine started something. */
const started = (
  type: "light-preset" | "audio" | "video",
  mediaId: string | null,
  playId: number | null = null,
) =>
  state().applyAction({
    kind: "started",
    actionId: `${type}-${mediaId}`,
    type,
    label: type,
    mediaId,
    presetId: type === "light-preset" ? "preset" : null,
    playId,
    volume: 0.5,
    paused: false,
  })

beforeEach(() => {
  invokeMock.mockReset()
  // `play_audio` returns 1, 2, 3… like Rust.
  let nextPlayId = 1
  invokeMock.mockImplementation(async (command) =>
    command === "play_audio" ? nextPlayId++ : undefined,
  )
  emitMock.mockClear()
  useNotificationStore.getState().clear()
  const scene = { stopMedia: false, cues: [] }
  project.current = {
    id: "p",
    name: "Show",
    description: "",
    createdAt: "",
    updatedAt: "",
    stage: DEFAULT_STAGE,
    setPieces: [],
    fixtures: [],
    presets: [{ id: "preset", label: "Full", universe: { 1: 255 } }],
    scenes: [
      { id: "one", name: "One", ...scene },
      { id: "two", name: "Two", ...scene },
    ],
    mediaAssets: [
      {
        id: "sound",
        name: "Sound",
        type: "audio",
        source: "local",
        url: "C:/sound.wav",
      },
      {
        id: "clip",
        name: "Clip",
        type: "video",
        source: "local",
        url: "C:/clip.mp4",
      },
    ],
  }
  state().applyAction({ kind: "cleared" })
  snapshot()
})

describe("commands to the engine", () => {
  it("hands it the show when the live starts", async () => {
    await state().enterLive()
    const [[, args]] = commands("playback_go_live")
    const { scenes, presets, mediaAssets } = project.current!
    expect(args).toMatchObject({ show: { scenes, presets, mediaAssets } })
  })

  it("sends the project as it is now only outside a live", async () => {
    await state().play("one")
    expect(commands("playback_play")[0][1]).toEqual({
      sceneId: "one",
      show: null,
    })
    snapshot({ isLive: false })
    await state().play("one")
    expect(commands("playback_play")[1][1]).toMatchObject({
      show: { scenes: project.current!.scenes },
    })
  })

  it("says it when the engine fails", async () => {
    invokeMock.mockRejectedValue("No engine")
    await state().goNext()
    expect(useNotificationStore.getState().notifications[0]).toMatchObject({
      severity: "error",
      detail: "No engine",
    })
  })

  it("leaves the live even if the engine does not answer", async () => {
    invokeMock.mockRejectedValue("No engine")
    await state().quit()
    expect(state().isLive).toBe(false)
  })

  it("the emergency stop goes through Rust first", () => {
    snapshot({ isPlaying: true })
    state().emergencyStop()
    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual([
      "emergency_stop",
      "playback_stop",
    ])
  })

  it("jumping to a scene during another one asks first", () => {
    snapshot({ isPlaying: true, current: { sceneId: "one", cueIndex: 0 } })
    state().requestScene("two")
    expect(state().jumpRequest).toEqual({ kind: "scene", sceneId: "two" })
    state().cancelJump()
    expect(commands("playback_play")).toHaveLength(0)

    state().requestScene("two")
    state().confirmJump()
    expect(commands("playback_play")).toHaveLength(1)
    expect(state().jumpRequest).toBeNull()
  })

  it("goes back to the last GO, also in the scene before, once confirmed", () => {
    const [one, two] = project.current!.scenes
    one.cues = [
      { id: "a", trigger: { type: "go" }, actions: [] },
      { id: "b", trigger: { type: "follow", delay: 5 }, actions: [] },
    ]
    two.cues = [{ id: "c", trigger: { type: "go" }, actions: [] }]
    snapshot({ isPlaying: true, next: { sceneId: "two", cueIndex: 0 } })
    state().requestBack()
    expect(commands("playback_go_to")).toHaveLength(0)
    state().confirmJump()
    expect(commands("playback_go_to")).toEqual([
      ["playback_go_to", { sceneId: "one", cueIndex: 0, play: false }],
    ])
    expect(commands("playback_play")).toHaveLength(0)

    // Nothing before the first cue.
    snapshot({ isPlaying: true, next: { sceneId: "one", cueIndex: 0 } })
    state().requestBack()
    expect(state().jumpRequest).toBeNull()
  })

  it("plays a cue gone to, once confirmed", () => {
    snapshot({ isPlaying: true, next: { sceneId: "one", cueIndex: 0 } })
    state().requestCue("two", 0)
    expect(commands("playback_go_to")).toHaveLength(0)
    state().confirmJump()
    expect(commands("playback_go_to")).toEqual([
      ["playback_go_to", { sceneId: "two", cueIndex: 0, play: true }],
    ])
  })

  it("skips a wait only while one runs", async () => {
    const at = { isPlaying: true, next: { sceneId: "one", cueIndex: 1 } }
    snapshot({ ...at, waiting: { type: "go" } })
    await state().skipWait()
    expect(commands("playback_skip_wait")).toHaveLength(0)
    snapshot({
      ...at,
      waiting: { type: "time", remainingMs: 900, totalMs: 1000 },
    })
    await state().skipWait()
    expect(commands("playback_skip_wait")[0][1]).toEqual({
      sceneId: "one",
      cueIndex: 1,
    })
  })

  it("starts the live at the cue reached before a crash, once", async () => {
    usePlaybackStore.setState({ resumePoint: { sceneId: "two", cueIndex: 3 } })
    await state().enterLive()
    await state().enterLive()
    expect(commands("playback_go_to")).toEqual([
      ["playback_go_to", { sceneId: "two", cueIndex: 3, play: false }],
    ])
  })

  it("plays a scene at once when no cue is left out", () => {
    const next = { sceneId: "two", cueIndex: 0 }
    for (const at of [
      { isPlaying: false, next },
      { isPlaying: true, hasEnded: true },
      { isPlaying: true, current: { sceneId: "one", cueIndex: 0 }, next },
    ]) {
      snapshot(at)
      state().requestScene("two")
      expect(state().jumpRequest).toBeNull()
    }
    expect(commands("playback_play")).toHaveLength(3)
  })
})

describe("a projection that cannot be shown", () => {
  const failure = { playId: 2, name: "Clip", reason: "unsupported" }

  it("is reported and no longer listed", () => {
    started("video", "clip", 2)
    state().mediaFailed({ ...failure, stillPlaying: false })
    expect(listed()).toEqual([])
    expect(useNotificationStore.getState().notifications[0]).toMatchObject({
      severity: "error",
      title: expect.stringContaining("cannot be shown"),
    })
  })

  it("stays listed while its sound plays", () => {
    started("video", "clip", 2)
    state().mediaFailed({ ...failure, stillPlaying: true })
    expect(listed()).toEqual(["clip"])
  })
})

describe("what the cues do on stage", () => {
  it("lists the light, the sounds and the projection", () => {
    started("light-preset", null)
    started("audio", "sound", 1)
    started("video", "clip", 2)
    expect(listed()).toEqual(["light-preset", "sound", "clip"])
    // The preview of the stage follows; nothing is sent again.
    expect(useDMXStore.getState().universe[1]).toBe(255)
    expect(invokeMock).not.toHaveBeenCalled()
  })

  it("a light or a projection replaces the one before", () => {
    started("light-preset", null)
    started("light-preset", null)
    started("video", "clip", 1)
    started("video", null, 2)
    expect(listed()).toEqual(["light-preset", "video"])
  })

  it("pauses, resumes and stops one sound or all of them", () => {
    started("audio", "sound", 1)
    started("audio", "other", 2)
    const paused = () => state().activeProcesses.map((p) => p.isPaused)
    state().applyAction({
      kind: "paused",
      type: "audio",
      mediaId: "other",
      byCue: true,
    })
    expect(paused()).toEqual([false, true])
    state().applyAction({
      kind: "paused",
      type: "audio",
      mediaId: null,
      byCue: false,
    })
    expect(paused()).toEqual([true, true])
    // The show goes on: what a cue paused waits for another cue.
    const resumed = { kind: "resumed", type: "audio", mediaId: null } as const
    state().applyAction({ ...resumed, byCue: false })
    expect(paused()).toEqual([false, true])
    state().applyAction({ ...resumed, byCue: true })
    expect(paused()).toEqual([false, false])
    state().applyAction({ kind: "fading-out", type: "audio", mediaId: "other" })
    expect(state().activeProcesses.map((p) => !!p.fadingOut)).toEqual([
      false,
      true,
    ])
    state().applyAction({ kind: "stopped", type: "audio", mediaId: "sound" })
    expect(listed()).toEqual(["other"])
    state().applyAction({ kind: "stopped", type: "audio", mediaId: null })
    expect(listed()).toEqual([])
  })

  it("a stop empties the stage", () => {
    started("light-preset", null)
    started("audio", "sound", 1)
    state().applyAction({ kind: "cleared" })
    expect(listed()).toEqual([])
    expect(useDMXStore.getState().universe.every((v) => v === 0)).toBe(true)
  })

  it("says which cue failed", () => {
    state().applyAction({
      kind: "failed",
      actionId: "a",
      type: "audio",
      sceneId: "one",
      cueIndex: 1,
      message: "File not found",
    })
    expect(useNotificationStore.getState().notifications[0]).toMatchObject({
      severity: "error",
      source: "audio",
      title: 'Cue 2 of "One" failed, the show goes on',
      detail: "File not found",
    })
  })
})

describe("end of the media", () => {
  it("a sound played by hand leaves the list when it ends (was: listed forever)", async () => {
    await state().playMedia(sound())
    expect(listed()).toEqual(["sound"])
    state().mediaEnded("audio", 1)
    expect(listed()).toEqual([])
  })

  it("the end of an earlier playback keeps the new one listed", async () => {
    await state().playMedia(sound())
    await state().playMedia(sound())
    // Rust reports the first one as stopped when the second replaces it.
    state().mediaEnded("audio", 1)
    expect(state().activeProcesses).toMatchObject([
      { mediaId: "sound", playId: 2 },
    ])
  })

  it("a sound reported ended before it is listed is not listed", async () => {
    state().mediaEnded("audio", 1)
    await state().playMedia(sound())
    expect(listed()).toEqual([])
    state().mediaEnded("audio", 7)
    started("audio", "sound", 7)
    expect(listed()).toEqual([])
  })

  it("a video of a cue leaves the list when the projection reports its end", () => {
    started("video", "clip", 5)
    state().mediaEnded("video", 4)
    expect(listed()).toEqual(["clip"])
    state().mediaEnded("video", 5)
    expect(listed()).toEqual([])
  })

  it("a sound that cannot play is reported, not left as an unexpected error", async () => {
    invokeMock.mockRejectedValue("File not found")
    await state().playMedia(sound())
    expect(listed()).toEqual([])
    expect(useNotificationStore.getState().notifications[0]).toMatchObject({
      source: "audio",
      detail: "File not found",
    })
  })

  it("Stop on a sound or a video of the media list", async () => {
    await state().playMedia(sound())
    await state().playMedia(clip())
    expect(listed()).toEqual(["sound", "clip"])
    await state().stopMedia(sound())
    expect(commands("stop_audio")).toEqual([
      ["stop_audio", { assetId: "sound" }],
    ])
    await state().stopMedia(clip())
    expect(emitMock).toHaveBeenCalledWith("stop-media")
    expect(listed()).toEqual([])
  })

  it("Fade out asks Rust for a fade of the sound, or fades the projection", async () => {
    await state().playMedia(sound())
    await state().playMedia(clip())
    await state().fadeOutMedia(sound())
    expect(commands("fade_out_audio")).toEqual([
      ["fade_out_audio", { assetId: "sound", durationMs: 3000 }],
    ])
    // Listed until Rust reports the end of the fade.
    expect(state().activeProcesses[0]).toMatchObject({ fadingOut: true })
    await state().fadeOutMedia(clip(), 2)
    expect(emitMock).toHaveBeenCalledWith("stop-media", {
      fadeOut: { duration: 2, easing: "linear" },
    })
    expect(listed()).toEqual(["sound"])
  })
})
