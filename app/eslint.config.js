// ESLint for the frontend. Formatting is Prettier's job (eslint-config-prettier
// turns off the rules that would fight it).
//
// typescript-eslint parses with its own TypeScript 6 (see .pnpmfile.cjs):
// TypeScript 7 has no JS API yet, so there are no type-aware rules. Types are
// checked by `pnpm check`.

import js from "@eslint/js"
import prettier from "eslint-config-prettier"
import reactHooks from "eslint-plugin-react-hooks"
import reactRefresh from "eslint-plugin-react-refresh"
import { defineConfig, globalIgnores } from "eslint/config"
import globals from "globals"
import tseslint from "typescript-eslint"

export default defineConfig([
  globalIgnores(["dist", "src-tauri", "node_modules"]),
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat["recommended-latest"],
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    rules: {
      // Rules of the React Compiler, which the app does not use. Without it,
      // they flag common patterns (a ref holding the latest callback, a state
      // reset when a dialog opens). Turn them back on with the compiler.
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
      "react-hooks/purity": "off",
      "react-hooks/static-components": "off",
      "react-hooks/incompatible-library": "off",
      // `_name` marks a value left unused on purpose.
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  {
    // Node scripts and tool configs.
    files: ["scripts/**/*.{js,mjs}", "*.{js,ts}"],
    languageOptions: { globals: globals.node },
  },
  {
    // shadcn components export their variants next to the component; a
    // context file exports its provider and its hook; main.tsx is the entry.
    // Only fast refresh in development is affected.
    files: ["src/components/ui/**", "src/lib/contexts/**", "src/main.tsx"],
    rules: { "react-refresh/only-export-components": "off" },
  },
  {
    files: ["**/*.test.{ts,tsx}"],
    rules: {
      // Tests reach into fixtures they know are there.
      "@typescript-eslint/no-non-null-assertion": "off",
    },
  },
  prettier,
])
