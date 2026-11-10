#!/usr/bin/env node
// One version number for the whole product, kept in the VERSION file at the
// root of the repository and copied to every place that needs it.
//
//   node scripts/version.mjs                       show every version
//   node scripts/version.mjs check                 fail if the app does not match VERSION
//   node scripts/version.mjs set 1.0.0             set the product version (app)
//   node scripts/version.mjs set 1.0.0 --firmware  also set the firmware version
//
// The app (package.json, Cargo.toml, Cargo.lock, tauri.conf.json) always
// follows VERSION. The firmware keeps its own version unless --firmware is
// given: the app offers a firmware update to every box whose firmware is
// older than the embedded one, so raising it when the firmware did not change
// would ask every user to flash their box for nothing. With --firmware, the
// embedded copy is rebuilt (`app/scripts/bundle-firmware.mjs`, needs
// arduino-cli).

import { spawnSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const VERSION_FILE = join(REPO, "VERSION")
const FIRMWARE = join(REPO, "firmware", "DMX_interface", "DMX_interface.ino")

/** x.y.z, with an optional pre-release (1.0.0-rc.1). No build metadata. */
const APP_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/

/**
 * Every place of the app that holds the version. `pattern` has three groups:
 * what comes before the version, the version, what comes after.
 */
const APP_FILES = [
  {
    path: "app/package.json",
    pattern: /^(\s*"version":\s*")([^"]+)(")/m,
  },
  {
    path: "app/src-tauri/tauri.conf.json",
    pattern: /^(\s*"version":\s*")([^"]+)(")/m,
  },
  {
    // The first `version` after [package], not the ones of the dependencies.
    path: "app/src-tauri/Cargo.toml",
    pattern: /(\[package\][^[]*?^version\s*=\s*")([^"]+)(")/m,
  },
  {
    // Kept in step, or `cargo --locked` fails in CI.
    path: "app/src-tauri/Cargo.lock",
    pattern: /(^name = "stage-craft"\r?\nversion = ")([^"]+)(")/m,
  },
]

const FIRMWARE_PARTS = ["FW_VERSION_MAJOR", "FW_VERSION_MINOR", "FW_VERSION_PATCH"]
const firmwarePattern = (name) =>
  new RegExp(`(const\\s+uint8_t\\s+${name}\\s*=\\s*)(\\d+)(;)`)

const read = (path) => readFileSync(join(REPO, path), "utf8")

function fail(message) {
  console.error(message)
  process.exit(1)
}

function readProductVersion() {
  let text
  try {
    text = readFileSync(VERSION_FILE, "utf8")
  } catch {
    fail("VERSION file not found at the root of the repository.")
  }
  const version = text.trim()
  if (!APP_VERSION.test(version)) {
    fail(`VERSION holds "${version}", which is not a version (x.y.z).`)
  }
  return version
}

function readAppVersion({ path, pattern }) {
  const match = read(path).match(pattern)
  if (!match) fail(`No version found in ${path}.`)
  return match[2]
}

function readFirmwareVersion() {
  const source = readFileSync(FIRMWARE, "utf8")
  return FIRMWARE_PARTS.map((name) => {
    const match = source.match(firmwarePattern(name))
    if (!match) fail(`${name} not found in ${relative(REPO, FIRMWARE)}.`)
    return match[2]
  }).join(".")
}

/** Replaces the version in place, keeping the rest of the file byte for byte. */
function writeVersion(path, pattern, version) {
  const text = read(path)
  if (!pattern.test(text)) fail(`No version found in ${path}.`)
  const updated = text.replace(pattern, (_, before, _old, after) => before + version + after)
  if (updated !== text) writeFileSync(join(REPO, path), updated)
}

function show() {
  const product = readProductVersion()
  console.log(`Product (VERSION)  ${product}`)
  for (const file of APP_FILES) {
    const version = readAppVersion(file)
    const mark = version === product ? "" : "   <- differs from VERSION"
    console.log(`${file.path.padEnd(30)} ${version}${mark}`)
  }
  console.log(`${"firmware (own version)".padEnd(30)} ${readFirmwareVersion()}`)
}

function check() {
  const product = readProductVersion()
  const wrong = APP_FILES.map((file) => [file.path, readAppVersion(file)]).filter(
    ([, version]) => version !== product,
  )
  if (wrong.length > 0) {
    fail(
      `The app version does not match VERSION (${product}):\n` +
        wrong.map(([path, version]) => `  ${path}: ${version}`).join("\n") +
        `\nRun \`node scripts/version.mjs set ${product}\` and commit the result.`,
    )
  }
  console.log(`App version ${product} matches VERSION (firmware ${readFirmwareVersion()}).`)
}

function set(version, withFirmware) {
  if (!version || !APP_VERSION.test(version)) {
    fail(`"${version ?? ""}" is not a version: use x.y.z, e.g. 1.0.0 or 1.0.0-rc.1.`)
  }

  let firmwareParts
  if (withFirmware) {
    // The firmware stores each part in one byte and has no pre-release.
    firmwareParts = version.split(".").map(Number)
    if (version.includes("-") || firmwareParts.some((part) => part > 255)) {
      fail(`The firmware version must be x.y.z with parts up to 255, not "${version}".`)
    }
    // Boxes already on the newer firmware would never be offered this one,
    // and new boxes would get an older firmware than the field: refuse.
    const current = readFirmwareVersion().split(".").map(Number)
    const order = firmwareParts.map((part, i) => part - current[i]).find((d) => d !== 0) ?? 0
    if (order < 0) {
      fail(`The firmware is at ${current.join(".")}: it cannot go back to ${version}.`)
    }
  }

  writeFileSync(VERSION_FILE, `${version}\n`)
  for (const { path, pattern } of APP_FILES) writeVersion(path, pattern, version)
  console.log(`App version set to ${version}.`)

  if (!withFirmware) {
    console.log(`Firmware kept at ${readFirmwareVersion()} (add --firmware to change it).`)
    return
  }

  const firmwarePath = relative(REPO, FIRMWARE)
  FIRMWARE_PARTS.forEach((name, index) =>
    writeVersion(firmwarePath, firmwarePattern(name), String(firmwareParts[index])),
  )
  console.log(`Firmware version set to ${version}. Rebuilding the embedded copy…`)
  const bundle = spawnSync(
    process.execPath,
    [join(REPO, "app", "scripts", "bundle-firmware.mjs")],
    { stdio: "inherit" },
  )
  if (bundle.status !== 0) {
    fail(
      "The embedded firmware could not be rebuilt (is arduino-cli installed?).\n" +
        "Run `node app/scripts/bundle-firmware.mjs` before committing, or CI will fail.",
    )
  }
}

const [command = "show", ...args] = process.argv.slice(2)
switch (command) {
  case "show":
    show()
    break
  case "check":
    check()
    break
  case "set":
    set(
      args.find((arg) => !arg.startsWith("--")),
      args.includes("--firmware"),
    )
    break
  default:
    fail(`Unknown command "${command}". Use show, check or set <version> [--firmware].`)
}
