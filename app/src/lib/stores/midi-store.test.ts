import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => {}) }))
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
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}))
vi.mock("../screen-utils", () => ({}))
vi.mock("./live-prep-store", () => ({}))
const scenes = vi.hoisted(() => [
  {
    id: "s",
    name: "Scene",
    stopMedia: false,
    cues: ["a", "b"].map((id) => ({
      id,
      trigger: { type: "go" },
      actions: [],
    })),
  },
])
vi.mock("./project-store", () => ({
  useProjectStore: { getState: () => ({ project: { scenes } }) },
}))

const {
  handleMidiRequest,
  midiProblems,
  midiStateSchema,
  onFixtureLevel,
  useMidiStore,
} = await import("./midi-store")
const { usePlaybackStore } = await import("./playback-store")
const { useDMXStore } = await import("./dmx-store")
const { useNotificationStore } = await import("./notification-store")

beforeEach(() => {
  vi.useFakeTimers()
  useNotificationStore.getState().clear()
  usePlaybackStore.setState({
    isLive: true,
    isPlaying: true,
    next: { sceneId: "s", cueIndex: 1 },
    jumpRequest: null,
    activeProcesses: [],
  })
})

describe("back, from a controller", () => {
  const goToCue = vi.fn(async () => {})
  beforeEach(() => {
    goToCue.mockClear()
    usePlaybackStore.setState({ goToCue })
  })

  it("asks first, and a second press confirms", () => {
    handleMidiRequest({ type: "back" })
    expect(usePlaybackStore.getState().jumpRequest).toEqual({
      kind: "back",
      sceneId: "s",
      cueIndex: 0,
    })
    // The same press, bouncing.
    vi.advanceTimersByTime(50)
    handleMidiRequest({ type: "back" })
    expect(goToCue).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    handleMidiRequest({ type: "back" })
    expect(goToCue).toHaveBeenCalledWith("s", 0, { play: false })
    expect(usePlaybackStore.getState().jumpRequest).toBeNull()
  })

  it("never confirms another jump", () => {
    usePlaybackStore.getState().requestCue("s", 0)
    vi.advanceTimersByTime(1000)
    handleMidiRequest({ type: "back" })
    expect(goToCue).not.toHaveBeenCalled()
  })
})

it("says why the stage is dark outside the live", () => {
  const listed = () => useNotificationStore.getState().notifications.length
  handleMidiRequest({ type: "blackout", active: true })
  expect(useDMXStore.getState().isBlackout).toBe(true)
  expect(listed()).toBe(0)
  usePlaybackStore.setState({ isLive: false })
  handleMidiRequest({ type: "blackout", active: true })
  expect(listed()).toBe(1)
  handleMidiRequest({ type: "blackout", active: false })
  expect(useDMXStore.getState().isBlackout).toBe(false)
  expect(listed()).toBe(0)
})

it("gives the level to the open fixture only", () => {
  const handler = vi.fn()
  const stop = onFixtureLevel(handler)
  handleMidiRequest({ type: "fixture-level", level: 0.5 })
  stop()
  handleMidiRequest({ type: "fixture-level", level: 1 })
  expect(handler.mock.calls).toEqual([[0.5]])
})

it("warns before the live about a controller that is set up but missing", () => {
  const on = { type: "cc", channel: 1, number: 41 }
  const bindings = [{ on, action: "go" }]
  // What Rust sends (`Worker::state`).
  useMidiStore.setState(
    midiStateSchema.parse({
      devices: [
        { name: "Desk", status: null, bindings },
        { name: "Pedal", status: "connected", bindings },
        { name: "Piano", status: "available", bindings: [] },
      ],
      inSetup: false,
      learning: null,
      conflict: null,
      heard: null,
      waiting: [{ action: "light-master", position: 50 }],
    }),
  )
  expect(midiProblems()).toHaveLength(1)
  expect(midiProblems()[0]).toContain("Desk")
})

it("shows the levels a controller sets", () => {
  usePlaybackStore.setState({
    activeProcesses: [
      {
        actionId: "x",
        mediaId: "rain",
        playId: 1,
        type: "audio",
        label: "Rain",
        startTime: 0,
        isPaused: false,
        volume: 1,
      },
    ],
  })
  usePlaybackStore.getState().applyLevels({
    light: 30,
    sound: 60,
    currentSound: { assetId: "rain", volume: 0.4 },
  })
  const { masterLight, masterVolume, activeProcesses } =
    usePlaybackStore.getState()
  expect([masterLight, masterVolume, activeProcesses[0].volume]).toEqual([
    30, 60, 0.4,
  ])
})
