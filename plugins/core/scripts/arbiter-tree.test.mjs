import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, gitProject, runScript } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'arbiter-tree.mjs')

test('the export holds the named commit’s files only: no git dir, no later commit, nothing untracked', () => {
  // Given a branch whose judged commit a later commit changed, with an untracked pack beside it
  const dir = gitProject({ 'docs/adr/0001-money.md': 'Money is integer cents.\n' }, { 'src/cart.ts': 'export const total = 0\n' })
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'Total the cart')
  const judged = git(dir, 'rev-parse', 'HEAD')
  writeFileSync(join(dir, 'src', 'cart.ts'), 'export const total = 1\n')
  writeFileSync(join(dir, 'src', 'later.ts'), 'export const later = true\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'Apply position 1')
  writeFileSync(join(dir, 'pack.md'), '| id |\n')

  // When the judged commit is exported
  const { status, stdout } = runScript(SCRIPT, dir, ['--commit', judged], { TMPDIR: tempDir('arbiter-tmp-') })

  // Then it prints a directory outside the repo holding the judged commit's files, and nothing else
  assert.equal(status, 0, stdout)
  const tree = stdout.trim()
  assert.ok(!tree.startsWith(dir), tree)
  assert.deepEqual(readdirSync(tree, { recursive: true }).sort(), ['docs', 'docs/adr', 'docs/adr/0001-money.md', 'src', 'src/cart.ts'])
  assert.equal(readFileSync(join(tree, 'src', 'cart.ts'), 'utf8'), 'export const total = 0\n')
  assert.equal(existsSync(join(tree, '.git')), false)
})

test('the export holds the whole commit when run from a subfolder of the repo', () => {
  // Given a repo whose ADRs sit beside the subfolder the export is run from
  const dir = gitProject({ 'docs/adr/0001-money.md': 'Money is integer cents.\n', 'web/src/cart.ts': 'export const total = 0\n' })
  const head = git(dir, 'rev-parse', 'HEAD')

  // When the commit is exported from web/
  const { status, stdout } = runScript(SCRIPT, join(dir, 'web'), ['--commit', head], { TMPDIR: tempDir('arbiter-tmp-') })

  // Then the export holds the repo's ADRs too
  assert.equal(status, 0, stdout)
  assert.deepEqual(readdirSync(stdout.trim(), { recursive: true }).sort(), ['docs', 'docs/adr', 'docs/adr/0001-money.md', 'web', 'web/src', 'web/src/cart.ts'])
})

test('the export stops without a commit, so it never exports HEAD by default', () => {
  // Given a repo
  const dir = gitProject({ 'a.txt': 'a\n' })

  // When it is run with no --commit
  const { status, stdout } = runScript(SCRIPT, dir, [], { TMPDIR: tempDir('arbiter-tmp-') })

  // Then it stops, asking for the commit the positions were judged on
  assert.deepEqual([status, stdout], [1, 'STOP: usage: arbiter-tree.mjs --commit <sha>, the commit both positions were judged on.\n'])
})

test('the export stops on a commit the repo does not hold', () => {
  // Given a repo
  const dir = gitProject({ 'a.txt': 'a\n' })

  // When a commit it lacks is exported
  const { status, stdout } = runScript(SCRIPT, dir, ['--commit', 'f'.repeat(40)], { TMPDIR: tempDir('arbiter-tmp-') })

  // Then it stops, naming the commit
  assert.deepEqual([status, stdout], [1, `STOP: no commit ${'f'.repeat(40)} in this repo.\n`])
})
