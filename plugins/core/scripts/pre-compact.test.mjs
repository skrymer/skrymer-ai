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

/** The handoff contents from their first item on, wrapped lines and all, the part both the skill and the hook carry. */
const items = CONTENTS.slice(CONTENTS.indexOf('\n- ') + 1).trimEnd()

test('an automatic or manual compaction is told to write its summary as a handoff, item by item', () => {
  // Given a project on a branch that names no issue
  const dir = gitProject({ 'README.md': '\n' })

  // When each kind of compaction runs
  const outputs = ['auto', 'manual'].map((trigger) => runHook(dir, trigger))

  // Then each exits 0 and asks for every item a handoff carries, in plain text under the cap
  for (const { status, stdout } of outputs) {
    assert.equal(status, 0)
    assert.match(stdout, /^Write this summary as a handoff for the session that continues after the compaction\./)
    assert.ok(stdout.includes(items), 'missing the handoff contents')
    assert.match(stdout, /^- The next step, concretely enough to start on\.$/m)
    assert.match(stdout, /keep the code, error text and test output the work in progress depends on/)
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

test('unreadable input still gets the handoff instructions, with the issue read from the project dir, and never blocks', () => {
  // Given a project on the branch of issue 42
  const dir = gitProject({ 'README.md': '\n' })
  git(dir, 'switch', '-qc', '42-cart-total')

  // When the hook gets input that is not JSON, and input that is JSON but no object
  const outputs = ['not json', 'null', '"text"'].map((input) => runHook(dir, 'auto', input))

  // Then each exits 0 with the instructions and the issue line
  for (const { status, stdout } of outputs) {
    assert.equal(status, 0)
    assert.match(stdout, /^Write this summary as a handoff/)
    assert.match(stdout, /^The work is on issue #42/m)
  }
})

test("a manual compaction with the user's own instructions puts them first", () => {
  // Given a project
  const dir = gitProject({ 'README.md': '\n' })

  // When the user runs /compact with a focus, and without one
  const focused = runHook(dir, 'manual', JSON.stringify({ hook_event_name: 'PreCompact', trigger: 'manual', custom_instructions: 'keep only the migration discussion', cwd: dir })).stdout
  const plain = runHook(dir, 'manual').stdout

  // Then only the focused one says the user's instructions win where they differ
  assert.match(focused, /^Where the user's own instructions for this compaction differ from this, follow theirs\.$/m)
  assert.doesNotMatch(plain, /user's own instructions/)
})

test('core registers the hook for every PreCompact, automatic or manual', () => {
  // Given core's hooks.json
  const { hooks } = JSON.parse(readFileSync(join(SCRIPTS, '..', 'hooks', 'hooks.json'), 'utf8'))

  // When its PreCompact groups are read
  const groups = hooks.PreCompact ?? []

  // Then one group, with no matcher, runs this hook
  assert.ok(groups.some((group) => group.matcher === undefined && group.hooks.some(({ command }) => command.endsWith('/scripts/pre-compact.mjs"'))), JSON.stringify(groups))
})

test('the handoff skill points at the same contents the compaction is given', () => {
  // Given the handoff skill
  const skill = readFileSync(join(SCRIPTS, '..', 'skills', 'handoff', 'SKILL.md'), 'utf8')

  // Then it names the shared contents by its path from the skill's base directory, rather than listing its own
  assert.match(skill, /`<base>\/\.\.\/\.\.\/reference\/handoff-contents\.md`/)
  assert.match(skill, /`<base>` is this skill's base directory/)
})
