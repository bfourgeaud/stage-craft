import type { DelayData, Scene, SceneNode } from "@/lib/types"

/** What the engine waits for before the next cue. */
export interface WaitingFor {
  type: "manual" | "time" | "audio-end" | "video-end" | null
  remainingMs?: number
  totalMs?: number
  label?: string
}

export interface SceneRunHooks {
  /**
   * Performs the cue of a node (light, sound, projection, start). A failure is
   * reported through `onError` and the scene goes on with the next cues.
   */
  perform: (node: SceneNode) => Promise<void>
  /** A node starts. `next` lists the nodes it leads to. */
  onNode?: (node: SceneNode, next: string[]) => void
  /** A node is over (its cue played, its delay or trigger passed, or failed). */
  onNodeEnd?: (node: SceneNode) => void
  onWait?: (waitingFor: WaitingFor) => void
  /**
   * The trigger nodes waiting changed (empty: none waits). Kept apart from
   * `onWait`: a trigger can wait on one branch while a delay counts down on
   * another.
   */
  onTriggerChange?: (waitingNodeIds: string[]) => void
  onError?: (node: SceneNode, error: unknown) => void
}

/** Refresh of the delay countdown. */
const DELAY_TICK_MS = 100

/**
 * One playback of a scene graph, from its start node.
 *
 * - The branches leaving a node run in parallel.
 * - A node with several incoming edges (a join) runs **once**, when every
 *   branch leading to it has arrived. Only edges from nodes reachable from the
 *   start count, so an unconnected node never blocks a join.
 * - While paused, nothing new starts and delays freeze; `resume` goes on from
 *   where the scene was.
 * - `cancel` releases every wait (delay, trigger, pause): a cancelled run
 *   leaves no pending promise behind.
 */
export class SceneRun {
  private cancelled = false
  private paused = false
  private resumeWaiters: (() => void)[] = []
  private triggerWaiters: (() => void)[] = []
  private waitingTriggers: string[] = []
  /** Every pending wait, released at once by `cancel`. */
  private wakers = new Set<() => void>()
  private arrivals = new Map<string, number>()
  private readonly nodes: Map<string, SceneNode>
  private readonly outgoing = new Map<string, string[]>()
  private readonly incoming = new Map<string, number>()
  private readonly start: SceneNode | undefined

  constructor(
    readonly scene: Scene,
    private readonly hooks: SceneRunHooks,
  ) {
    this.nodes = new Map(scene.nodes.map((n) => [n.id, n]))
    for (const edge of scene.edges) {
      // An edge to or from a deleted node leads nowhere.
      if (!this.nodes.has(edge.source) || !this.nodes.has(edge.target)) continue
      const targets = this.outgoing.get(edge.source) ?? []
      targets.push(edge.target)
      this.outgoing.set(edge.source, targets)
    }
    this.start = scene.nodes.find((n) => n.type === "start")
    this.countIncomingEdges()
  }

  get isCancelled() {
    return this.cancelled
  }

  get isPaused() {
    return this.paused
  }

  /** Resolves to true when the scene went to its end, false if cancelled. */
  async run(): Promise<boolean> {
    if (!this.start) return false
    await this.visit(this.start)
    return !this.cancelled
  }

  pause() {
    if (this.paused || this.cancelled) return
    this.paused = true
    // Wakes the delays, which stop counting at once.
    this.wakeAll()
  }

  resume() {
    this.paused = false
    this.releaseAll("resume")
  }

  /** Releases every manual trigger waiting. Ignored while paused. */
  trigger(): boolean {
    if (this.paused || this.cancelled || this.triggerWaiters.length === 0) {
      return false
    }
    this.releaseAll("trigger")
    this.waitingTriggers = []
    this.hooks.onTriggerChange?.([])
    return true
  }

  get isWaitingForTrigger() {
    return this.triggerWaiters.length > 0
  }

