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

test('the pack declares its Dockerfile template, its .dockerignore, its nginx config and its app service', () => {
  // Given the pack's container declaration and a Vite app on pnpm
  const { dockerfile, dockerignore, files, service } = pack.container
  const root = { 'package.json': JSON.stringify({ devDependencies: { vite: '^7.0.0' } }), 'pnpm-lock.yaml': '' }
  const read = (file) => root[file] ?? null

  // When its Dockerfile and nginx config are rendered with a backend to proxy to
  const text = dockerfile(read, [], { manager: 'pnpm', files: Object.keys(root) })
  const [conf] = files({ read, apis: [{ name: 'backend', port: 8080 }] })

  // Then the image builds with pnpm and serves from unprivileged nginx, the config proxies /api/, and the app service is the frontend
  assert.match(text, /^FROM nginxinc\/nginx-unprivileged:1\.30-alpine$/m)
  assert.match(text, /pnpm install --frozen-lockfile/)
  assert.ok(dockerignore.split('\n').includes('**/node_modules/'))
  assert.equal(conf.path, 'nginx.conf')
  assert.match(conf.content, /set \$api http:\/\/backend:8080;/)
  assert.deepEqual([service.name, service.port, service.healthcheck.test[0]], ['frontend', 8080, 'CMD-SHELL'])
})
