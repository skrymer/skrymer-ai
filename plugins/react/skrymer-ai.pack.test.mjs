import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pack from './skrymer-ai.pack.mjs'

/** A `read` over a root holding [files], a map of root-relative path to content. */
const rootOf = (files) => (file) => files[file] ?? null

test('a root on ESLint flat config lints its staged files', () => {
  // Given a root with an eslint.config.js and no lint-staged
  const read = rootOf({ 'eslint.config.js': 'export default []', 'package.json': '{}' })

  // When its pre-commit lint is computed
  const found = pack.lint(read)

  // Then ESLint runs on the staged files, quiet about the ones it ignores
  assert.deepEqual(found, [['pnpm', 'exec', 'eslint', '--no-warn-ignored', '{staged}']])
})

test('a root on a legacy .eslintrc runs its own lint script, since that ESLint has no --no-warn-ignored', () => {
  // Given a root with an .eslintrc.json and no flat config or lint-staged
  const read = rootOf({ '.eslintrc.json': '{}', 'package.json': '{}' })

  // When its pre-commit lint is computed
  const found = pack.lint(read)

  // Then the root's lint script runs instead
  assert.deepEqual(found, [['pnpm', 'lint']])
})

test('the pack declares a default architecture, whose doc opens with its heading and states its rules', () => {
  // Given the pack's declared architecture
  const { title, doc } = pack.architecture
  const path = join(dirname(fileURLToPath(import.meta.url)), doc)

  // When its doc is read
  const text = existsSync(path) ? readFileSync(path, 'utf8') : ''

  // Then it has a title, and a doc with one heading and a list of rules for setup to put in the project's ADR
  assert.ok(title.trim())
  assert.match(text, /^# .+\n\n/)
  assert.match(text, /^- \*\*.+\*\*/m)
})
