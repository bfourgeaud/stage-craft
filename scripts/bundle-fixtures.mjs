// Bundles the fixtures of the Open Fixture Library with the app, so that they
// are available without an internet connection.
//
//   git clone --depth 1 https://github.com/OpenLightingProject/open-fixture-library.git <folder>
//   node scripts/bundle-fixtures.mjs <folder>
//   cd app && pnpm test ofl      # converts every mode of every fixture
import { execFileSync } from "node:child_process"
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { gzipSync } from "node:zlib"

const source = process.argv[2]
if (!source) {
  console.error("Usage: node scripts/bundle-fixtures.mjs <open-fixture-library>")
  process.exit(1)
}
const target = fileURLToPath(
  new URL("../app/public/open-fixture-library/", import.meta.url),
)
const read = (file) => JSON.parse(readFileSync(file, "utf8"))
const git = (...args) =>
  execFileSync("git", ["-C", source, ...args], { encoding: "utf8" }).trim()

const root = path.join(source, "fixtures")
const manufacturerData = read(path.join(root, "manufacturers.json"))
const manufacturers = {}
const fixtures = []
const folders = readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()

for (const manufacturer of folders) {
  const files = readdirSync(path.join(root, manufacturer))
    .filter((file) => file.endsWith(".json"))
    .sort()
  for (const file of files) {
    const fixture = read(path.join(root, manufacturer, file))
    // A renamed fixture: the new one is in the library too.
    if (fixture.redirectTo) continue
    for (const unused of ["$schema", "links", "meta", "rdm", "helpWanted"]) {
      delete fixture[unused]
    }
    manufacturers[manufacturer] = manufacturerData[manufacturer].name
    fixtures.push({
      key: `${manufacturer}/${path.basename(file, ".json")}`,
      ...fixture,
    })
  }
}

const library = {
  commit: git("rev-parse", "HEAD"),
  date: git("log", "-1", "--format=%cs"),
  manufacturers,
  fixtures,
}
mkdirSync(target, { recursive: true })
// Not ".gz": some web servers decompress it on their own.
const data = gzipSync(JSON.stringify(library), { level: 9 })
writeFileSync(path.join(target, "fixtures.bin"), data)
writeFileSync(
  path.join(target, "LICENSE.txt"),
  `Fixture definitions from the Open Fixture Library
https://open-fixture-library.org

${readFileSync(path.join(source, "LICENSE"), "utf8").replaceAll("\r\n", "\n")}`,
)
console.log(
  `${fixtures.length} fixtures (${library.date}), ${Math.round(data.length / 1024)} KB`,
)
