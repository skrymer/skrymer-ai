import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GIT_ENV, git, gitProject } from './git-fixture.mjs'

const SCRIPTS = dirname(fileURLToPath(import.meta.url))
const HOOK = join(SCRIPTS, 'pre-compact.mjs')
const CONTENTS = readFileSync(join(SCRIPTS, '..', 'reference', 'handoff-contents.md'), 'utf8')

/** Runs the hook for a compaction of [trigger] in [dir], or on raw [input] when given. */
function runHook(dir, trigger, input = JSON.stringify({ hook_event_name: 'PreCompact', trigger, custom_instructions: null, cwd: dir })) {
  const result = spawnSync('node', [HOOK], { input, cwd: dir, encoding: 'utf8', env: { ...process.env, ...GIT_ENV, CLAUDE_PROJECT_DIR: dir } })
  return { status: result.status, stdout: result.stdout }
}

/** The bullet lines of the handoff contents, the part both the skill and the hook carry. */
const bullets = CONTENTS.split('\n').filter((line) => line.startsWith('- '))

test('an automatic or manual compaction is told to write its summary as a handoff, item by item', () => {
  // Given a project on a branch that names no issue
  const dir = gitProject({ 'README.md': '\n' })

  // When each kind of compaction runs
  const outputs = ['auto', 'manual'].map((trigger) => runHook(dir, trigger))

  // Then each exits 0 and asks for every item a handoff carries, in plain text under the cap
  for (const { status, stdout } of outputs) {
    assert.equal(status, 0)
    assert.match(stdout, /^Write this summary as a handoff for the session that continues after the compaction\./)
    assert.ok(bullets.length > 0)
    for (const bullet of bullets) assert.ok(stdout.includes(bullet), `missing: ${bullet}`)
    assert.doesNotMatch(stdout, /on issue #/)
    assert.ok(stdout.length < 10_000)
  }
})

test('a compaction on an issue branch names the issue and the branch', () => {
  // Given a project on the branch of issue 42
  const dir = gitProject({ 'README.md': '\n' })
  git(dir, 'switch', '-qc', '42-cart-total')

  // When it compacts
  const { stdout } = runHook(dir, 'auto')

  // Then the instructions say which issue and branch the work is on
  assert.match(stdout, /^The work is on issue #42, branch 42-cart-total\.$/m)
})

test('unreadable input still gets the handoff instructions, and never blocks the compaction', () => {
  // Given a project
  const dir = gitProject({ 'README.md': '\n' })

  // When the hook gets input that is not JSON
  const { status, stdout } = runHook(dir, 'auto', 'not json')

  // Then it exits 0 with the instructions
  assert.equal(status, 0)
  assert.match(stdout, /^Write this summary as a handoff/)
})

test('the handoff skill points at the same contents the compaction is given', () => {
  // Given the handoff skill
  const skill = readFileSync(join(SCRIPTS, '..', 'skills', 'handoff', 'SKILL.md'), 'utf8')

  // Then it links to the shared contents rather than listing its own
  assert.match(skill, /\]\(\.\.\/\.\.\/reference\/handoff-contents\.md\)/)
})
