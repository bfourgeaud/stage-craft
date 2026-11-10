/// <reference types="node" />
import { node, scene } from "@/lib/playback/test-scenes"
import type { Project, Scene } from "@/lib/types"
import { invoke } from "@tauri-apps/api/core"
import { emit } from "@tauri-apps/api/event"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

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

const { usePlaybackStore, goAction } = await import("./playback-store")
const { useNotificationStore } = await import("./notification-store")
const { useDMXStore } = await import("./dmx-store")

const invokeMock = vi.mocked(invoke)
const emitMock = vi.mocked(emit)

const commands = (name: string) =>
  invokeMock.mock.calls.filter(([command]) => command === name)

function load(...scenes: Scene[]) {
  project.current = {
    id: "p",
    name: "Show",
    description: "",
    createdAt: "",
    updatedAt: "",
    fixtures: [],
    presets: [{ id: "preset", label: "Full", universe: { 1: 255 } }],
    scenes,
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
}

const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(async () => {
  vi.useFakeTimers()
  invokeMock.mockReset()
  invokeMock.mockResolvedValue(undefined)
  emitMock.mockClear()
  useNotificationStore.getState().clear()
  // The DMX output is reached through Rust: connected for the tests.
  useDMXStore.setState({ isConnected: true })
  usePlaybackStore.setState({ isLive: true })
  await usePlaybackStore.getState().stop()
  // Only what the test does is checked.
  invokeMock.mockClear()
  emitMock.mockClear()
})

afterEach(() => vi.useRealTimers())

describe("playback store", () => {
  it("plays the cues of a scene", async () => {
    load(
      scene(
        [
          node("s", "start"),
          node("light", "light-preset"),
          node("sound", "audio"),
        ],
        ["s>light", "light>sound"],
      ),
    )
    await usePlaybackStore.getState().play("scene")
    expect(commands("update_dmx_universe")).toHaveLength(1)
    expect(commands("play_audio")[0][1]).toMatchObject({
      assetId: "sound",
      path: "C:/sound.wav",
    })
    expect(
      usePlaybackStore.getState().activeProcesses.map((p) => p.nodeId),
    ).toEqual(["light", "sound"])
  })

  it("goes on after a sound that cannot play (was: the scene stopped)", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "play_audio") throw "File not found: C:/sound.wav"
    })
    load(
      scene(
        [node("s", "start"), node("sound", "audio"), node("image", "video")],
        ["s>sound", "sound>image"],
      ),
    )
    await usePlaybackStore.getState().play("scene")

    expect(emitMock).toHaveBeenCalledWith("show-media", expect.anything())
    const [problem] = useNotificationStore.getState().notifications
    expect(problem).toMatchObject({
      severity: "error",
      source: "audio",
      detail: "File not found: C:/sound.wav",
    })
  })

  it("reports a light cue whose preset was deleted, and goes on", async () => {
    load(
      scene(
        [
          node("s", "start"),
          node("light", "light-preset", { presetId: "gone" }),
          node("sound", "audio"),
        ],
        ["s>light", "light>sound"],
      ),
    )
    await usePlaybackStore.getState().play("scene")
    expect(commands("play_audio")).toHaveLength(1)
    expect(useNotificationStore.getState().notifications[0].source).toBe("dmx")
  })

  it("resumes a scene paused during a delay (was: lost)", async () => {
    load(
      scene(
        [
          node("s", "start"),
          node("d", "delay", { duration: 1 }),
          node("sound", "audio"),
        ],
        ["s>d", "d>sound"],
      ),
    )
    const store = usePlaybackStore.getState()
    const done = store.play("scene")
    await vi.advanceTimersByTimeAsync(300)
    store.pause()
    await vi.advanceTimersByTimeAsync(5000)
    expect(commands("play_audio")).toHaveLength(0)
    store.resume()
    await vi.advanceTimersByTimeAsync(800)
    await done
    expect(commands("play_audio")).toHaveLength(1)
  })

  it("stops a sound that started after Stop", async () => {
    let opened!: () => void
    invokeMock.mockImplementation((command) =>
      command === "play_audio"
        ? new Promise<undefined>(
            (resolve) => (opened = () => resolve(undefined)),
          )
        : Promise.resolve(undefined),
    )
    load(scene([node("s", "start"), node("sound", "audio")], ["s>sound"]))
    void usePlaybackStore.getState().play("scene")
    await settle()
    await usePlaybackStore.getState().stop()
    // The file was slow to open: the sound starts now.
    opened()
    await settle()
    expect(commands("stop_audio")).toEqual([
      ["stop_audio", { assetId: "sound" }],
    ])
    expect(usePlaybackStore.getState().activeProcesses).toEqual([])
  })

  it("replaying a scene cancels the first run (was: both ran)", async () => {
    load(
      scene(
        [
          node("s", "start"),
          node("d", "delay", { duration: 1 }),
          node("sound", "audio"),
        ],
        ["s>d", "d>sound"],
      ),
    )
    const store = usePlaybackStore.getState()
    void store.play("scene")
    await vi.advanceTimersByTimeAsync(500)
    void store.play("scene")
    await vi.advanceTimersByTimeAsync(2000)
    expect(commands("play_audio")).toHaveLength(1)
  })

  it("Next releases a trigger, even while another branch counts down", async () => {
    load(
      scene(
        [
          node("s", "start"),
          node("t", "trigger"),
          node("d", "delay", { duration: 10 }),
          node("sound", "audio"),
        ],
        ["s>t", "s>d", "t>sound"],
      ),
    )
    const store = usePlaybackStore.getState()
    void store.play("scene")
    await vi.advanceTimersByTimeAsync(500)
    expect(usePlaybackStore.getState()).toMatchObject({
      awaitingTrigger: true,
      waitingFor: { type: "time" },
    })
    store.triggerNext()
    await settle()
    expect(commands("play_audio")).toHaveLength(1)
    expect(usePlaybackStore.getState().awaitingTrigger).toBe(false)
  })

  describe("auto-follow", () => {
    const follow = (autoFollow: boolean) =>
      load(
        scene(
          [node("s1", "start"), node("light", "light-preset")],
          ["s1>light"],
          "one",
        ),
        scene(
          [node("s2", "start", { autoFollow }), node("sound", "audio")],
          ["s2>sound"],
          "two",
        ),
      )

    it("starts the next scene when it asks for it", async () => {
      follow(true)
      const done = usePlaybackStore.getState().play("one")
      await vi.advanceTimersByTimeAsync(100)
      await done
      expect(usePlaybackStore.getState().currentSceneId).toBe("two")
      expect(commands("play_audio")).toHaveLength(1)
    })

    it("waits otherwise", async () => {
      follow(false)
      await usePlaybackStore.getState().play("one")
      expect(usePlaybackStore.getState().currentSceneId).toBe("one")
      expect(commands("play_audio")).toHaveLength(0)
    })

    it("does not start after a Stop in the meantime (was: it did)", async () => {
      follow(true)
      const done = usePlaybackStore.getState().play("one")
      await settle()
      await usePlaybackStore.getState().stop()
      await vi.advanceTimersByTimeAsync(100)
      await done
      expect(usePlaybackStore.getState().isPlaying).toBe(false)
      expect(commands("play_audio")).toHaveLength(0)
    })
  })

  it("plays each cue of a real scene once (was: joins ran once per branch)", async () => {
    const file = readFileSync(
      fileURLToPath(
        new URL("../../../tests/fixtures/Passeport.theatre", import.meta.url),
      ),
      "utf8",
    )
    const passeport = JSON.parse(file) as Project
    // "Hopital 1": sound + light → trigger → light + image + stop sound → trigger.
    const hopital = passeport.scenes[2]
    project.current = { ...passeport, scenes: [hopital] }
    const store = usePlaybackStore.getState()

    const done = store.play(hopital.id)
    await settle()
    store.triggerNext()
    await settle()
    store.triggerNext()
    await settle()
    store.triggerNext()
    await done

    expect(commands("play_audio")).toHaveLength(1)
    expect(commands("stop_audio")).toHaveLength(1)
    expect(commands("start_dmx_transition")).toHaveLength(2)
    expect(
      emitMock.mock.calls.filter(([e]) => e === "show-media"),
    ).toHaveLength(1)
  })

  it("Stop clears the stage state and lets the next scene light normally", async () => {
    load(scene([node("s", "start"), node("t", "trigger")], ["s>t"]))
    void usePlaybackStore.getState().play("scene")
    await settle()
    await usePlaybackStore.getState().stop()
    expect(usePlaybackStore.getState()).toMatchObject({
      isPlaying: false,
      awaitingTrigger: false,
      waitingFor: { type: null },
    })
    expect(commands("stop_all_audio")).toHaveLength(1)
    expect(commands("set_dmx_blackout")).toHaveLength(0)
    const [, args] = commands("update_dmx_universe")[0]
    expect(
      (args as { newUniverse: number[] }).newUniverse.every((v) => v === 0),
    ).toBe(true)
  })
})

