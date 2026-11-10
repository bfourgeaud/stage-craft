import type { Project } from "@/lib/types"
import { invoke } from "@tauri-apps/api/core"
import { beforeEach, describe, expect, it, vi } from "vitest"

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
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    promise: vi.fn(),
    dismiss: vi.fn(),
  }),
}))
const project = vi.hoisted(() => ({ current: null as Project | null }))
vi.mock("./project-store", () => ({
  useProjectStore: { getState: () => ({ project: project.current }) },
}))
vi.mock("./playback-store", () => ({
  usePlaybackStore: {
    getState: () => ({ init: async () => true, isLive: false }),
    setState: vi.fn(),
  },
}))

const { useLivePrepStore } = await import("./live-prep-store")
const { useDMXStore } = await import("./dmx-store")
const { usePlaybackStore } = await import("./playback-store")
type DMXInterfaceInfo = import("./dmx-store").DMXInterfaceInfo

beforeEach(() => {
  project.current = {
    id: "p",
    name: "Show",
    description: "",
    createdAt: "",
    updatedAt: "",
    fixtures: [],
    presets: [],
    scenes: [
      {
        id: "s",
        name: "Opening",
        nodes: [
          {
            id: "start",
            type: "start",
            position: { x: 0, y: 0 },
            data: {
              type: "start",
              label: "Start",
              autoFollow: false,
              stopMedia: false,
            },
          },
        ],
        edges: [],
      },
    ],
    mediaAssets: [
      {
        id: "jingle",
        name: "Jingle SNCF",
        type: "audio",
        source: "local",
        url: "C:/show/jingle.mp3",
      },
    ],
  }
})

describe("live preparation", () => {
  beforeEach(() => {
    useDMXStore.setState({ isConnected: false })
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "check_media_files") return ["missing"]
      if (command === "prepare_live_media") return []
      return null
    })
  })

  it("keeps each problem with the step that found it, in full", async () => {
    await useLivePrepStore.getState().start()
    const { phase, steps, warnings } = useLivePrepStore.getState()
    const check = steps.find((s) => s.id === "check")!

    expect(phase).toBe("review")
    expect(check).toMatchObject({ status: "warning", detail: "2 problems" })
    // Was: only "2 problems", the list showing at the end only.
    expect(check.issues).toEqual([
      "1 media file not found, they will not play: Jingle SNCF.",
      "No DMX interface is connected: the lights will not respond.",
    ])
    expect(
      steps.filter((s) => s.id !== "check").every((s) => s.issues.length === 0),
    ).toBe(true)
    expect(warnings).toEqual(check.issues)
  })
})

describe("pre-show check of the outputs", () => {
  const box = {
    kind: "stagecraft-box",
    name: "StageCraft DMX",
  } as DMXInterfaceInfo
  let audioOutput: Record<string, unknown> | Error

  const step = (id: string) =>
    useLivePrepStore.getState().steps.find((s) => s.id === id)!

  beforeEach(() => {
    useLivePrepStore.setState({ phase: "idle" })
    vi.mocked(usePlaybackStore.setState).mockClear()
    useDMXStore.setState({
      isConnected: true,
      linkStatus: "ok",
      interfaceInfo: box,
    })
    audioOutput = {
      available: true,
      device: "Speakers",
      lost: false,
      defaultDevice: null,
    }
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "check_media_files") return ["found"]
      if (command === "prepare_live_media") return []
      if (command === "check_audio_output") {
        if (audioOutput instanceof Error) throw audioOutput
        return audioOutput
      }
      if (command === "preload_audio") {
        return { loaded: ["C:/show/jingle.mp3"], bytes: 2048, unplayable: [] }
      }
      return null
    })
  })

  it("goes live on its own when the interface answers and the sound card works", async () => {
    await useLivePrepStore.getState().start()
    expect(useLivePrepStore.getState().warnings).toEqual([])
    expect(step("audio")).toMatchObject({
      status: "done",
      detail: "On Speakers, 1 sound ready (2 KB)",
    })
    expect(usePlaybackStore.setState).toHaveBeenCalledWith({ isLive: true })
  })

  it("says when the DMX interface does not answer", async () => {
    useDMXStore.setState({ linkStatus: "no-signal" })
    await useLivePrepStore.getState().start()
    expect(step("check").issues).toEqual([
      'The DMX interface "StageCraft DMX" does not answer: the lights may not respond. Unplug it and plug it back in.',
    ])
    expect(useLivePrepStore.getState().phase).toBe("review")
  })

  it("says when the DMX interface is unplugged", async () => {
    useDMXStore.setState({ linkStatus: "reconnecting" })
    await useLivePrepStore.getState().start()
    expect(step("check").issues[0]).toMatch(/unplugged/)
  })

  it("does not expect an Open DMX to answer", async () => {
    useDMXStore.setState({
      linkStatus: "no-signal",
      interfaceInfo: { ...box, kind: "enttec-open-dmx", name: "Open DMX" },
    })
    await useLivePrepStore.getState().start()
    expect(step("check").issues).toEqual([])
  })

  it("does not load sounds without a sound card", async () => {
    audioOutput = {
      available: false,
      device: null,
      lost: false,
      defaultDevice: null,
    }
    await useLivePrepStore.getState().start()
    expect(step("audio")).toMatchObject({
      status: "failed",
      detail: "No audio output",
    })
    expect(step("audio").issues[0]).toMatch(/No audio output was found/)
    expect(invoke).not.toHaveBeenCalledWith("preload_audio", expect.anything())
    expect(useLivePrepStore.getState().phase).toBe("review")
  })

  it("says when the sound card was unplugged", async () => {
    audioOutput = { ...(audioOutput as object), lost: true }
    await useLivePrepStore.getState().start()
    expect(step("audio").status).toBe("warning")
    expect(step("audio").issues).toEqual([
      'The audio output "Speakers" stopped working (unplugged?): the sounds will not be heard. Plug it back in, then restart StageCraft.',
    ])
  })

  it("says when the sounds will not play on the current output", async () => {
    audioOutput = { ...(audioOutput as object), defaultDevice: "HDMI" }
    await useLivePrepStore.getState().start()
    expect(step("audio").status).toBe("warning")
    expect(step("audio").issues[0]).toMatch(
      /play on "Speakers", not on "HDMI"/,
    )
  })

  it("does not block the show when the check itself fails", async () => {
    audioOutput = new Error("boom")
    await useLivePrepStore.getState().start()
    expect(step("audio").status).toBe("warning")
    expect(step("audio").issues).toEqual([
      "The audio output could not be checked: boom.",
    ])
    expect(invoke).toHaveBeenCalledWith("preload_audio", expect.anything())
  })

  it("does not check the sound card of a show without sound", async () => {
    project.current!.mediaAssets = []
    await useLivePrepStore.getState().start()
    expect(invoke).not.toHaveBeenCalledWith("check_audio_output")
    expect(step("audio").detail).toBe("No sound in this project")
  })
})
