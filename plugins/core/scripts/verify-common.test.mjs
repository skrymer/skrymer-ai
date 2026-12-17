import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { test } from 'node:test'
import { startTimeOf, stopGroup } from './verify-common.mjs'

/** A process leading a group of its own, stopped so it can't act on a signal, as a hung backend. */
function stoppedLeader(t) {
  const child = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
  t.after(() => {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {}
  })
  process.kill(child.pid, 'SIGSTOP')
  return child.pid
}

for (const leaderFirst of [false, true]) {
  test(`stopGroup${leaderFirst ? ' leader first' : ''} returns only once the group it had to kill is gone`, async (t) => {
    // Given a stopped group leader, which ignores the TERM until it is killed
    const pid = stoppedLeader(t)

    // When its group is stopped with a short grace
    await stopGroup(pid, 100, { leaderFirst })

    // Then the leader is gone by the time it returns
    assert.equal(startTimeOf(pid, { args: false }), null)
  })
}
