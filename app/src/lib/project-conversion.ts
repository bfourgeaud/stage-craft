// What the user sees when a project made before the cues is opened.

import type { ConversionReport } from "@/lib/project-file"
import { showDialog } from "@/lib/stores/dialog-store"

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`

/** The notes first: they are what the user must check. */
export const describeConversion = ({ scenes, notes }: ConversionReport) =>
  [
    ...(notes.length > 0
      ? ["To check:", ...notes.map((note) => `• ${note}`), ""]
      : []),
    ...scenes.map(
      ({ name, cues, gos }) =>
        `${name}: ${plural(cues, "cue")}, ${gos === 0 ? "no GO" : `${gos} GO`}`,
    ),
  ].join("\n")

/**
 * Says that the scenes are now lists of cues. Resolves with true if the user
 * wants to save the project in the new format now.
 */
export const showConversion = async (
  projectName: string,
  report: ConversionReport,
) => {
  const { notes } = report
  const choice = await showDialog({
    title: `"${projectName}" now uses cues`,
    description: [
      "Scenes used to be graphs of nodes. They are now lists of cues, played in order.",
      notes.length > 0
        ? `${plural(notes.length, "point")} must be checked before the show.`
        : "This show plays as before.",
      "The file does not change until you save it, and a copy of the original is kept next to it.",
    ].join(" "),
    details: describeConversion(report),
    severity: notes.length > 0 ? "warning" : "info",
    actions: [
      { id: "later", label: "Not now", variant: "outline" },
      { id: "save", label: "Save with cues" },
    ],
  })
  return choice === "save"
}
