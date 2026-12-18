// Scenes of project files up to version 2: a graph of nodes wired together.
// Only used to convert them to cues when such a file is opened.

import { transition } from "@/lib/project-schema"
import type { SeparateScene } from "@/lib/scene-chain"
import type { Cue, CueAction } from "@/lib/types"
import { v4 as uuid } from "uuid"
import { z } from "zod"

const volume = z.number().min(0).max(1)
const mediaAction = z.enum(["play", "pause", "stop"])

const nodeData = z.discriminatedUnion("type", [
  z.looseObject({
    type: z.literal("light-preset"),
    label: z.string(),
    presetId: z.string().optional(),
    transition: transition.optional(),
  }),
  z.looseObject({
    type: z.literal("audio"),
    label: z.string(),
    assetId: z.string().optional(),
    volume,
    loop: z.boolean(),
    action: mediaAction,
    transition: transition.optional(),
  }),
  z.looseObject({
    type: z.literal("video"),
    label: z.string(),
    mode: z.enum(["video", "image", "color"]).optional(),
    assetId: z.string().optional(),
    color: z.string().optional(),
    volume,
    loop: z.boolean(),
    action: mediaAction,
    transition: transition.optional(),
  }),
  z.looseObject({
    type: z.literal("delay"),
    label: z.string(),
    duration: z.number().min(0),
  }),
  z.looseObject({
    type: z.literal("trigger"),
    label: z.string(),
    helpText: z.string().optional(),
  }),
  z.looseObject({
    type: z.literal("start"),
    label: z.string(),
    autoFollow: z.boolean(),
    stopMedia: z.boolean(),
    instructions: z.string().optional(),
  }),
])

const sceneGraph = z.looseObject({
  id: z.string(),
  name: z.string(),
  nodes: z.array(z.looseObject({ id: z.string(), data: nodeData })),
  edges: z.array(z.looseObject({ source: z.string(), target: z.string() })),
})

export const sceneGraphsSchema = z.object({ scenes: z.array(sceneGraph) })

export type SceneGraph = z.infer<typeof sceneGraph>
type GraphNode = SceneGraph["nodes"][number]

/** Names given by the editor: they say nothing a cue does not already show. */
const DEFAULT_LABELS = new Set([
  "Light Preset",
  "Audio Cue",
  "Video Cue",
  "Projection Cue",
  "Manual Trigger",
  "Trigger",
])

const customLabel = (label: string) =>
  label.trim() && !DEFAULT_LABELS.has(label.trim()) ? label.trim() : undefined

/**
 * A moment of the scene: `stage` counts the GO before it, `at` the seconds
 * since the last one (or since the start of the scene).
 */
interface Moment {
  stage: number
  at: number
}

const isLater = (a: Moment, b: Moment) =>
  a.stage !== b.stage ? a.stage > b.stage : a.at > b.at

const round = (seconds: number) => Math.round(seconds * 1000) / 1000

/**
 * Turns the graph of a scene into a list of cues that plays the same way.
 *
 * In a graph, only the triggers and the delays take time. So every action has
 * a known moment: which GO it follows, and how long after it. Sorting the
 * actions by moment gives the cues: one "go" cue per GO, then one "follow" cue
 * per later moment.
 *
 * The one thing a list cannot do is wait for GO on one branch while another
 * branch counts down. Such a scene is converted in sequence, with a note.
 */
