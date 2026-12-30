/**
 * The process that holds a desktop app open for `/desktop:verify` (ADR 0041). verify-app.mjs starts
 * it, detached, in the shell's root with a config file: the launch the shell's contract printed, a
 * data folder, a user data folder and a backend port of the walk's own, and a unix socket.
 *
 * It starts the app through Playwright's Electron launch (https://playwright.dev/docs/api/class-electron),
 * which also opens Chromium's remote debugging on a free port, written to `DevToolsActivePort` in the
 * user data folder; playwright-cli attaches there. The holder keeps the main process, so it answers
 * what a page can't reach: the main process, menus, native dialogs, the backend process the app spawned, a
 * second instance, a relaunch on the same data. It records every Content Security Policy violation
 * any window reports from launch on, before playwright-cli attaches. Each request is a POST of JSON
 * to `/<route>`, answered `{ ok }` or `{ error }`.
 *
 * It writes each process it sees to the config's pids file, with when it started, the moment it sees
 * it: the app once its launch returns, and each backend the app spawns, which leads a process group
 * of its own. verify-app.mjs stops them from that file whatever became of the holder, and removes
 * the data folder only once they are gone.
 */

import { execFile, spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { verifyCommon } from './core.mjs'

const config = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const { spec, dataDir, userDataDir, port, socket, pidsFile, x11, shutdownMs } = config
const { startTimeOf, stopGroup, writeFileAtomic } = await verifyCommon()
const SETTLE_MS = Number(process.env.SKRYMER_AI_DESKTOP_READY_MS) || 240_000
const SECOND_MS = Number(process.env.SKRYMER_AI_DESKTOP_SECOND_MS) || 30_000
const { _electron } = createRequire(join(process.cwd(), 'package.json'))('@playwright/test')
const log = (...line) => process.stdout.write(`${new Date().toISOString()} ${line.join(' ')}\n`)

// Under xvfb the app must draw on X: Electron 38 and later run natively on Wayland in a Wayland
// session (--ozone-platform defaults to auto), which would put the walk on the user's screen.
const args = [`--user-data-dir=${userDataDir}`, ...(x11 ? ['--ozone-platform=x11'] : []), ...spec.args]
const env = {
  ...process.env,
  ...spec.env,
  DESKTOP_DATA_DIR: join(dataDir, 'data'),
  DESKTOP_LOG_DIR: join(dataDir, 'logs'),
  DESKTOP_BACKEND_PORT: String(port),
}

let app = null
let child = null
let launchedAt = 0
let launchError = null
let exited = null
const violations = []
const pids = { apps: [], backends: [] }

/** Notes [pid] under [kind] in the pids file, once, with when it started; whole, as verify-app may read it at any moment. */
function note(kind, pid) {
  if (!pid || pids[kind].some((seen) => seen.pid === pid)) return
  pids[kind].push({ pid, started: startTimeOf(pid, { args: false }) })
  writeFileAtomic(pidsFile, `${JSON.stringify(pids, null, 2)}\n`)
}

/**
 * Starts the app, and watches each window it opens for CSP violations, counted from this launch. A
 * launch that fails leaves no app, so no route acts on the one closed before it.
 */
async function launch() {
  launchedAt = Date.now()
  launchError = null
  exited = null
  app = null
  child = null
  violations.length = 0
  try {
    app = await _electron.launch({ executablePath: spec.executablePath, args, env, timeout: SETTLE_MS })
  } catch (error) {
    app = null
    launchError = String(error?.message ?? error).split('\n')[0]
    log('launch failed:', launchError)
    return
  }
  const launched = app
  child = launched.process()
  note('apps', child.pid)
  log('launched pid', child.pid)
  child.stderr?.on('data', (chunk) => process.stdout.write(chunk))
  // The child's own exit, not the app's close event, during which Playwright has let go of the process.
  child.once('exit', (code, signal) => {
    exited = code ?? signal
    log('app exited', exited)
  })
  const watch = (page) =>
    page.on('console', (message) => {
      if (/Content Security Policy/i.test(message.text())) violations.push({ url: page.url(), text: message.text() })
    })
  launched.windows().forEach(watch)
  launched.on('window', watch)
}

/** The app's windows, as its main process knows them. */
const windows = async () =>
  app && exited === null
    ? app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().map((window) => ({
          url: window.webContents.getURL(),
          title: window.getTitle(),
          visible: window.isVisible(),
          size: window.getContentSize(),
        })),
      )
    : []

/** The remote debugging address Chromium wrote into the user data folder. */
function cdp() {
  const file = join(userDataDir, 'DevToolsActivePort')
  if (!existsSync(file)) return null
  const portLine = readFileSync(file, 'utf8').split('\n')[0].trim()
  return portLine ? `http://127.0.0.1:${portLine}` : null
}

