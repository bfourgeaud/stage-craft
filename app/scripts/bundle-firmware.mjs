#!/usr/bin/env node
// Compiles firmware/DMX_interface into app/src-tauri/firmware, where the app
// embeds it for the "update firmware" feature.
//
//   node app/scripts/bundle-firmware.mjs           build and copy the firmware
//   node app/scripts/bundle-firmware.mjs --check   fail if the copy is out of date
//
// Set ARDUINO_CLI to use a specific arduino-cli executable.

import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, extname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const SKETCH = join(REPO, "firmware", "DMX_interface")
const BUNDLE = join(REPO, "app", "src-tauri", "firmware")
const MANIFEST = join(BUNDLE, "firmware.json")
const FQBN = "arduino:avr:nano"

const readSource = (file) => readFileSync(file, "utf8").replace(/\r/g, "")

function sourceHash() {
  const hash = createHash("sha256")
  const files = readdirSync(SKETCH)
    .filter((name) => [".ino", ".h", ".cpp"].includes(extname(name)))
    .sort()
  for (const name of files) {
    hash.update(name)
    hash.update(readSource(join(SKETCH, name)))
  }
  return hash.digest("hex")
}

function firmwareVersion() {
  const source = readSource(join(SKETCH, "DMX_interface.ino"))
  const part = (name) => {
    const match = source.match(new RegExp(`${name}\\s*=\\s*(\\d+)`))
    if (!match) throw new Error(`${name} not found in DMX_interface.ino`)
    return match[1]
  }
  return ["FW_VERSION_MAJOR", "FW_VERSION_MINOR", "FW_VERSION_PATCH"]
    .map(part)
    .join(".")
}

function findArduinoCli() {
  if (process.env.ARDUINO_CLI) return process.env.ARDUINO_CLI
  const bundledWithIde = join(
    process.env.LOCALAPPDATA ?? "",
    "Programs/Arduino IDE/resources/app/lib/backend/resources/arduino-cli.exe",
  )
  return existsSync(bundledWithIde) ? bundledWithIde : "arduino-cli"
}

function check() {
  const manifest = existsSync(MANIFEST)
    ? JSON.parse(readFileSync(MANIFEST, "utf8"))
    : null
  if (
    manifest?.sourceHash !== sourceHash() ||
    manifest?.version !== firmwareVersion()
  ) {
    console.error(
      "The firmware embedded in the app is out of date.\n" +
        "Run `node app/scripts/bundle-firmware.mjs` and commit the result.",
    )
    process.exit(1)
  }
  console.log(`Embedded firmware ${manifest.version} is up to date.`)
}

function bundle() {
  const output = mkdtempSync(join(tmpdir(), "stagecraft-firmware-"))
  try {
    const result = spawnSync(
      findArduinoCli(),
      ["compile", "--fqbn", FQBN, "--output-dir", output, SKETCH],
      { stdio: "inherit" },
    )
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)

    mkdirSync(BUNDLE, { recursive: true })
    copyFileSync(
      join(output, "DMX_interface.ino.hex"),
      join(BUNDLE, "DMX_interface.hex"),
    )
  } finally {
    rmSync(output, { recursive: true, force: true })
  }

  const version = firmwareVersion()
  writeFileSync(
    MANIFEST,
    `${JSON.stringify({ version, sourceHash: sourceHash() }, null, 2)}\n`,
  )
  console.log(`Embedded firmware ${version} in ${BUNDLE}.`)
}

if (process.argv.includes("--check")) check()
else bundle()