export function convertSceneGraph(graph: SceneGraph): {
  scene: SeparateScene
  notes: string[]
} {
  const { nodes, edges, ...kept } = graph
  const notes: string[] = []
  const start = nodes.find((node) => node.data.type === "start")

  const order = playOrder(nodes, edges, start, notes)

  // When each node ends, from the nodes before it.
  const ends = new Map<string, Moment>()
  const actions: { moment: Moment; action: CueAction }[] = []
  const triggers: { moment: Moment; node: GraphNode }[] = []
  const newFades: string[] = []
  for (const { node, previous } of order) {
    const moment = previous
      .map((id) => ends.get(id)!)
      .reduce((a, b) => (isLater(b, a) ? b : a), { stage: 0, at: 0 })
    const { data } = node
    switch (data.type) {
      case "start":
        ends.set(node.id, moment)
        break
      case "delay":
        ends.set(node.id, { ...moment, at: round(moment.at + data.duration) })
        break
      case "trigger":
        triggers.push({ moment, node })
        ends.set(node.id, { stage: moment.stage + 1, at: 0 })
        break
      default: {
        const { label, ...settings } = data
        const action: CueAction = { ...settings, id: node.id }
        if (action.type === "audio" && action.transition?.duration) {
          newFades.push(customLabel(label) ?? action.action)
        }
        // Pausing a video has never faded anything.
        if (action.type === "video" && action.action === "pause") {
          delete action.transition
        }
        const name = customLabel(label)
        if (name) action.label = name
        actions.push({ moment, action })
        ends.set(node.id, moment)
      }
    }
  }

  /** When everything before the next GO is over. */
  const lengthOf = (stage: number) =>
    Math.max(
      0,
      ...[...ends.values()].filter((m) => m.stage === stage).map((m) => m.at),
      ...triggers
        .filter((t) => t.moment.stage === stage)
        .map((t) => t.moment.at),
    )

  if (triggers.some(({ moment }) => moment.at < lengthOf(moment.stage))) {
    notes.push(
      "it waited for GO while a delay was still running. Its steps now play one after the other: check their order.",
    )
  }

  if (newFades.length > 0) {
    notes.push(
      `the fades set on its sounds (${newFades.join(", ")}) were ignored until now, and are now applied.`,
    )
  }

  const cues: Cue[] = []
  const stages = Math.max(0, ...[...ends.values()].map((m) => m.stage))
  for (let stage = 0; stage <= stages; stage++) {
    const inStage = actions.filter(({ moment }) => moment.stage === stage)
    const actionsAt = (at: number) =>
      inStage.filter(({ moment }) => moment.at === at).map((a) => a.action)

    if (stage > 0) {
      // Several triggers waiting together were all released by the same GO.
      cues.push(
        goCue(
          triggers
            .filter(({ moment }) => moment.stage === stage - 1)
            .map(({ node }) => node),
          actionsAt(0),
        ),
      )
    } else if (actionsAt(0).length > 0) {
      cues.push(followCue(0, actionsAt(0)))
    }

    // The end of the last delay counts too: what comes next waits for it.
    const later = new Set([...inStage.map((a) => a.moment.at), lengthOf(stage)])
    let last = 0
    for (const at of [...later].filter((t) => t > 0).sort((a, b) => a - b)) {
      cues.push(followCue(round(at - last), actionsAt(at)))
      last = at
    }
  }

  const settings = start?.data.type === "start" ? start.data : undefined
  const instructions = settings?.instructions?.trim()
  return {
    scene: {
      ...kept,
      autoFollow: settings?.autoFollow ?? false,
      stopMedia: settings?.stopMedia ?? false,
      ...(instructions ? { instructions } : {}),
      cues,
    },
    notes,
  }
}

const followCue = (delay: number, actions: CueAction[]): Cue => ({
  id: uuid(),
  trigger: { type: "follow", delay },
  actions,
})

const goCue = (triggers: GraphNode[], actions: CueAction[]): Cue => {
  const lines = new Set<string>()
  const labels = new Set<string>()
  for (const { data } of triggers) {
    if (data.type !== "trigger") continue
    if (data.helpText?.trim()) lines.add(data.helpText.trim())
    const label = customLabel(data.label)
    if (label) labels.add(label)
  }
  return {
    id: uuid(),
    ...(labels.size > 0 ? { label: [...labels].join(" / ") } : {}),
    trigger: {
      type: "go",
      ...(lines.size > 0 ? { line: [...lines].join(" / ") } : {}),
    },
    actions,
  }
}

/**
 * The nodes the old engine played, in an order where each one comes after all
 * the nodes leading to it. The others (not linked to the start, or caught in a
 * loop) never played: they are left out, and said so.
 */
function playOrder(
  nodes: GraphNode[],
  edges: SceneGraph["edges"],
  start: GraphNode | undefined,
  notes: string[],
) {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const next = new Map(nodes.map((node) => [node.id, new Set<string>()]))
  for (const { source, target } of edges) {
    // Real files hold edges to deleted nodes, and the same edge twice.
    if (byId.has(target)) next.get(source)?.add(target)
  }

  let roots = start ? [start.id] : []
  if (!start) {
    notes.push(
      "it had no Start node and could not be played. Check its cues before using it.",
    )
    const targets = new Set([...next.values()].flatMap((ids) => [...ids]))
    roots = nodes.map((n) => n.id).filter((id) => !targets.has(id))
  }

  const reachable = new Set(roots)
  for (const id of reachable) next.get(id)!.forEach((t) => reachable.add(t))
  const previous = new Map([...reachable].map((id) => [id, [] as string[]]))
  for (const id of reachable) {
    for (const target of next.get(id)!) previous.get(target)!.push(id)
  }

  const missing = new Map(
    [...reachable].map((id) => [id, previous.get(id)!.length]),
  )
  const order = roots.filter((id) => missing.get(id) === 0)
  for (const id of order) {
    for (const target of next.get(id)!) {
      const left = missing.get(target)! - 1
      missing.set(target, left)
      if (left === 0) order.push(target)
    }
  }

  const played = new Set(order)
  const dropped = nodes.filter((n) => !played.has(n.id))
  if (dropped.length > 0) {
    notes.push(
      `${dropped.map((n) => `"${n.data.label}"`).join(", ")} never played (not linked to the start) and ${dropped.length > 1 ? "were" : "was"} left out.`,
    )
  }
  return order.map((id) => ({
    node: byId.get(id)!,
    previous: previous.get(id)!,
  }))
}
