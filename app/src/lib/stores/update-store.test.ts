import { invoke } from "@tauri-apps/api/core"
import { beforeEach, describe, expect, it, vi } from "vitest"

const storage = vi.hoisted(() => {
  const values = new Map<string, string>()
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  })
  return values
})
const app = vi.hoisted(() => ({
  version: "0.2.0",
  isLive: false,
  prep: "idle",
}))

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }))
vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => app.version }))
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}))
vi.mock("./notification-store", () => ({ errorMessage: String }))
vi.mock("@/lib/recovery", () => ({ whenRecoveryIdle: async () => {} }))
vi.mock("./playback-store", () => ({
  usePlaybackStore: { getState: () => ({ isLive: app.isLive }) },
}))
vi.mock("./live-prep-store", () => ({
  useLivePrepStore: { getState: () => ({ phase: app.prep }) },
}))
const settleUnsavedChanges = vi.hoisted(() => vi.fn(async () => true))
vi.mock("@/lib/unsaved-changes", () => ({ settleUnsavedChanges }))

const { useUpdateStore } = await import("./update-store")
const store = () => useUpdateStore.getState()

const UPDATE = { version: "0.3.0", url: "https://example.org" }
let answers: Record<string, () => unknown>
const calls = () => vi.mocked(invoke).mock.calls.map(([command]) => command)

beforeEach(() => {
  vi.stubEnv("DEV", false)
  storage.clear()
  Object.assign(app, { version: "0.2.0", isLive: false, prep: "idle" })
  answers = {
    check_app_update: () => UPDATE,
    download_app_update: () => true,
    install_app_update: () => undefined,
  }
  vi.mocked(invoke).mockReset()
  vi.mocked(invoke).mockImplementation(async (command) => answers[command]?.())
  settleUnsavedChanges.mockReset()
  settleUnsavedChanges.mockResolvedValue(true)
  useUpdateStore.setState(useUpdateStore.getInitialState(), true)
})

describe("the check at startup", () => {
  it("follows the channel of the installed version until one is chosen", async () => {
    app.version = "0.2.0-build.98"
    await store().checkAtStartup()
    expect(invoke).toHaveBeenLastCalledWith("check_app_update", {
      channel: "prerelease",
    })

    await store().setChannel("stable")
    await store().checkAtStartup()
    expect(invoke).toHaveBeenLastCalledWith("check_app_update", {
      channel: "stable",
    })
  })

  it.each([
    ["0.2.0", "stable"],
    ["0.2.0-build.98", "prerelease"],
    ["0.2.0-build.99.dev", "preview"],
  ])("finds the channel of %s", async (version, channel) => {
    app.version = version
    await store().checkAtStartup()
    expect(store().channel).toBe(channel)
  })

  it("offers the update", async () => {
    await store().checkAtStartup()
    expect(store()).toMatchObject({ isOpen: true, available: UPDATE })
    expect(calls()).toEqual(["check_app_update"])
  })

  it.each([{ isLive: true }, { prep: "running" }])(
    "opens nothing over a show (%o)",
    async (state) => {
      Object.assign(app, state)
      await store().checkAtStartup()
      expect(store()).toMatchObject({ isOpen: false, available: UPDATE })
    },
  )

  it("says nothing without a network", async () => {
    answers.check_app_update = () => {
      throw new Error("offline")
    }
    await store().checkAtStartup()
    expect(store()).toMatchObject({ isOpen: false, error: null, phase: "idle" })
  })
})

describe("the installation", () => {
  beforeEach(() => store().check())

  it("downloads, then saves the project, then installs", async () => {
    await store().install()
    expect(calls().slice(1)).toEqual([
      "download_app_update",
      "install_app_update",
    ])
    expect(settleUnsavedChanges).toHaveBeenCalledOnce()
  })

  it("installs nothing once the download is cancelled", async () => {
    answers.download_app_update = () => false
    await store().install()
    expect(calls()).not.toContain("install_app_update")
    expect(store().phase).toBe("available")
  })

  it("keeps the download if the project is not saved", async () => {
    settleUnsavedChanges.mockResolvedValueOnce(false)
    await store().install()
    expect(calls()).not.toContain("install_app_update")
    expect(store().phase).toBe("ready")

    await store().install()
    expect(calls().filter((c) => c === "download_app_update")).toHaveLength(1)
    expect(calls()).toContain("install_app_update")
  })

  it("reports an installation that did not start", async () => {
    answers.install_app_update = () => {
      throw new Error("The show is live")
    }
    await store().install()
    expect(store().phase).toBe("ready")
    expect(store().error).toContain("The show is live")
  })
})
