import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeFiles } from './git-fixture.mjs'
import { isReady, machineNeeds, MISE } from './machine.mjs'
import { tempDir } from './temp-dir.mjs'

const MACHINE = join(dirname(fileURLToPath(import.meta.url)), 'machine.mjs')

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Whether process [pid] is alive. One killed and not yet reaped, a zombie, is not: how soon the system reaps an orphan is no matter of ours. */
const alive = (pid) => {
  const state = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim()
  return state !== '' && !state.startsWith('Z')
}

/** Waits up to [ms] for [file] to exist. */
async function waitFor(file, ms = 5000) {
  for (const started = Date.now(); !existsSync(file) || !readFileSync(file, 'utf8').trim(); ) {
    if (Date.now() - started > ms) throw new Error(`${file} never appeared`)
    await wait(20)
  }
}

/** Whether process [pid] is gone within [ms]. */
async function goneWithin(pid, ms = 5000) {
  for (const started = Date.now(); alive(pid); await wait(20)) if (Date.now() - started > ms) return false
  return true
}

test('the machine’s needs are the packs’ language servers, and mise where the project has a mise config', () => {
  // Given two packs sharing a language server, and a project with and without a mise config
  const server = { plugin: 'typescript-lsp@claude-plugins-official', command: 'typescript-language-server', install: 'npm i -g typescript-language-server' }
  const fragments = [{ lsp: [server] }, { lsp: [server] }, {}]
  const withMise = tempDir('machine-mise-')
  writeFiles(withMise, { '.mise.toml': '[tools]\n' })
  const without = tempDir('machine-bare-')

  // When the needs are listed for each
  const [found, bare] = [withMise, without].map((dir) => machineNeeds(fragments, dir))

  // Then the server is named once each, and mise only with its config, by that config's name
  assert.deepEqual(found, [server, MISE('.mise.toml')])
  assert.deepEqual(bare, [server])
})

test('a ready check that hangs is answered not ready at its timeout, so the wizard can’t hang on it', async () => {
  // Given a command that sleeps far past a 200 ms limit
  const started = Date.now()

  // When it is asked whether it is ready
  const ready = await isReady('sleep', ['30'], { timeout: 200 })

  // Then it is not, and the answer comes near the limit
  assert.equal(ready, false)
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`)
})

for (const signal of ['SIGTERM', 'SIGINT']) {
  test(`a preflight killed with ${signal} mid-probe takes the probe and everything it started with it`, async () => {
    // Given a process running a probe whose command starts a grandchild that sleeps, recording its pid
    const dir = tempDir('machine-orphan-')
    writeFileSync(join(dir, 'slow'), `#!/bin/sh\nsleep 30 &\necho $! > "${join(dir, 'grandchild.pid')}"\nwait\n`)
    chmodSync(join(dir, 'slow'), 0o755)
    writeFileSync(join(dir, 'run.mjs'), `import { readiness } from ${JSON.stringify(MACHINE)}\nawait readiness(${JSON.stringify(join(dir, 'slow'))}, [], { timeout: 60000 })\n`)
    const parent = spawn('node', [join(dir, 'run.mjs')], { stdio: 'ignore' })
    await waitFor(join(dir, 'grandchild.pid'))
    const grandchild = Number(readFileSync(join(dir, 'grandchild.pid'), 'utf8'))

    // When that process is sent the signal
    const exited = new Promise((resolve) => parent.once('exit', (code, by) => resolve({ code, by })))
    parent.kill(signal)
    const { code, by } = await exited

    // Then it ends as the signal asks, and the grandchild is gone with it
    assert.ok(code === 128 + (signal === 'SIGTERM' ? 15 : 2) || by === signal, `exited ${code} ${by}`)
    assert.ok(await goneWithin(grandchild), `the grandchild ${grandchild} outlived the preflight`)
  })
}