  cancel() {
    if (this.cancelled) return
    this.cancelled = true
    this.paused = false
    this.releaseAll("resume")
    this.releaseAll("trigger")
    this.wakeAll()
  }

  private wakeAll() {
    for (const wake of [...this.wakers]) wake()
    this.wakers.clear()
  }

  private countIncomingEdges() {
    if (!this.start) return
    // Nodes reachable from the start; edges from elsewhere never arrive.
    const reachable = new Set<string>([this.start.id])
    const queue = [this.start.id]
    while (queue.length > 0) {
      const id = queue.shift() as string
      for (const target of this.outgoing.get(id) ?? []) {
        if (!reachable.has(target)) {
          reachable.add(target)
          queue.push(target)
        }
      }
    }
    for (const id of reachable) {
      for (const target of this.outgoing.get(id) ?? []) {
        this.incoming.set(target, (this.incoming.get(target) ?? 0) + 1)
      }
    }
  }

  private async visit(node: SceneNode): Promise<void> {
    await this.whilePaused()
    if (this.cancelled) return

    const next = this.outgoing.get(node.id) ?? []
    this.hooks.onNode?.(node, next)

    try {
      await this.execute(node)
    } catch (error) {
      if (!this.cancelled) this.hooks.onError?.(node, error)
    }
    if (this.cancelled) return
    this.hooks.onNodeEnd?.(node)

    await Promise.all(next.map((id) => this.arrive(id)))
  }

  /** One branch reaches `id`; the node runs when the last one arrives. */
  private arrive(id: string): Promise<void> {
    const count = (this.arrivals.get(id) ?? 0) + 1
    this.arrivals.set(id, count)
    const node = this.nodes.get(id)
    if (!node || count !== (this.incoming.get(id) ?? 1)) {
      return Promise.resolve()
    }
    return this.visit(node)
  }

  private async execute(node: SceneNode) {
    switch (node.type) {
      case "delay":
        return this.delay(node.data as DelayData)
      case "trigger":
        this.hooks.onWait?.({
          type: "manual",
          label: node.data.label || "Press > to continue",
        })
        await new Promise<void>((resolve) => {
          this.triggerWaiters.push(resolve)
          this.waitingTriggers = [...this.waitingTriggers, node.id]
          this.hooks.onTriggerChange?.(this.waitingTriggers)
        })
        if (!this.cancelled) this.hooks.onWait?.({ type: null })
        return
      default:
        return this.hooks.perform(node)
    }
  }

  /** Counts only the time spent playing: a pause freezes the countdown. */
  private async delay({ duration }: DelayData) {
    const totalMs = Math.max(0, (Number(duration) || 0) * 1000)
    let remainingMs = totalMs
    const report = () =>
      this.hooks.onWait?.({
        type: "time",
        remainingMs,
        totalMs,
        label: `Delay: ${(remainingMs / 1000).toFixed(1)}s`,
      })

    while (remainingMs > 0 && !this.cancelled) {
      if (this.paused) {
        await this.whilePaused()
        continue
      }
      report()
      const tick = Math.min(DELAY_TICK_MS, remainingMs)
      const startedAt = Date.now()
      await this.sleep(tick)
      // Woken early by a pause: only the time really played counts.
      remainingMs -= Date.now() - startedAt
    }
    if (!this.cancelled) this.hooks.onWait?.({ type: null })
  }

  private whilePaused(): Promise<void> {
    if (!this.paused || this.cancelled) return Promise.resolve()
    return new Promise((resolve) => this.resumeWaiters.push(resolve))
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const wake = () => {
        clearTimeout(timer)
        this.wakers.delete(wake)
        resolve()
      }
      const timer = setTimeout(wake, ms)
      this.wakers.add(wake)
    })
  }

  private releaseAll(kind: "resume" | "trigger") {
    const waiters = kind === "resume" ? this.resumeWaiters : this.triggerWaiters
    if (kind === "resume") this.resumeWaiters = []
    else this.triggerWaiters = []
    for (const resolve of waiters) resolve()
  }
}