/** Every process `ps` lists, `{ pid, ppid, pgid, command }`, indexed by parent. Asked without blocking. */
async function processes() {
  const { stdout } = await promisify(execFile)('ps', ['-A', '-o', 'pid=,ppid=,pgid=,args='], { maxBuffer: 16 * 1024 * 1024 })
  const byParent = new Map()
  for (const line of stdout.split('\n')) {
    const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/)
    if (!match) continue
    const row = { pid: Number(match[1]), ppid: Number(match[2]), pgid: Number(match[3]), command: match[4] }
    byParent.set(row.ppid, [...(byParent.get(row.ppid) ?? []), row])
  }
  return byParent
}

/** The processes under [root] in [byParent], at any depth. */
function descendantsIn(byParent, root) {
  const found = []
  for (let queue = [root]; queue.length; ) for (const row of byParent.get(queue.shift()) ?? []) found.push(row), queue.push(row.pid)
  return found
}

const isBackend = ({ command }) => /\bjava\b|\.jar\b/.test(command.split(' ')[0]) || / -jar /.test(command)

/** The backend the app spawned: the Java process under it, if it runs. */
async function backend() {
  if (!child || exited !== null) return null
  return descendantsIn(await processes(), child.pid).find(isBackend) ?? null
}

/**
 * Notes what the holder has started, from the moment of spawn, whether or not the launch returns:
 * each Electron, a child of the holder's leading a group of its own, and each backend under one,
 * a group of its own too. The database a backend runs isn't noted: the backend stops it.
 * True when the running app's backend is among them.
 */
async function scan(byParent) {
  byParent ??= await processes()
  for (const row of byParent.get(process.pid) ?? []) if (row.pid === row.pgid) note('apps', row.pid)
  let running = false
  for (const row of descendantsIn(byParent, process.pid)) {
    if (row.pid !== row.pgid || !isBackend(row)) continue
    note('backends', row.pid)
    if (child && exited === null && descendantsIn(byParent, child.pid).some(({ pid }) => pid === row.pid)) running = true
  }
  return running
}

// Polled quickly until the app's backend shows, then slowly, to catch a backend the app restarts
// after a crash; a route that starts or kills one polls quickly again.
let watching = null
async function watch() {
  clearTimeout(watching)
  const found = await scan().catch(() => false)
  clearTimeout(watching)
  watching = setTimeout(watch, found ? 5_000 : 500)
  watching.unref()
}

/** Polls quickly again from now, until the app's backend shows. */
const watchClosely = () => {
  clearTimeout(watching)
  watching = setTimeout(watch, 500)
  watching.unref()
}
watch()

/**
 * Stops the app within the shutdown budget; one that hasn't quit by then is killed, its group
 * and its backends' groups, each backend told to stop first as the app would.
 */
