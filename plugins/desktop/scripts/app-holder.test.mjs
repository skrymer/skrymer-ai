import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const HOLDER = join(import.meta.dirname, 'app-holder.mjs')

/**
 * A stand-in Electron: a node script that spawns a backend named java in a process group of its own,
 * as the desktop template spawns its jar, writes that backend's pid to `backend.pid` beside it, and
 * stays up until signalled, as a second instance that fails to hand over would. Under SECOND_EXITS a
 * second instance exits after spawning its backend; under RESTARTS a backend that dies is started again.
 */
const ELECTRON = `#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
const first = new URL('./first.started', import.meta.url)
const second = existsSync(first)
writeFileSync(first, '')
function start() {
  const backend = spawn('sleep', ['30'], { argv0: 'java', detached: true, stdio: 'ignore' })
  appendFileSync(new URL('./backend.pid', import.meta.url), backend.pid + '\\n')
  if (process.env.RESTARTS) backend.on('exit', start)
  else backend.unref()
}
start()
setTimeout(() => {}, second && process.env.SECOND_EXITS ? 500 : 30_000)
`

/**
 * A stand-in for Playwright's Electron launch: it starts the stand-in Electron and answers evaluate
 * with an electron module whose dialog shows the real dialog unless stubbed, and whose app.quit stops it.
 * Under LAUNCH_FAILS the launch gives up after 1.5s, leaving the app it started; under CLOSE_HANGS
 * close never returns.
 */
const PLAYWRIGHT = `
const { spawn } = require('node:child_process')
exports._electron = {
  async launch({ executablePath, args, env }) {
    const child = spawn(executablePath, args, { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    if (process.env.LAUNCH_FAILS) {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      throw new Error('Timeout: electron.launch: the main window never showed')
    }
    const electron = {
      dialog: { showMessageBox: async () => 'the real dialog', showMessageBoxSync: () => 'the real dialog' },
      app: { quit: () => child.kill() },
      BrowserWindow: { getAllWindows: () => [] },
    }
    return {
      process: () => child,
      windows: () => [],
      on() {},
      evaluate: async (fn, arg) => fn(electron, arg),
      close: async () => (process.env.CLOSE_HANGS ? new Promise(() => {}) : child.kill()),
    }
  },
}
`

/** A project whose Playwright is the stand-in, launching the stand-in Electron, and the holder's config. */
function project() {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-holder-'))
  writeFileSync(join(dir, 'package.json'), '{"name":"shop","type":"module"}')
  const playwright = join(dir, 'node_modules', '@playwright', 'test')
  mkdirSync(playwright, { recursive: true })
  writeFileSync(join(playwright, 'package.json'), '{"name":"@playwright/test","main":"index.cjs"}')
  writeFileSync(join(playwright, 'index.cjs'), PLAYWRIGHT)
  const electron = join(dir, 'electron.mjs')
  writeFileSync(electron, ELECTRON)
  chmodSync(electron, 0o755)
  const config = {
    spec: { executablePath: electron, args: [], env: {}, mainUrl: 'app://app/', failureUrl: 'app://failure/' },
    dataDir: join(dir, 'data'),
    userDataDir: join(dir, 'data', 'user-data'),
    port: 47999,
    socket: join(dir, 'holder.sock'),
    pidsFile: join(dir, 'pids.json'),
    x11: false,
    shutdownMs: 2_000,
  }
  writeFileSync(join(dir, 'holder.json'), JSON.stringify(config))
  return { dir, config }
}

/** Sends [route] with [body] to the holder on [socket], answering what it answered. */
const ask = (socket, route, body = {}) =>
  new Promise((resolve, reject) => {
    const req = request({ socketPath: socket, path: `/${route}`, method: 'POST' }, async (res) => {
      let raw = ''
      for await (const chunk of res) raw += chunk
      resolve(JSON.parse(raw))
    })
    req.on('error', reject)
    req.end(JSON.stringify(body))
  })

