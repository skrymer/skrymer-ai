import js from "@eslint/js"
import globals from "globals"
import tseslint from "typescript-eslint"
import { defineConfig, globalIgnores } from "eslint/config"
import { shellRules } from "./eslint/shell-rules.mjs"

export default defineConfig([
  globalIgnores(["out", "bundle", "dist", "test-results", "playwright-report"]),
  {
    files: ["**/*.{ts,js}"],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  ...shellRules(),
])