async function stopApp() {
  if (!app || exited !== null) return
  await Promise.race([app.close().catch(() => null), sleep(shutdownMs)])
  if (exited !== null) return
  const backends = descendantsIn(await processes(), child.pid).filter((row) => row.pid === row.pgid && isBackend(row))
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {}
  for (const { pid } of backends) await stopGroup(pid, 5_000, { leaderFirst: true })
  for (const deadline = Date.now() + 5_000; exited === null && Date.now() < deadline; ) await sleep(50)
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** The groups second instances started, left over until stopSeconds. */
const seconds = new Set()

/** Stops the second instance [pid]'s group, if given, and each group a second instance started, backends told first. */
async function stopSeconds(pid) {
  if (pid) {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {}
  }
  for (const group of seconds) {
    await stopGroup(group, 5_000, { leaderFirst: true })
    seconds.delete(group)
  }
}

const routes = {
  async status() {
    const shown = await windows().catch(() => [])
    const ready = shown.some(({ url, visible }) => url.startsWith(spec.mainUrl) && visible) && !!cdp()
    const failed = !!spec.failureUrl && shown.some(({ url, visible }) => url.startsWith(spec.failureUrl) && visible)
    const settled = ready || failed || launchError !== null || exited !== null || Date.now() - launchedAt > SETTLE_MS
    const error = launchError ?? (exited !== null ? `The app exited with ${exited}.` : undefined)
    return { ready, settled, pid: child?.pid ?? null, cdp: cdp(), display: { DISPLAY: env.DISPLAY, XAUTHORITY: env.XAUTHORITY }, mainUrl: spec.mainUrl, windows: shown, ...(error ? { error } : {}) }
  },

  async size({ width, height }) {
    return app.evaluate(
      ({ BrowserWindow }, { url, width, height }) => {
        const window = BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().startsWith(url))
        if (!window) throw new Error(`no window shows ${url}`)
        window.setContentSize(width, height)
        return window.getContentSize()
      },
      { url: spec.mainUrl, width, height },
    )
  },

  async eval({ fn, arg }) {
    return app.evaluate(new Function(`return (${fn})`)(), arg)
  },

  async menu({ path }) {
    return app.evaluate(
      ({ BrowserWindow, Menu }, path) => {
        const menu = Menu.getApplicationMenu()
        if (!menu) throw new Error('the app sets no application menu')
        // One id, such as "api-key", is looked up anywhere in the menu; else labels from the top.
        let item = path.length === 1 ? menu.getMenuItemById(path[0]) : null
        let items = item ? [] : menu.items
        for (const label of item ? [] : path) {
          item = items.find((each) => each.id === label || each.label.replaceAll('&', '') === label)
          if (!item) throw new Error(`no menu item "${label}" among: ${items.map((each) => each.label || each.id).join(', ')}`)
          items = item.submenu?.items ?? []
        }
        if (!item.enabled) throw new Error(`the menu item "${path.join(' > ')}" is disabled`)
        const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
        item.click(undefined, window, window?.webContents)
        return `clicked ${path.join(' > ')}`
      },
      path,
    )
  },

  async dialog({ method, value }) {
    return app.evaluate(
      ({ dialog }, { method, value }) => {
        if (typeof dialog[method] !== 'function') throw new Error(`dialog has no method ${method}`)
        // Each answer goes to one call, in the order given; once they are used, the real dialog shows again.
        const queues = (globalThis.__skrymerAiDialogAnswers ??= {})
        if (!queues[method]) {
          const original = dialog[method]
          const queue = (queues[method] = [])
          dialog[method] = (...ignored) => {
            const answer = queue.shift()
            if (!queue.length) {
              dialog[method] = original
              delete queues[method]
            }
            return method.endsWith('Sync') ? answer : Promise.resolve(answer)
          }
        }
        queues[method].push(value)
        const waiting = queues[method].length
        return waiting === 1 ? `the next ${method} answers ${JSON.stringify(value)}` : `${method} call ${waiting} from now answers ${JSON.stringify(value)}`
      },
      { method, value },
    )
  },

  async backend({ kill }) {
    const found = await backend()
    if (!found) throw new Error('the app runs no backend process')
    if (kill) {
      process.kill(found.pid, 'SIGKILL')
      // The app may start another, which is noted as it shows.
      watchClosely()
    }
    return { pid: found.pid, port, command: found.command.slice(0, 200), ...(kill ? { killed: true } : {}) }
  },

  async secondInstance() {
    if (!app || exited !== null) throw new Error('the app is not running, so a second launch would be the first: relaunch it first')
    // Its own group, noted at once; what it spawns in groups of their own is noted as it shows, and
    // all of them are stopped once it exits or is given up on, so none outlives the route.
    const second = spawn(spec.executablePath, args, { env, stdio: 'ignore', detached: true })
    note('apps', second.pid)
    let done = null
    const exitCode = new Promise((resolve) => {
      const timer = setTimeout(() => resolve(`still running after ${SECOND_MS / 1000}s, so it and what it spawned were stopped`), SECOND_MS)
      second.on('exit', (code) => (clearTimeout(timer), resolve(code)))
      // A spawn that fails, an executable gone since launch, answers as itself rather than killing the holder.
      second.on('error', (error) => (clearTimeout(timer), resolve(`did not start: ${error.message}`)))
    }).then((code) => (done = code))
    while (done === null) {
      for (const row of descendantsIn(await processes().catch(() => new Map()), second.pid)) {
        if (row.pid !== row.pgid) continue
        seconds.add(row.pid)
        note(isBackend(row) ? 'backends' : 'apps', row.pid)
      }
      await Promise.race([exitCode, sleep(200)])
    }
    await stopSeconds(second.pid)
    return { exitCode: done, windows: await windows() }
  },

  async csp() {
    return violations
  },

  async quit() {
    await app.evaluate(({ app }) => app.quit())
    const deadline = Date.now() + shutdownMs
    while (exited === null && Date.now() < deadline) await sleep(100)
    return exited === null ? `the app did not quit in ${shutdownMs / 1000}s` : `quit with ${exited}; relaunch starts it again on the same data`
  },

  async relaunch() {
    await stopApp()
    watchClosely()
    rmSync(join(userDataDir, 'DevToolsActivePort'), { force: true })
    await launch()
    if (launchError) throw new Error(launchError)
    return 'relaunched'
  },

  // The data folder is verify-app's to remove, once every process noted is gone.
  async close() {
    await stopSeconds()
    if (app && exited === null) await Promise.race([app.close().catch(() => null), sleep(shutdownMs)])
    setTimeout(() => process.exit(0), 50)
    return 'closed'
  },
}

rmSync(socket, { force: true })
createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  const route = routes[req.url.slice(1)]
  try {
    if (!route) throw new Error(`no route ${req.url}`)
    if (!app && req.url !== '/status' && req.url !== '/close' && req.url !== '/relaunch') throw new Error(launchError ?? 'the app has not started')
    res.end(JSON.stringify({ ok: await route(raw ? JSON.parse(raw) : {}) }))
  } catch (error) {
    res.end(JSON.stringify({ error: String(error?.message ?? error) }))
  }
}).listen(socket, () => log('listening on', socket))

for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, async () => {
  await app?.close().catch(() => null)
  process.exit(0)
})

await launch()