const until = async (check, ms = 10_000) => {
  const deadline = Date.now() + ms
  while (!check() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50))
  if (!check()) throw new Error('timed out')
}

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Starts the holder for a fresh project, stopping it and everything the project started afterwards. */
async function holder(t, env = {}) {
  const { dir, config } = project()
  const child = spawn(process.execPath, [HOLDER, join(dir, 'holder.json')], { cwd: dir, env: { ...process.env, ...env }, stdio: 'ignore' })
  t.after(async () => {
    child.kill('SIGKILL')
    // The stand-in writes its backend's pid as it spawns it, which a quick test can outrun.
    await until(() => existsSync(join(dir, 'backend.pid')), 3_000).catch(() => null)
    for (const file of ['pids.json', 'backend.pid']) {
      const text = existsSync(join(dir, file)) ? readFileSync(join(dir, file), 'utf8') : ''
      for (const pid of text.match(/\d{2,}/g) ?? []) {
        try {
          process.kill(-Number(pid), 'SIGKILL')
        } catch {}
      }
    }
    rmSync(dir, { recursive: true, force: true })
  })
  await until(() => existsSync(config.socket))
  return { dir, config }
}

const backendPids = (dir) => readFileSync(join(dir, 'backend.pid'), 'utf8').trim().split('\n').map(Number)

test('the holder notes the app the moment its launch returns, and the backend it spawns as it starts', async (t) => {
  // Given a holder that has launched the app
  const { dir, config } = await holder(t)

  // When its backend has started
  await until(() => existsSync(join(dir, 'backend.pid')) && existsSync(config.pidsFile) && JSON.parse(readFileSync(config.pidsFile, 'utf8')).backends.length > 0)

  // Then the pids file names the app and the backend, each with when it started
  const { apps, backends } = JSON.parse(readFileSync(config.pidsFile, 'utf8'))
  assert.equal(apps.length, 1)
  assert.ok(apps[0].started)
  assert.deepEqual(backends.map(({ pid }) => pid), backendPids(dir))
  assert.ok(backends[0].started)
})

test('a stubbed dialog answers the next call alone, then shows the real dialog again', async (t) => {
  // Given a running app whose message box is stubbed to answer OK
  const { config } = await holder(t)
  await ask(config.socket, 'dialog', { method: 'showMessageBox', value: { response: 0 } })

  // When the app shows a message box twice
  const shown = await ask(config.socket, 'eval', { fn: 'async ({ dialog }) => [await dialog.showMessageBox(), await dialog.showMessageBox()]' })

  // Then the first got the stubbed answer and the second the real dialog
  assert.deepEqual(shown.ok, [{ response: 0 }, 'the real dialog'])
})

test('a second instance is refused once the app has quit, as it would be the first', async (t) => {
  // Given an app that has quit
  const { config } = await holder(t)
  await ask(config.socket, 'quit')

  // When a second instance is asked for
  const answer = await ask(config.socket, 'secondInstance')

  // Then it is refused, saying to relaunch first
  assert.match(answer.error, /the app is not running.*relaunch it first/)
})

test('a second instance that stays up is stopped with the backend it spawned', async (t) => {
  // Given a running app whose second instance would stay up, and a 1s wait for it to exit
  const { dir, config } = await holder(t, { SKRYMER_AI_DESKTOP_SECOND_MS: '1000' })
  await until(() => existsSync(join(dir, 'backend.pid')))

  // When a second instance is launched
  const answer = await ask(config.socket, 'secondInstance')

  // Then it was stopped, and the backend it spawned in a group of its own with it
  assert.match(String(answer.ok.exitCode), /still running after 1s/)
  const [, second] = backendPids(dir)
  await until(() => !alive(second), 3_000)
})

const pidsOf = (config) => JSON.parse(readFileSync(config.pidsFile, 'utf8'))

test('a second instance that exits leaves no backend behind: it is noted, then stopped', async (t) => {
  // Given a running app whose second instance spawns a backend, then exits
  const { dir, config } = await holder(t, { SECOND_EXITS: '1' })
  await until(() => existsSync(join(dir, 'backend.pid')))

  // When a second instance is launched
  const answer = await ask(config.socket, 'secondInstance')

  // Then it exited, its backend was noted, and is gone
  assert.equal(answer.ok.exitCode, 0)
  const [, second] = backendPids(dir)
  assert.ok(pidsOf(config).backends.some(({ pid }) => pid === second))
  await until(() => !alive(second), 3_000)
})

