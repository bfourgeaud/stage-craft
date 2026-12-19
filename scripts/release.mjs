#!/usr/bin/env node
// Used by the `release` job of the CI. See "Releases" in app/README.md.
//
//   node scripts/release.mjs version stable
//   node scripts/release.mjs version prerelease <build number>
//   node scripts/release.mjs version preview <build number>
//       prints the version to build. Every pre-release gets its own, or the
//       installed apps could not tell that a build is newer:
//         VERSION 0.2.0, not published yet -> 0.2.0-build.98 (older than 0.2.0)
//         VERSION 0.2.0, already published -> 0.2.1-build.98 (newer than 0.2.0)
//       A build of `preview` ends with ".dev" (0.2.1-build.98.dev). The build
//       numbers are shared, so a later pre-release is newer than it.
//
//   node scripts/release.mjs manifest <version> <bundle folder> <output folder>
//       writes the update manifests that the app reads (`app_update.rs`) from
//       the signed installer. A stable version also goes to the pre-release
//       channel: it is newer than the pre-releases that led to it. The
//       developer channel only offers the builds of `preview`: those of `main`
//       may not have its latest changes.

import { spawnSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const REPO_URL = "https://github.com/bfourgeaud/stage-craft"
/** Same tag in `release` (ci.yml) and `app_update.rs`. */
const tagOf = (version) => `app-v${version}`

function fail(message) {
  console.error(message)
  process.exit(1)
}

function isPublished(version) {
  const ref = `refs/tags/${tagOf(version)}`
  const git = spawnSync("git", ["ls-remote", "--tags", "origin", ref], {
    cwd: REPO,
    encoding: "utf8",
  })
  if (git.status !== 0) fail(`The tags of the repository cannot be read: ${git.stderr}`)
  return git.stdout.trim() !== ""
}

function version(channel, build) {
  const product = readFileSync(join(REPO, "VERSION"), "utf8").trim()
  const match = product.match(/^(\d+)\.(\d+)\.(\d+)$/)
  if (!match) fail(`VERSION must be x.y.z to publish a release, not "${product}".`)
  const published = isPublished(product)

  if (channel === "stable") {
    if (published) {
      fail(
        `${product} is already published. Raise the version first:\n` +
          "  node scripts/version.mjs set <x.y.z>",
      )
    }
    return product
  }
  if (channel !== "prerelease" && channel !== "preview") {
    fail(`Unknown channel "${channel}".`)
  }
  if (!/^\d+$/.test(build ?? "")) fail("A pre-release needs a build number.")
  const [major, minor, patch] = match.slice(1).map(Number)
  const suffix = channel === "preview" ? ".dev" : ""
  return `${major}.${minor}.${published ? patch + 1 : patch}-build.${build}${suffix}`
}

function manifest(version, bundleFolder, outputFolder) {
  if (!version || !bundleFolder || !outputFolder) {
    fail("Usage: manifest <version> <bundle folder> <output folder>")
  }
  const installer = `StageCraft_${version}_x64-setup.exe`
  const content = JSON.stringify(
    {
      version,
      pub_date: new Date().toISOString(),
      platforms: {
        "windows-x86_64": {
          signature: readFileSync(join(bundleFolder, `${installer}.sig`), "utf8").trim(),
          url: `${REPO_URL}/releases/download/${tagOf(version)}/${installer}`,
        },
      },
    },
    null,
    2,
  )
  mkdirSync(outputFolder, { recursive: true })
  const names = version.endsWith(".dev")
    ? ["preview.json"]
    : version.includes("-")
      ? ["prerelease.json"]
      : ["stable.json", "prerelease.json"]
  for (const name of names) {
    writeFileSync(join(outputFolder, name), `${content}\n`)
    console.log(`${name}: ${version}`)
  }
}

const [command, ...args] = process.argv.slice(2)
if (command === "version") console.log(version(...args))
else if (command === "manifest") manifest(...args)
else fail('Use "version <stable|prerelease|preview> [build]" or "manifest <version> <bundle> <output>".')
