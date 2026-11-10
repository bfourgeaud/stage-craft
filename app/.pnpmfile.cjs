// TypeScript 7 (the native compiler used by `tsc`) no longer exposes the
// JavaScript API that typescript-eslint is built on. The typescript-eslint
// packages get their own TypeScript 6 instead of the project's: their peer
// dependency on `typescript` becomes a regular one.
//
// ESLint only parses with it (no type-aware rules), so it never disagrees
// with `tsc` on types. Remove this file once typescript-eslint supports
// TypeScript 7.

const LINT_TYPESCRIPT = "~6.0.3"

const usesOwnTypeScript = (name) =>
  name === "typescript-eslint" ||
  name.startsWith("@typescript-eslint/") ||
  name === "ts-api-utils"

function readPackage(pkg) {
  if (usesOwnTypeScript(pkg.name) && pkg.peerDependencies?.typescript) {
    delete pkg.peerDependencies.typescript
    if (pkg.peerDependenciesMeta) delete pkg.peerDependenciesMeta.typescript
    pkg.dependencies = { ...pkg.dependencies, typescript: LINT_TYPESCRIPT }
  }
  return pkg
}

module.exports = { hooks: { readPackage } }
