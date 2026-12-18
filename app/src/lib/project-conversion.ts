// What the user sees when a project made before the single list of cues is
// opened.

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
 * Says that the show is now one list of cues. Resolves with true if the user
 * wants to save the project in the new format now.
 */
export const showConversion = async (
  projectName: string,
  report: ConversionReport,
) => {
  const { notes } = report
  const choice = await showDialog({
    title: `"${projectName}" is now one list of cues`,
    description: [
      "The cues play in order, from one scene to the next, and GO plays the next one. The GO that ended a scene now starts the first cue of the scene after it.",
      notes.length > 0
        ? `${plural(notes.length, "point")} must be checked before the show.`
        : "This show plays as before.",
      "The file does not change until you save it, and a copy of the original is kept next to it.",
    ].join(" "),
    details: describeConversion(report),
    severity: notes.length > 0 ? "warning" : "info",
    actions: [
      { id: "later", label: "Not now", variant: "outline" },
      { id: "save", label: "Save in the new format" },
    ],
  })
  return choice === "save"
}