test('a relaunch whose app will not close stops it and its backend within the shutdown budget, then launches again', async (t) => {
  // Given a running app that never finishes closing, and 2s for it to quit
  const { dir, config } = await holder(t, { CLOSE_HANGS: '1' })
  await until(() => existsSync(config.pidsFile) && pidsOf(config).backends.length > 0)
  const [{ pid: first }] = pidsOf(config).apps
  const [backend] = backendPids(dir)

  // When it is relaunched
  const started = Date.now()
  const answer = await ask(config.socket, 'relaunch')

  // Then it relaunched within the budget's reach, the first app and its backend gone
  assert.equal(answer.ok, 'relaunched')
  assert.ok(Date.now() - started < 12_000, `took ${Date.now() - started}ms`)
  await until(() => !alive(first) && !alive(backend), 3_000)
})

test('two answers to one dialog go to its next two calls in order, then the real dialog shows', async (t) => {
  // Given a running app whose message box is stubbed with OK, then with Cancel
  const { config } = await holder(t)
  await ask(config.socket, 'dialog', { method: 'showMessageBox', value: { response: 0 } })
  await ask(config.socket, 'dialog', { method: 'showMessageBox', value: { response: 1 } })

  // When the app shows a message box three times
  const shown = await ask(config.socket, 'eval', { fn: 'async ({ dialog }) => [await dialog.showMessageBox(), await dialog.showMessageBox(), await dialog.showMessageBox()]' })

  // Then OK, then Cancel, then the real dialog
  assert.deepEqual(shown.ok, [{ response: 0 }, { response: 1 }, 'the real dialog'])
})

test('a launch that fails after the app spawned its backend still notes both', async (t) => {
  // Given a launch that gives up after the app has started its backend
  const { dir, config } = await holder(t, { LAUNCH_FAILS: '1' })

  // When the launch has failed
  await until(() => existsSync(join(dir, 'backend.pid')))
  await until(() => existsSync(config.pidsFile) && pidsOf(config).backends.length > 0 && pidsOf(config).apps.length > 0)

  // Then the pids file names the app and its backend, for close to stop
  assert.deepEqual(pidsOf(config).backends.map(({ pid }) => pid), backendPids(dir))
  let status
  for (const deadline = Date.now() + 5_000; !status?.ok.error && Date.now() < deadline; ) status = await ask(config.socket, 'status')
  assert.match(status.ok.error, /main window never showed/)
})

test('a backend the app starts again after one is killed is noted too', async (t) => {
  // Given a running app that restarts its backend when it dies
  const { dir, config } = await holder(t, { RESTARTS: '1' })
  await until(() => existsSync(config.pidsFile) && pidsOf(config).backends.length > 0)

  // When the backend is killed
  await ask(config.socket, 'backend', { kill: true })

  // Then the one started in its place is noted within a second or two
  await until(() => backendPids(dir).length === 2)
  const [, restarted] = backendPids(dir)
  await until(() => pidsOf(config).backends.some(({ pid }) => pid === restarted), 2_500)
})

test("status names the display the app was started on, and no other variable of its environment", async (t) => {
  // Given a holder started on a display, with an authority file and a secret in its environment
  const { config } = await holder(t, { DISPLAY: ':97', XAUTHORITY: '/xvfb/Xauthority', SHOP_API_KEY: 'sk-made-up-secret' })

  // When its status is asked for
  const { ok } = await ask(config.socket, 'status')

  // Then it names the two, and the secret is nowhere in it
  assert.deepEqual(ok.display, { DISPLAY: ':97', XAUTHORITY: '/xvfb/Xauthority' })
  assert.doesNotMatch(JSON.stringify(ok), /SHOP_API_KEY|sk-made-up-secret/)
})
