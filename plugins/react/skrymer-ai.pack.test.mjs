import { test } from 'node:test'
import assert from 'node:assert/strict'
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

test('check runs the architecture check through a pinned dlx, over the whole root, printing each rule’s remedy', () => {
  // Given the pack's check commands

  // When the architecture check is picked out
  const found = pack.check.find((command) => command.includes('depcruise'))

  // Then it fetches exact versions of dependency-cruiser and the TypeScript it parses with, and prints long errors
  assert.deepEqual(found, ['pnpm', 'dlx', '--package', 'dependency-cruiser@18.9.0', '--package', 'typescript@6.0.3', 'depcruise', '--output-type', 'err-long', '.'])
})

test('each rule of the starter dependency-cruiser config fails with a comment naming its remedy', async () => {
  // Given the starter config the pack ships
  const { template } = pack.architectures.find((variant) => variant.default)
  const { forbidden } = (await import(join(dirname(fileURLToPath(import.meta.url)), template))).default

  // When its rules are read

  // Then there are rules, each an error with its own name, and each comment says what to do instead
  assert.ok(forbidden.length > 0)
  assert.equal(new Set(forbidden.map(({ name }) => name)).size, forbidden.length)
  for (const { name, severity, comment } of forbidden) {
    assert.equal(severity, 'error', name)
    assert.match(comment, /\b(?:Import|Move|Call|Export)\b/, name)
  }
})
