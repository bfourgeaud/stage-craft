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

describe("live preparation", () => {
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