describe("end of the media", () => {
  /** `play_audio` returns 1, 2, 3… like Rust. */
  const numberThePlays = () => {
    let nextPlayId = 1
    invokeMock.mockImplementation(async (command) =>
      command === "play_audio" ? nextPlayId++ : undefined,
    )
  }
  const sound = () => project.current!.mediaAssets[0]
  const clip = () => project.current!.mediaAssets[1]
  const listed = () =>
    usePlaybackStore.getState().activeProcesses.map((p) => p.mediaId)
  const lastShowId = () => {
    const shows = emitMock.mock.calls.filter(([e]) => e === "show-media")
    return (shows.at(-1)?.[1] as { timestamp: number }).timestamp
  }

  beforeEach(() => {
    load(scene([node("s", "start")], []))
    numberThePlays()
  })

  it("a sound played by hand leaves the list when it ends (was: listed forever)", async () => {
    const store = usePlaybackStore.getState()
    await store.playMedia(sound())
    expect(listed()).toEqual(["sound"])
    store.mediaEnded("audio", 1)
    expect(listed()).toEqual([])
  })

  it("the end of an earlier playback keeps the new one listed", async () => {
    const store = usePlaybackStore.getState()
    await store.playMedia(sound())
    await store.playMedia(sound())
    // Rust reports the first one as stopped when the second replaces it.
    store.mediaEnded("audio", 1)
    expect(usePlaybackStore.getState().activeProcesses).toMatchObject([
      { mediaId: "sound", playId: 2 },
    ])
  })

  it("a sound reported ended before play_audio returned is not listed", async () => {
    const store = usePlaybackStore.getState()
    store.mediaEnded("audio", 1)
    await store.playMedia(sound())
    expect(listed()).toEqual([])
  })

  it("a sound of a scene leaves the list when it ends", async () => {
    load(scene([node("s", "start"), node("cue", "audio")], ["s>cue"]))
    await usePlaybackStore.getState().play("scene")
    expect(listed()).toEqual(["sound"])
    usePlaybackStore.getState().mediaEnded("audio", 1)
    expect(listed()).toEqual([])
  })

  it("a video leaves the list when the projection reports its end", async () => {
    load(scene([node("s", "start"), node("cue", "video")], ["s>cue"]))
    await usePlaybackStore.getState().play("scene")
    expect(listed()).toEqual(["clip"])
    usePlaybackStore.getState().mediaEnded("video", lastShowId() - 1)
    expect(listed()).toEqual(["clip"])
    usePlaybackStore.getState().mediaEnded("video", lastShowId())
    expect(listed()).toEqual([])
  })

  it("a sound that cannot play is reported, not left as an unexpected error", async () => {
    invokeMock.mockRejectedValue("File not found")
    await usePlaybackStore.getState().playMedia(sound())
    expect(listed()).toEqual([])
    expect(useNotificationStore.getState().notifications[0]).toMatchObject({
      source: "audio",
      detail: "File not found",
    })
  })

  describe("stop actions", () => {
    it("Stop on a sound or a video of the media list", async () => {
      const store = usePlaybackStore.getState()
      await store.playMedia(sound())
      await store.playMedia(clip())
      expect(listed()).toEqual(["sound", "clip"])

      await store.stopMedia(sound())
      expect(commands("stop_audio")).toEqual([
        ["stop_audio", { assetId: "sound" }],
      ])
      await store.stopMedia(clip())
      expect(emitMock).toHaveBeenCalledWith("stop-media")
      expect(listed()).toEqual([])
    })

    it("audio and video Stop cues of a scene", async () => {
      load(
        scene(
          [
            node("s", "start"),
            node("play", "audio"),
            node("show", "video"),
            node("t", "trigger"),
            node("stop-sound", "audio", { action: "stop" }),
            node("stop-video", "video", { action: "stop" }),
          ],
          [
            "s>play",
            "s>show",
            "play>t",
            "show>t",
            "t>stop-sound",
            "t>stop-video",
          ],
        ),
      )
      const store = usePlaybackStore.getState()
      const done = store.play("scene")
      await settle()
      expect(listed()).toEqual(["sound", "clip"])
      store.triggerNext()
      await done
      expect(commands("stop_audio")).toEqual([
        ["stop_audio", { assetId: "sound" }],
      ])
      expect(emitMock).toHaveBeenCalledWith("stop-media")
      expect(listed()).toEqual([])
    })

    it("an audio Stop cue without a sound stops every sound", async () => {
      await usePlaybackStore.getState().playMedia(sound())
      load(
        scene(
          [
            node("s", "start"),
            node("stop", "audio", { action: "stop", assetId: undefined }),
          ],
          ["s>stop"],
        ),
      )
      await usePlaybackStore.getState().play("scene")
      expect(commands("stop_all_audio")).toHaveLength(1)
      expect(listed()).toEqual([])
    })

    it("a Start node with Stop media clears the sounds and the projection", async () => {
      const store = usePlaybackStore.getState()
      await store.playMedia(sound())
      await store.playMedia(clip())
      load(scene([node("s", "start", { stopMedia: true })], []))
      await store.play("scene")
      expect(commands("stop_all_audio")).toHaveLength(1)
      expect(emitMock).toHaveBeenCalledWith("stop-media")
      expect(listed()).toEqual([])
    })
  })
})

