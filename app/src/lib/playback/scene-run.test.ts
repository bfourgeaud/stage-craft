import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SceneRun, type SceneRunHooks } from "./scene-run"
import { node, scene } from "./test-scenes"

/** Records the cues played, in order. */
function recorder(overrides: Partial<SceneRunHooks> = {}) {
  const played: string[] = []
  const errors: string[] = []
  const hooks: SceneRunHooks = {
    perform: async (n) => {
      played.push(n.id)
    },
    onError: (n) => errors.push(n.id),
    ...overrides,
  }
  return { played, errors, hooks }
}

/** Lets the pending promises settle, timers included. */
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe("SceneRun", () => {
  it("plays the nodes in the order of the edges", async () => {
    const { played, hooks } = recorder()
    const run = new SceneRun(
      scene(
        [
          node("s", "start"),
          node("light", "light-preset"),
          node("sound", "audio"),
        ],
        ["s>light", "light>sound"],
      ),
      hooks,
    )
    await expect(run.run()).resolves.toBe(true)
    expect(played).toEqual(["s", "light", "sound"])
  })

  it("does nothing without a start node", async () => {
    const { played, hooks } = recorder()
    const run = new SceneRun(scene([node("light", "light-preset")], []), hooks)
    await expect(run.run()).resolves.toBe(false)
    expect(played).toEqual([])
  })

  it("runs a join once, when every branch has arrived", async () => {
    // The shape of the real Passeport.theatre scenes: two cues lead to the
    // same trigger, which leads to three cues that join on another trigger.
    const { played, hooks } = recorder()
    const run = new SceneRun(
      scene(
        [
          node("s", "start"),
          node("sound", "audio"),
          node("light", "light-preset"),
          node("t1", "trigger"),
          node("light2", "light-preset"),
          node("image", "video"),
          node("stop", "audio", { action: "stop" }),
          node("t2", "trigger"),
        ],
        [
          "s>sound",
          "s>light",
          "sound>t1",
          "light>t1",
          "t1>light2",
          "t1>image",
          "t1>stop",
          "light2>t2",
          "image>t2",
          "stop>t2",
        ],
      ),
      hooks,
    )
    const done = run.run()
    await settle()
    expect(played).toEqual(["s", "sound", "light"])
    expect(run.trigger()).toBe(true)
    await settle()
    expect(played).toEqual(["s", "sound", "light", "light2", "image", "stop"])
    expect(run.trigger()).toBe(true)
    await expect(done).resolves.toBe(true)
    // Each cue once.
    expect(new Set(played).size).toBe(played.length)
  })

  it("waits for the slowest branch before a join", async () => {
    const { played, hooks } = recorder()
    const run = new SceneRun(
      scene(
        [
          node("s", "start"),
          node("wait", "delay", { duration: 2 }),
          node("light", "light-preset"),
          node("after", "audio"),
        ],
        ["s>wait", "s>light", "wait>after", "light>after"],
      ),
      hooks,
    )
    const done = run.run()
    await vi.advanceTimersByTimeAsync(1900)
    expect(played).not.toContain("after")
    await vi.advanceTimersByTimeAsync(200)
    expect(played).toContain("after")
    await expect(done).resolves.toBe(true)
  })

  it("ignores edges from nodes not connected to the start", async () => {
    const { played, hooks } = recorder()
    const run = new SceneRun(
      scene(
        [
          node("s", "start"),
          node("orphan", "light-preset"),
          node("light", "light-preset"),
        ],
        ["s>light", "orphan>light"],
      ),
      hooks,
    )
    await expect(run.run()).resolves.toBe(true)
    expect(played).toEqual(["s", "light"])
  })

  it("ignores edges to deleted nodes", async () => {
    const { played, hooks } = recorder()
    const run = new SceneRun(
      scene(
        [node("s", "start"), node("light", "light-preset")],
        ["s>gone", "s>light"],
      ),
      hooks,
    )
    await expect(run.run()).resolves.toBe(true)
    expect(played).toEqual(["s", "light"])
  })

  it("goes on after a cue that fails", async () => {
    const { played, errors, hooks } = recorder()
    const run = new SceneRun(
      scene(
        [
          node("s", "start"),
          node("missing", "audio"),
          node("light", "light-preset"),
        ],
        ["s>missing", "missing>light"],
      ),
      {
        ...hooks,
        perform: async (n) => {
          if (n.id === "missing") throw "File not found"
          played.push(n.id)
        },
      },
    )
    await expect(run.run()).resolves.toBe(true)
    expect(errors).toEqual(["missing"])
    expect(played).toEqual(["s", "light"])
  })

  describe("delay", () => {
    it("waits for its duration and counts down", async () => {
      const waits: (number | undefined)[] = []
      const { played, hooks } = recorder({
        onWait: (w) => w.type === "time" && waits.push(w.remainingMs),
      })
      const run = new SceneRun(
        scene(
          [
            node("s", "start"),
            node("d", "delay", { duration: 1.5 }),
            node("light", "light-preset"),
          ],
          ["s>d", "d>light"],
        ),
        hooks,
      )
      const done = run.run()
      await vi.advanceTimersByTimeAsync(1400)
      expect(played).toEqual(["s"])
      await vi.advanceTimersByTimeAsync(100)
      await expect(done).resolves.toBe(true)
      expect(played).toEqual(["s", "light"])
      expect(waits[0]).toBe(1500)
    })

    it("freezes while paused, then goes on (was: the scene stopped)", async () => {
      const { played, hooks } = recorder()
      const run = new SceneRun(
        scene(
          [
            node("s", "start"),
            node("d", "delay", { duration: 1 }),
            node("light", "light-preset"),
          ],
          ["s>d", "d>light"],
        ),
        hooks,
      )
      const done = run.run()
      await vi.advanceTimersByTimeAsync(500)
      run.pause()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(played).toEqual(["s"])
      run.resume()
      await vi.advanceTimersByTimeAsync(450)
      expect(played).toEqual(["s"])
      await vi.advanceTimersByTimeAsync(100)
      expect(played).toEqual(["s", "light"])
      await expect(done).resolves.toBe(true)
    })
  })

  describe("pause", () => {
    it("holds the next cues until resumed (was: they were lost)", async () => {
      let release!: () => void
      const { played, hooks } = recorder()
      const run = new SceneRun(
        scene(
          [
            node("s", "start"),
            node("slow", "audio"),
            node("light", "light-preset"),
          ],
          ["s>slow", "slow>light"],
        ),
        {
          ...hooks,
          perform: async (n) => {
            played.push(n.id)
            // A sound that takes time to open.
            if (n.id === "slow") await new Promise<void>((r) => (release = r))
          },
        },
      )
      const done = run.run()
      await settle()
      run.pause()
      release()
      await settle()
      expect(played).toEqual(["s", "slow"])
      run.resume()
      await expect(done).resolves.toBe(true)
      expect(played).toEqual(["s", "slow", "light"])
    })

    it("ignores a trigger while paused", async () => {
      const { played, hooks } = recorder()
      const run = new SceneRun(
        scene(
          [
            node("s", "start"),
            node("t", "trigger"),
            node("light", "light-preset"),
          ],
          ["s>t", "t>light"],
        ),
        hooks,
      )
      const done = run.run()
      await settle()
      run.pause()
      expect(run.trigger()).toBe(false)
      run.resume()
      await settle()
      expect(played).toEqual(["s"])
      expect(run.trigger()).toBe(true)
      await expect(done).resolves.toBe(true)
      expect(played).toEqual(["s", "light"])
    })
  })

  it("reports when each node starts and ends", async () => {
    const events: string[] = []
    const { hooks } = recorder({
      onNode: (n) => events.push(`start ${n.id}`),
      onNodeEnd: (n) => events.push(`end ${n.id}`),
    })
    const run = new SceneRun(
      scene(
        [
          node("s", "start"),
          node("t", "trigger"),
          node("light", "light-preset"),
        ],
        ["s>t", "t>light"],
      ),
      hooks,
    )
    const done = run.run()
    await settle()
    expect(events).toEqual(["start s", "end s", "start t"])
    run.trigger()
    await done
    expect(events).toEqual([
      "start s",
      "end s",
      "start t",
      "end t",
      "start light",
      "end light",
    ])
  })

  describe("trigger", () => {
    it("reports which triggers wait, then none", async () => {
      const changes: string[][] = []
      const { hooks } = recorder({
        onTriggerChange: (ids) => changes.push(ids),
      })
      const run = new SceneRun(
        scene(
          [node("s", "start"), node("t1", "trigger"), node("t2", "trigger")],
          ["s>t1", "s>t2"],
        ),
        hooks,
      )
      const done = run.run()
      await settle()
      expect(run.isWaitingForTrigger).toBe(true)
      run.trigger()
      await done
      expect(changes).toEqual([["t1"], ["t1", "t2"], []])
    })

    it("does nothing when no trigger waits", () => {
      const { hooks } = recorder()
      const run = new SceneRun(scene([node("s", "start")], []), hooks)
      expect(run.trigger()).toBe(false)
    })
  })

  describe("cancel", () => {
    it("ends a run waiting on a trigger, without playing the rest", async () => {
      const { played, hooks } = recorder()
      const run = new SceneRun(
        scene(
          [
            node("s", "start"),
            node("t", "trigger"),
            node("light", "light-preset"),
          ],
          ["s>t", "t>light"],
        ),
        hooks,
      )
      const done = run.run()
      await settle()
      run.cancel()
      // Was: the promise of the trigger never resolved.
      await expect(done).resolves.toBe(false)
      expect(played).toEqual(["s"])
    })

    it("ends a run in a delay or paused at once", async () => {
      const { played, hooks } = recorder()
      const run = new SceneRun(
        scene(
          [
            node("s", "start"),
            node("d", "delay", { duration: 60 }),
            node("light", "light-preset"),
          ],
          ["s>d", "d>light"],
        ),
        hooks,
      )
      const done = run.run()
      await vi.advanceTimersByTimeAsync(1000)
      run.pause()
      run.cancel()
      await expect(done).resolves.toBe(false)
      expect(played).toEqual(["s"])
      expect(vi.getTimerCount()).toBe(0)
    })

    it("does not report the error of a cue cancelled while running", async () => {
      const { errors, hooks } = recorder()
      let fail!: (e: unknown) => void
      const run = new SceneRun(
        scene([node("s", "start"), node("sound", "audio")], ["s>sound"]),
        {
          ...hooks,
          perform: (n) =>
            n.id === "sound"
              ? new Promise<void>((_, reject) => (fail = reject))
              : Promise.resolve(),
        },
      )
      const done = run.run()
      await settle()
      run.cancel()
      fail("stopped")
      await expect(done).resolves.toBe(false)
      expect(errors).toEqual([])
    })
  })
})
