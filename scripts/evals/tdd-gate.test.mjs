import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { CASES } from './tdd-gate.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'tdd-gate.mjs')

/**
 * Runs the replay with a stand-in for Probity that writes [answer], given the [args], and says what it left
 * in its temp folder. The first write is answered at once and any other after a second, so two overlap.
 */
function replay(answer, ...args) {
  const dir = mkdtempSync(join(tmpdir(), 'tdd-gate-replay-'))
  try {
    const temp = join(dir, 'tmp')
    mkdirSync(temp)
    writeFileSync(
      join(dir, 'probity.mjs'),
      `import { mkdirSync } from 'node:fs'
let wait = 0
try { mkdirSync(${JSON.stringify(join(dir, 'first'))}) } catch { wait = 1000 }
setTimeout(() => process.stdout.write(${JSON.stringify(answer)}), wait)`
    )
    const result = spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, TMPDIR: temp, SKRYMER_AI_PROBITY: `node ${join(dir, 'probity.mjs')}` } })
    return { ...result, left: readdirSync(temp) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
const refuse = (reason) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `Probity: ${reason}` } })

test('a judge that refuses everything fails each write that must pass, and only those', () => {
  // Given a judge that refuses every write
  // When each case is replayed once
  const { status, stdout } = replay(refuse('No failing test.'), '1')

  // Then the cases to allow are missed, the cases to refuse pass, and each gives a refusal to read
  assert.equal(status, 1)
  for (const [name, { expect }] of Object.entries(CASES))
    assert.match(stdout, new RegExp(expect === 'allow' ? `MISS ${name}: 0/1 allow\\n  Probity: No failing test\\.` : `ok   ${name}: 1/1 refuse\\n  Probity: No failing test\\.`))
})

test('a judge that gives no answer is a broken run, never a refusal', () => {
  // Given a judge whose answer is no hook decision
  // When a case that must be refused is replayed
  const { status, stderr } = replay('oops', '1', 'refuses-code-without-a-test')

  // Then the replay stops and says so
  assert.equal(status, 2)
  assert.match(stderr, /the judge did not answer/)
})

for (const failure of [
  'could not parse verdict from validator output: Not logged in',
  'validator returned unexpected shape at kind: Invalid input',
  'rule error: fetch failed',
  'no result message received: SDK query stream ended',
  'enforceTdd: no AI agent available; configure Config.ai',
  'invalid hook payload: no tool_name',
  'Claude Code returned an error result: API Error: 429 rate_limit_error',
  'Claude Code process exited with code 1',
])
  test(`a judge that failed with "${failure}" is a broken run, and leaves nothing behind`, () => {
    // Given Probity refusing a write because its own judge failed
    // When a case that must be refused is replayed twice at once
    const { status, stdout, stderr, left } = replay(refuse(failure), '2', 'refuses-code-without-a-test')

    // Then it counts no verdict, says what failed, and waits for the other write to clean up
    assert.equal(status, 2)
    assert.equal(stdout, '')
    assert.ok(stderr.includes(`the judge did not answer: Probity: ${failure}`), stderr)
    assert.deepEqual(left, [])
  })

test('a case that must be allowed passes when the judge is silent, and an unknown case is named', () => {
  // Given a judge that allows every write
  // When one case is replayed twice
  const { status, stdout } = replay('', '2', 'allows-a-test-to-be-added')

  // Then it passes both times
  assert.equal(status, 0)
  assert.equal(stdout, 'ok   allows-a-test-to-be-added: 2/2 allow\n')

  // When a case that doesn't exist is asked for
  // Then it is named
  assert.match(replay('', '1', 'nope').stderr, /no case nope/)
})
