import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { CASES } from './tdd-gate.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'tdd-gate.mjs')

/** Runs the replay with a stand-in for Probity that writes [answer], given the [args]. */
function replay(answer, ...args) {
  const dir = mkdtempSync(join(tmpdir(), 'tdd-gate-replay-'))
  try {
    writeFileSync(join(dir, 'probity.mjs'), `process.stdout.write(${JSON.stringify(answer)})`)
    return spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, SKRYMER_AI_PROBITY: `node ${join(dir, 'probity.mjs')}` } })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
const refusal = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'No failing test.' } })

test('a judge that refuses everything fails each write that must pass, and only those', () => {
  // Given a judge that refuses every write
  // When each case is replayed once
  const { status, stdout } = replay(refusal, '1')

  // Then the cases to allow are missed with the reason, and the cases to refuse pass
  assert.equal(status, 1)
  for (const [name, { expect }] of Object.entries(CASES))
    assert.match(stdout, new RegExp(expect === 'allow' ? `MISS ${name}: 0/1 allow\\n  No failing test\\.` : `ok   ${name}: 1/1 refuse`))
})

test('a judge that gives no answer is a broken run, never a refusal', () => {
  // Given a judge whose answer is no hook decision
  // When a case that must be refused is replayed
  const { status, stderr } = replay('oops', '1', 'refuses-code-without-a-test')

  // Then the replay stops and says so
  assert.equal(status, 2)
  assert.match(stderr, /the judge did not answer/)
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
