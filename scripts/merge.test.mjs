import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergePr } from './merge.mjs'

const HEAD = 'a'.repeat(40)

/** Runs a merge of PR 7 against a scripted gh: [prs] and [checks] are what each look finds, the last one repeating. */
async function merge({ prs = [{}], checks = [[['pass', 'tests']]], verdicts = ['PASS'], refused = false } = {}) {
  const calls = []
  const next = (list) => (list.length > 1 ? list.shift() : list[0])
  const gh = (args) => {
    calls.push(args.join(' '))
    if (args[1] === 'view') return { status: 0, stdout: JSON.stringify({ state: 'OPEN', isDraft: false, headRefOid: HEAD, headRefName: 'topic', baseRefName: 'main', isCrossRepository: false, ...next(prs) }) }
    if (args[1] === 'checks') {
      const found = next(checks)
      return found ? { status: found.some(([bucket]) => bucket === 'pending') ? 8 : 0, stdout: JSON.stringify(found.map(([bucket, name]) => ({ bucket, name }))) } : { status: 1, stdout: '', stderr: 'no checks reported' }
    }
    return refused ? { status: 1, stdout: '', stderr: 'not mergeable' } : { status: 0, stdout: '' }
  }
  const deleted = []
  const run = await mergePr({ pr: '7', gh, verdictOn: () => { const verdict = next(verdicts); return verdict && { verdict } }, deleteBranch: (name) => deleted.push(name), sleep: async () => calls.push('sleep') })
  return { ...run, calls, deleted, merged: calls.filter((call) => call.startsWith('pr merge')) }
}

test('a PR an adversary passed is squash-merged at that head once CI is green', async () => {
  // Given a passed head whose checks haven't started, then run, then pass or are skipped
  const run = await merge({ checks: [null, [['pending', 'tests']], [['pass', 'tests'], ['skipping', 'release']]] })

  // When it is merged, Then it waited, merged that very head, and removed the branch
  assert.equal(run.ok, true, run.message)
  assert.equal(run.calls.filter((call) => call === 'sleep').length, 2)
  assert.deepEqual(run.merged, [`pr merge 7 --squash --match-head-commit ${HEAD}`])
  assert.deepEqual(run.deleted, ['topic'])
})

test('a branch of somebody else’s fork is left alone', async () => {
  // Given a PR from a fork, When it is merged, Then no branch is removed
  assert.deepEqual((await merge({ prs: [{ isCrossRepository: true }] })).deleted, [])
})

test('a PR is refused, with the reason, and never merged', async () => {
  // Given each state that must stop a merge
  const cases = [
    [{ verdicts: [undefined] }, /^no adversary passed a{40}.*adversary agent/s],
    [{ verdicts: ['BLOCK'] }, /^the adversary blocked a{40}/],
    [{ verdicts: ['PASS', 'BLOCK'] }, /^the adversary blocked a{40}/],
    [{ checks: [[['pass', 'tests'], ['fail', 'lint']]] }, /^CI is red: lint$/],
    [{ checks: [[['pending', 'tests'], ['cancel', 'lint']]] }, /^CI is red: lint$/],
    [{ checks: [null] }, /^CI reported no checks/],
    [{ prs: [{}, { headRefOid: 'b'.repeat(40) }] }, /^the head moved to b{40}/],
    [{ prs: [{ isDraft: true }] }, /^#7 is a draft/],
    [{ prs: [{ state: 'MERGED' }] }, /^#7 is merged/],
    [{ refused: true }, /^gh didn't merge it: not mergeable/],
  ]

  // When each is merged, Then it says why, and only the one gh itself refused was tried
  for (const [given, reason] of cases) {
    const run = await merge(given)
    assert.equal(run.ok, false, JSON.stringify(given))
    assert.match(run.message, reason)
    assert.equal(run.merged.length, given.refused ? 1 : 0, JSON.stringify(given))
    assert.deepEqual(run.deleted, [])
  }
})

test('a PR no adversary passed is refused before any wait', async () => {
  // Given no verdict and CI still running, When it is merged, Then it doesn't wait for CI first
  assert.ok(!(await merge({ verdicts: [undefined], checks: [[['pending', 'tests']]] })).calls.includes('sleep'))
})
