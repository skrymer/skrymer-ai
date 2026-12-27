import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gitProject, writeFiles } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'
import { groupAlive, groupLives, removeAtomicTemps, startTimeOf, stopGroup, verifyDir, withLock, writeFileAtomic } from './verify-common.mjs'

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

/** Resolves once [met] holds, or throws after 5 seconds. */
async function until(met) {
  for (const deadline = Date.now() + 5_000; !met(); ) {
    if (Date.now() > deadline) throw new Error('waited 5 seconds in vain')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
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

/** Whether this machine can hold a process back from the CPU: Linux's taskset, and a core to spare for the test itself. */
const CAN_PIN = process.platform === 'linux' && availableParallelism() > 1 && spawnSync('taskset', ['-c', '0', 'true']).status === 0

test('stopGroup waits for a killed child that is slow to die, not for its leader alone', { skip: !CAN_PIN && 'needs taskset and two cores' }, async (t) => {
  // Given a core two busy loops hold, and on it a group (timeout would leave it for one of its own) whose leader exits on TERM and leaves a child that gets the CPU last
  const pinned = (script) => spawn('taskset', ['-c', '0', 'timeout', '--foreground', '30', 'sh', '-c', script], { detached: true, stdio: 'ignore' })
  const loops = [1, 2].map(() => pinned('while :; do :; done'))
  t.after(() => {
    for (const { pid } of loops) process.kill(-pid, 'SIGKILL')
  })
  const left = []
  for (let i = 0; i < 5; i++) {
    const { pid } = spawn('taskset', ['-c', '0', 'sh', '-c', `trap 'exit 0' TERM; nice -n 19 timeout --foreground 30 sh -c 'while :; do :; done' & sleep 30 & wait`], { detached: true, stdio: 'ignore' })
    t.after(() => {
      try {
        process.kill(-pid, 'SIGKILL')
      } catch {}
    })
    await new Promise((resolve) => setTimeout(resolve, 300))

    // When the group is stopped, leader first
    await stopGroup(pid, 5_000, { leaderFirst: true })
    left.push(groupLives(pid))
  }

  // Then none of it runs once stopGroup returns
  assert.deepEqual(left, [false, false, false, false, false])
})

test('a group that holds only a zombie is gone, and stopGroup does not wait for its reaping', { skip: process.platform !== 'linux' && 'reads /proc' }, async (t) => {
  // Given a group leader killed while its parent is stopped, so nobody reaps it
  const parent = spawn(process.execPath, ['-e', `const { pid } = require('node:child_process').spawn('sleep', ['30'], { detached: true, stdio: 'ignore' }); process.stdout.write(String(pid)); setInterval(() => {}, 1000)`], { stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => parent.kill('SIGKILL'))
  const pid = Number(await new Promise((resolve) => parent.stdout.once('data', resolve)))
  process.kill(parent.pid, 'SIGSTOP')
  process.kill(pid, 'SIGKILL')
  await until(() => startTimeOf(pid) === null)

  // When its group is stopped
  const started = Date.now()
  await stopGroup(pid, 0, { leaderFirst: true })

  // Then it is still there for the kernel, counts as gone, and took none of the 2 seconds
  assert.equal(groupAlive(pid), true)
  assert.equal(groupLives(pid), false)
  assert.ok(Date.now() - started < 1_000, `took ${Date.now() - started}ms`)
})

for (const [without, script] of [['without ps', null], ['whose ps fails', '#!/bin/sh\nexit 1\n']]) {
  test(`on a machine ${without} a group counts as living until it is gone, and stopGroup still stops it`, async (t) => {
    // Given a stopped group leader, and a PATH that holds no working ps
    const pid = stoppedLeader(t)
    const [path, bin] = [process.env.PATH, tempDir('verify-common-no-ps-')]
    if (script) writeFileSync(join(bin, 'ps'), script, { mode: 0o755 })
    process.env.PATH = bin
    t.after(() => {
      process.env.PATH = path
    })

    // When its group is looked at, stopped, and looked at again
    const before = groupLives(pid)
    await stopGroup(pid, 0)
    const after = groupLives(pid)

    // Then it lived, and is gone
    assert.deepEqual([before, after], [true, false])
  })
}

const VERIFY_COMMON = JSON.stringify(new URL('./verify-common.mjs', import.meta.url).href)

/** Runs [source], an ES module, in a node of its own; resolves to its exit code. */
function node(source) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', source], { stdio: 'inherit' })
  return new Promise((resolve, reject) => {
    child.on('exit', resolve)
    child.on('error', reject)
  })
}

/** A pid no process holds: a process's own, once it has exited and been reaped. */
const deadPid = () => spawnSync('sh', ['-c', 'echo $$'], { encoding: 'utf8' }).stdout.trim()

/** A process that rewrites [file] with writeFileAtomic, alternating two JSON documents of some size, until [stop] exists. */
const rewriter = (file, stop) =>
  node(`
    import { existsSync } from 'node:fs'
    import { writeFileAtomic } from ${VERIFY_COMMON}
    const docs = ['a', 'b'].map((tag) => JSON.stringify({ tag, apps: Array.from({ length: 20000 }, (_, pid) => ({ pid, tag })) }))
    for (let i = 0, end = Date.now() + 30_000; !existsSync(${JSON.stringify(stop)}) && Date.now() < end; i++) writeFileAtomic(${JSON.stringify(file)}, docs[i % 2])
  `)

test('a reader racing writeFileAtomic sees a whole file every time, never a partial one', async () => {
  // Given a file another process rewrites over and over
  const dir = tempDir('write-atomic-')
  const file = join(dir, 'pids.json')
  const stop = join(tempDir('write-atomic-stop-'), 'stop')
  writeFileAtomic(file, JSON.stringify({ tag: 'start', apps: [] }))
  const done = rewriter(file, stop)

  // When this process reads and parses it, as fast as it can, until it has seen both documents a while
  let reads = 0
  const partial = []
  const seen = new Map()
  for (const end = Date.now() + 20_000; Date.now() < end && !((seen.get('a') ?? 0) >= 200 && (seen.get('b') ?? 0) >= 200); reads++) {
    const text = readFileSync(file, 'utf8')
    try {
      const { tag } = JSON.parse(text)
      seen.set(tag, (seen.get(tag) ?? 0) + 1)
    } catch {
      partial.push(text.length)
    }
  }
  writeFileSync(stop, '')
  const exitCode = await done

  // Then the writer ran and both its documents were read often, every read parsed, and no temporary file is left beside it
  assert.equal(exitCode, 0)
  assert.ok(seen.get('a') >= 200 && seen.get('b') >= 200, `the reads saw ${JSON.stringify([...seen])}, so the writes barely raced them`)
  assert.deepEqual(partial, [], `${partial.length} of ${reads} reads saw a partial file`)
  assert.deepEqual(readdirSync(dir), ['pids.json'])
})

test('writeFileAtomic writes through a symlink and keeps the mode of the file it replaces', () => {
  // Given a state file with a mode of its own, reached through a symlink
  const dir = tempDir('write-atomic-link-')
  const real = join(dir, 'real.json')
  writeFileSync(real, '{}')
  chmodSync(real, 0o600)
  symlinkSync(real, join(dir, 'state.json'))

  // When it is written through the link
  writeFileAtomic(join(dir, 'state.json'), '{"up":true}')

  // Then the link still points at the file, which holds the new contents with its mode
  assert.ok(lstatSync(join(dir, 'state.json')).isSymbolicLink())
  assert.equal(readFileSync(real, 'utf8'), '{"up":true}')
  assert.equal(statSync(real).mode & 0o777, 0o600)
})

test('writeFileAtomic writes through a dangling symlink, creating the file it names', () => {
  // Given a link, relative to its own folder, to a state file not written yet
  const dir = tempDir('write-atomic-dangling-')
  mkdirSync(join(dir, 'real'))
  symlinkSync(join('real', 'state.json'), join(dir, 'state.json'))

  // When it is written through the link
  writeFileAtomic(join(dir, 'state.json'), '{"up":true}')

  // Then the link is still a link, and the file it names holds the contents
  assert.ok(lstatSync(join(dir, 'state.json')).isSymbolicLink())
  assert.equal(readFileSync(join(dir, 'real', 'state.json'), 'utf8'), '{"up":true}')
})

test('removeAtomicTemps removes the temporary files a killed writer left beside a file, and nothing else', () => {
  // Given a pids file, temporary files a dead writer left beside it, one a live writer is writing, and look-alikes of other files
  const dir = tempDir('write-atomic-temps-')
  const dead = deadPid()
  const left = [`.pids.json.${dead}.0a1b2c3d.tmp`, `.pids.json.${dead}.deadbeef.tmp`]
  const kept = [`.pids.json.${process.pid}.0a1b2c3d.tmp`, `.pids.json.json.${dead}.0a1b2c3d.tmp`, '.pids.json.backup.tmp', `.pids.json.${dead}.0a1b2c3.tmp`, `.app.json.${dead}.0a1b2c3d.tmp`, 'pids.json']
  writeFiles(dir, Object.fromEntries([...left, ...kept].map((file) => [file, ''])))

  // When the pids file's temporary files are removed
  removeAtomicTemps(join(dir, 'pids.json'))

  // Then only the dead writer's leftovers are gone
  assert.deepEqual(readdirSync(dir).sort(), kept.sort())
})

test('withLock lets one process at a time through, so no read-modify-write is lost', async () => {
  // Given a counter file two processes each add to many times, under a lock
  const dir = tempDir('write-atomic-lock-')
  const counter = join(dir, 'count')
  writeFileSync(counter, '0')
  const adder = `
    import { readFileSync, writeFileSync } from 'node:fs'
    import { withLock } from ${VERIFY_COMMON}
    for (let i = 0; i < 300; i++) withLock(${JSON.stringify(counter)}, () => writeFileSync(${JSON.stringify(counter)}, String(Number(readFileSync(${JSON.stringify(counter)}, 'utf8')) + 1)))
  `

  // When both run at once
  const codes = await Promise.all([node(adder), node(adder)])

  // Then every addition counted, and the lock is gone
  assert.deepEqual(codes, [0, 0])
  assert.equal(readFileSync(counter, 'utf8'), '600')
  assert.deepEqual(readdirSync(dir), ['count'])
})

test('withLock takes over a lock its holder left when it died', () => {
  // Given a lock a process that has exited left behind
  const dir = tempDir('write-atomic-stale-')
  const file = join(dir, 'results.tsv')
  writeFileSync(`${file}.lock`, `${deadPid()}\n`)

  // When another takes the lock
  const result = withLock(file, () => 'ran')

  // Then it runs at once, and leaves no lock
  assert.equal(result, 'ran')
  assert.deepEqual(readdirSync(dir), [])
})

test("verifyDir is in the repo's git dir for a project in a folder of its repo", () => {
  // Given a project in a folder of its repo
  const top = realpathSync(gitProject({ 'apps/shop/package.json': '{}\n' }))

  // When its verify dir is asked for from the project
  const dir = verifyDir(join(top, 'apps', 'shop'), 'run')

  // Then it is under the repo's own git dir, not beside the repo
  assert.equal(dir, join(top, '.git', 'skrymer-ai', 'verify', 'run'))
})
