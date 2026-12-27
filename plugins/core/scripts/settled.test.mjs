import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, gitProject, writeFiles } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const HOOK = join(HERE, 'tdd-gate.mjs')
const SETTLED = '**States:** loading, empty, failed.'

/**
 * A project on [branch] whose gh answers with [issues], each number's text, and fails for any other. [write] runs
 * the TDD gate on a write and returns the reason it was refused, or null; [reads] is each issue gh was asked for,
 * and [judgements] how many writes reached Probity, whose stand-in runs the shell line [probity].
 */
function project({ branch = '12-refunds', issues = {}, tracker = 'github', probity = '' } = {}) {
  const dir = gitProject({ 'src/cart.ts': 'export {}\n', '.claude/skrymer-ai.config.mjs': `import { defineConfig } from 'skrymer-ai'\nexport default defineConfig({ tracker: { kind: '${tracker}' }, tdd: { files: ['src/**/*.ts'] } })\n` })
  if (branch) git(dir, 'switch', '-qc', branch)
  const bin = tempDir('settled-bin-')
  const log = join(bin, 'asked.log')
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$3" >> '${log}'\ncat "${bin}/$3" 2>/dev/null\n`)
  chmodSync(join(bin, 'gh'), 0o755)
  const judged = join(bin, 'judged.log')
  writeFileSync(join(bin, 'probity'), `#!/bin/sh\ncat > /dev/null\necho judged >> '${judged}'\n${probity}\n`)
  chmodSync(join(bin, 'probity'), 0o755)
  const answer = (texts) => writeFiles(bin, texts)
  answer(issues)
  const write = ({ file = 'src/cart.ts', session = 's1', root = dir } = {}) => {
    const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: join(root, file), content: '' }, cwd: root, session_id: session })
    const { status, stdout } = spawnSync('node', [HOOK], { input, env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_PROJECT_DIR: dir, SKRYMER_AI_PROBITY: join(bin, 'probity') }, encoding: 'utf8' })
    assert.equal(status, 0)
    if (!stdout) return null
    const out = JSON.parse(stdout).hookSpecificOutput
    assert.equal(out.permissionDecision, 'deny')
    return out.permissionDecisionReason
  }
  const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : [])
  return { dir, answer, write, reads: () => lines(log), judgements: () => lines(judged).length }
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

test('a refusal that cannot be recorded is not given, and Probity still judges the write', () => {
  // Given a project whose git dir holds a file where the record goes
  const { dir, write, judgements } = project({ issues: { 12: 'nothing' } })
  rmSync(join(dir, '.git', 'skrymer-ai'), { recursive: true, force: true })
  writeFileSync(join(dir, '.git', 'skrymer-ai'), '')

  // When a gated file is written
  // Then it goes through, judged
  assert.equal(write(), null)
  assert.equal(judgements(), 1)
})

test('the refusal is not lost behind one of Probity: Probity judges the write only once the states were asked for', () => {
  // Given an issue that settled nothing, and a Probity that refuses every write
  const refuses = `echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"No red test."}}'`
  const { write, judgements } = project({ issues: { 12: 'nothing' }, probity: refuses })

  // When a gated file is written twice
  const first = [write(), judgements()]
  const second = [write(), judgements()]

  // Then the first refusal is about the states, without a judgement, and the second is Probity's
  assert.match(first[0], /#12 has no filled-in/)
  assert.equal(first[1], 0)
  assert.match(second[0], /No red test\./)
  assert.equal(second[1], 1)
})

test('a write in a worktree asks for the issue of the worktree’s branch, not the main checkout’s', () => {
  // Given a main checkout on a branch that names no issue, and a worktree on one that does
  const { dir, write } = project({ branch: 'spike', issues: { 12: 'nothing' } })
  const worktree = join(tempDir('settled-worktree-'), 'refunds')
  git(dir, 'worktree', 'add', '-qb', '12-refunds', worktree)

  // When a gated file is written in each
  const [inWorktree, inMain] = [write({ root: worktree }), write()]

  // Then only the worktree's is refused
  assert.match(inWorktree, /#12 has no filled-in/)
  assert.equal(inMain, null)
})

test('the TDD gate’s hook outlasts reading the issues and Probity together', () => {
  // Given core's hooks.json
  const { hooks } = JSON.parse(readFileSync(join(HERE, '..', 'hooks', 'hooks.json'), 'utf8'))

  // When the TDD gate's timeout is read
  const { timeout } = hooks.PreToolUse.flatMap((entry) => entry.hooks).find(({ command }) => command.includes('/scripts/tdd-gate.mjs'))

  // Then it is over the 25 seconds of the one and the 110 of the other, with time to answer
  assert.ok(timeout >= 145, `${timeout} seconds`)
})
