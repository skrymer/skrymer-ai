import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, gitProject, writeFiles } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const HOOK = join(HERE, 'settled-gate.mjs')
const SETTLED = '**States:** loading, empty, failed.'

/**
 * A project on [branch] whose gh answers with [issues], each number's text, and fails for any other. [write] runs
 * the hook on a write and returns the reason it was refused, or null; [reads] is each issue gh was asked for.
 */
function project({ branch = '12-refunds', issues = {}, tracker = 'github' } = {}) {
  const dir = gitProject({ 'src/cart.ts': 'export {}\n', '.claude/skrymer-ai.config.mjs': `import { defineConfig } from 'skrymer-ai'\nexport default defineConfig({ tracker: { kind: '${tracker}' }, tdd: { files: ['src/**/*.ts'] } })\n` })
  if (branch) git(dir, 'switch', '-qc', branch)
  const bin = tempDir('settled-gate-bin-')
  const log = join(bin, 'asked.log')
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$3" >> '${log}'\ncat "${bin}/$3" 2>/dev/null\n`)
  chmodSync(join(bin, 'gh'), 0o755)
  const answer = (texts) => writeFiles(bin, texts)
  answer(issues)
  const hook = (input) => spawnSync('node', [HOOK], { input, env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_PROJECT_DIR: dir }, encoding: 'utf8' })
  const write = ({ file = 'src/cart.ts', session = 's1' } = {}) => {
    const { status, stdout } = hook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: join(dir, file), content: '' }, cwd: dir, session_id: session }))
    assert.equal(status, 0)
    if (!stdout) return null
    const out = JSON.parse(stdout).hookSpecificOutput
    assert.equal(out.permissionDecision, 'deny')
    return out.permissionDecisionReason
  }
  const reads = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [])
  return { dir, answer, hook, write, reads }
}

test('the first gated write on a branch whose issue settled no states is refused once, with why and three ways on', () => {
  // Given an issue without a States line
  const { write, reads } = project({ issues: { 12: '- [ ] A refund shows.\n' } })

  // When a gated file is written, again, and in a later session
  const [first, again, later] = [write(), write(), write({ session: 's2' })]

  // Then only the first is refused, and says what is missing, why, and how to go on
  assert.match(first, /#12 has no filled-in \*\*States:\*\* line/)
  assert.match(first, /sign-off/)
  for (const way of [/settle/i, /Proposed, not yet confirmed\./, /\*\*States:\*\* none, /]) assert.match(first, way)
  assert.deepEqual([again, later], [null, null])
  assert.deepEqual(reads(), ['12'])
})

test('a write goes through at once when the states are settled, proposed or none, and its issue is read once a session', () => {
  // Given issues that say something of their states
  const lines = [SETTLED, `${SETTLED} Proposed, not yet confirmed.`, '**States:** none, no screen, endpoint, job or rule over data changes.']

  // When a gated file is written twice in one session and once in the next
  const results = lines.map((line) => {
    const { write, reads } = project({ issues: { 12: line } })
    return { writes: [write(), write(), write({ session: 's2' })], reads: reads() }
  })

  // Then none is refused, and each session asked once
  for (const result of results) assert.deepEqual(result, { writes: [null, null, null], reads: ['12', '12'] })
})

test('nothing is asked of a file no gate covers, a branch that names no issue, or a local tracker', () => {
  // Given projects whose issue, if there is one, settled nothing, the local one with a file of the issue's name
  const issues = { 12: 'nothing' }
  const [ungated, unnamed, local] = [project({ issues }), project({ issues, branch: 'spike' }), project({ issues, tracker: 'local' })]
  writeFiles(local.dir, { 12: 'nothing' })

  // When a file is written in each
  const writes = [ungated.write({ file: 'README.md' }), unnamed.write(), local.write()]

  // Then each goes through, and no issue was read
  assert.deepEqual(writes, [null, null, null])
  assert.deepEqual([ungated, unnamed, local].flatMap(({ reads }) => reads()), [])
})

test('an issue that cannot be read lets the write through, and a later session that can read it still refuses once', () => {
  // Given an issue gh fails to read
  const { answer, write, reads } = project()
  const offline = [write(), write()]

  // When gh can read it, in the same session, and in a later one, twice
  answer({ 12: 'nothing settled' })
  const same = write()
  const [later, again] = [write({ session: 's2' }), write({ session: 's2' })]

  // Then the first session never asks again, and the later one refuses once
  assert.deepEqual([...offline, same, again], [null, null, null, null])
  assert.match(later, /#12 /)
  assert.deepEqual(reads(), ['12', '12'])
})

test('a branch of several issues is refused once, naming each unsettled one alone', () => {
  // Given a branch of three issues, of which two settled nothing
  const { write } = project({ branch: '12-13-14-refunds', issues: { 12: 'nothing', 13: SETTLED, 14: 'nothing' } })

  // When a gated file is written twice
  const [first, again] = [write(), write()]

  // Then the one refusal names both
  assert.match(first, /#12 and #14 have no filled-in/)
  assert.doesNotMatch(first, /#13/)
  assert.equal(again, null)
})

test('a refusal that cannot be recorded is not given, so no write is held up twice', () => {
  // Given a project whose git dir holds a file where the record goes
  const { dir, write } = project({ issues: { 12: 'nothing' } })
  rmSync(join(dir, '.git', 'skrymer-ai'), { recursive: true, force: true })
  writeFileSync(join(dir, '.git', 'skrymer-ai'), '')

  // When a gated file is written
  // Then it goes through
  assert.equal(write(), null)
})

test('input the settled gate cannot read lets the write through', () => {
  // Given a project, and input that is no JSON
  const { hook } = project()

  // When the hook reads it
  const { status, stdout } = hook('not json')

  // Then it says nothing
  assert.deepEqual([status, stdout], [0, ''])
})

test('core runs the settled gate before each write, with time to read an issue', () => {
  // Given core's hooks.json
  const { hooks } = JSON.parse(readFileSync(join(HERE, '..', 'hooks', 'hooks.json'), 'utf8'))

  // When its hooks on a write are read
  const gate = hooks.PreToolUse.filter(({ matcher }) => matcher === '^(Write|Edit)$').flatMap((entry) => entry.hooks).filter(({ command }) => command.includes('/scripts/settled-gate.mjs'))

  // Then the gate is one, and outlasts the reader's 10 seconds
  assert.equal(gate.length, 1)
  assert.ok(gate[0].timeout > 10)
})