describe("GO and the running order", () => {
  const show = () =>
    load(
      scene(
        [node("s1", "start"), node("t", "trigger"), node("cue", "audio")],
        ["s1>t", "t>cue"],
        "one",
      ),
      scene(
        [node("s2", "start"), node("d", "delay", { duration: 1 })],
        ["s2>d"],
        "two",
      ),
    )
  const state = () => usePlaybackStore.getState()
  const go = () => goAction(state(), project.current)

  beforeEach(async () => {
    show()
    // From a fresh live: what quit leaves.
    state().quit()
    await settle()
    usePlaybackStore.setState({ isLive: true })
    invokeMock.mockClear()
  })

  it("GO starts the first scene, then releases its trigger", async () => {
    expect(go()).toEqual({ kind: "scene", sceneId: "one" })
    state().goNext()
    await settle()
    expect(state().currentSceneId).toBe("one")
    expect(go()).toEqual({ kind: "trigger" })
    expect(state().waitingTriggerIds).toEqual(["t"])
    // For the scene graph: where the scene is.
    expect(state().nodeProgress).toEqual({ s1: "done", t: "running" })

    state().goNext()
    await settle()
    expect(commands("play_audio")).toHaveLength(1)
    expect(state().nodeProgress).toEqual({
      s1: "done",
      t: "done",
      cue: "done",
    })
  })

  it("after a scene, GO starts the next one; after the last, nothing", async () => {
    state().goNext()
    await settle()
    state().goNext() // trigger: scene one ends
    await settle()
    expect(state().sceneEnded).toBe(true)
    expect(go()).toEqual({ kind: "scene", sceneId: "two" })

    state().goNext()
    await settle()
    expect(state().currentSceneId).toBe("two")
    expect(go()).toEqual({ kind: "none", reason: "running" })

    await vi.advanceTimersByTimeAsync(1100)
    expect(go()).toEqual({ kind: "none", reason: "end-of-show" })
  })

  it("GO does nothing while paused", async () => {
    state().goNext()
    await settle()
    state().pause()
    expect(go()).toEqual({ kind: "none", reason: "paused" })
    state().goNext()
    await settle()
    expect(commands("play_audio")).toHaveLength(0)
  })

  it("after a Stop in a scene, GO plays that scene again", async () => {
    state().goNext()
    await settle()
    await state().stop()
    expect(go()).toEqual({ kind: "scene", sceneId: "one" })
  })

  it("jumping to a scene during another one asks first", async () => {
    state().goNext()
    await settle()
    state().requestScene("two")
    expect(state().sceneJumpRequest).toBe("two")
    expect(state().currentSceneId).toBe("one")

    state().cancelSceneJump()
    expect(state().sceneJumpRequest).toBeNull()
    expect(state().currentSceneId).toBe("one")

    state().requestScene("two")
    state().confirmSceneJump()
    await settle()
    expect(state().currentSceneId).toBe("two")
  })

  it("jumping to a scene when none runs plays it at once", async () => {
    state().requestScene("two")
    await settle()
    expect(state().sceneJumpRequest).toBeNull()
    expect(state().currentSceneId).toBe("two")
  })

  it("the emergency stop goes through Rust, then clears the playback", async () => {
    state().goNext()
    await settle()
    state().emergencyStop()
    await settle()
    expect(commands("emergency_stop")).toHaveLength(1)
    expect(state().isPlaying).toBe(false)
  })

  it("Fade out asks Rust for a fade of the sound, or fades the projection", async () => {
    let nextPlayId = 1
    invokeMock.mockImplementation(async (command) =>
      command === "play_audio" ? nextPlayId++ : undefined,
    )
    const [sound, clip] = project.current!.mediaAssets
    await state().playMedia(sound)
    await state().playMedia(clip)

    await state().fadeOutMedia(sound)
    expect(commands("fade_out_audio")).toEqual([
      ["fade_out_audio", { assetId: "sound", durationMs: 3000 }],
    ])
    // Listed until Rust reports the end of the fade.
    expect(
      state().activeProcesses.find((p) => p.mediaId === "sound"),
    ).toMatchObject({
      fadingOut: true,
    })

    await state().fadeOutMedia(clip, 2)
    expect(emitMock).toHaveBeenCalledWith("stop-media", { fadeOut: 2 })
    expect(state().activeProcesses.some((p) => p.type === "video")).toBe(false)
  })
})
