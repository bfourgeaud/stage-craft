import type { Project } from "@/lib/types"
import { v4 as uuid } from "uuid"
import { z } from "zod"

// Objects are "loose": a field this version does not know about (one written by
// a newer version, or a legacy one) is kept and saved back rather than dropped.

const transition = z.looseObject({
  duration: z.number().min(0),
  easing: z.enum(["linear", "ease-in", "ease-out", "ease-in-out"]),
})

const fixtureChannel = z.looseObject({
  offset: z.int().min(0),
  label: z.string(),
  type: z.enum([
    "intensity",
    "red",
    "green",
    "blue",
    "white",
    "pan",
    "tilt",
    "strobe",
    "mode",
    "custom",
    "empty",
  ]),
})

const fixtureChannelGroup = z.looseObject({
  // Some older files have groups without an id, and rendering relies on it.
  id: z.string().default(() => uuid()),
  label: z.string(),
  type: z.literal("group"),
  instances: z.int().min(0),
  channels: z.array(fixtureChannel),
})

const fixture = z.looseObject({
  id: z.string(),
  name: z.string(),
  startChannel: z.int().min(1).max(512),
  channelCount: z.int().min(0),
  layout: z.looseObject({
    type: z.enum(["line", "grid", "circle"]),
    spacing: z.number(),
  }),
  channels: z.array(
    z.discriminatedUnion("type", [fixtureChannel, fixtureChannelGroup]),
  ),
  stagePosition: z.looseObject({ x: z.number(), y: z.number() }).optional(),
})

const preset = z.looseObject({
  id: z.string(),
  label: z.string(),
  // Sparse universe: 0-based channel index -> value (see compressUniverse).
  universe: z.record(
    z
      .string()
      .refine(
        (key) => /^\d+$/.test(key) && Number(key) < 512,
        "is not a DMX channel index (0 to 511)",
      ),
    z.int().min(0).max(255),
  ),
})

const mediaAsset = z.looseObject({
  id: z.string(),
  name: z.string(),
  type: z.enum(["audio", "video", "image"]),
  source: z.enum(["local", "url"]),
  url: z.string(),
  duration: z.number().optional(),
})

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

const sceneNode = z
  .looseObject({
    id: z.string(),
    type: z.enum([
      "light-preset",
      "audio",
      "video",
      "delay",
      "trigger",
      "start",
    ]),
    position: z.looseObject({ x: z.number(), y: z.number() }),
    data: nodeData,
  })
  .refine((node) => node.type === node.data.type, {
    path: ["data", "type"],
    message: "does not match the type of the node",
  })

// React Flow leaves null handles on connections that have no named handle.
const edgeHandle = z
  .string()
  .nullish()
  .transform((handle) => handle ?? undefined)

const sceneEdge = z.looseObject({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  sourceHandle: edgeHandle,
  targetHandle: edgeHandle,
})

const scene = z.looseObject({
  id: z.string(),
  name: z.string(),
  nodes: z.array(sceneNode),
  edges: z.array(sceneEdge),
})

const timestamp = z.string().default(() => new Date().toISOString())

/** What a `.theatre` file must contain. Typed so it cannot drift from `Project`. */
export const projectSchema: z.ZodType<Project> = z.looseObject({
  id: z.string(),
  name: z.string(),
  description: z.string().default(""),
  createdAt: timestamp,
  updatedAt: timestamp,
  fixtures: z.array(fixture).default([]),
  presets: z.array(preset).default([]),
  scenes: z.array(scene).default([]),
  mediaAssets: z.array(mediaAsset).default([]),
})
