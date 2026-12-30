#!/usr/bin/env node
/**
 * Starts and drives a desktop app's real Electron app for `/desktop:verify` (ADR 0041):
 *
 *   open [--packaged] [--headed] [--no-build] [--keep-data | --data <dir>]
 *       builds the app as the shell's launch contract (`node scripts/launch.ts`) says, starts it
 *       through Playwright's Electron launch in a holder process that stays up, off screen under
 *       xvfb-run on Linux unless --headed, on fresh data, a user data folder and a backend port of
 *       its own, waits for the main window, attaches playwright-cli to the app's CDP address and
 *       sizes the main window to the first target. Prints the command that drives it. --data opens
 *       it on a data folder a walk kept instead, and keeps it, as for an upgrade.
 *   windows                       the app's windows: URL, title, whether shown
 *   target <name>                 sizes the main window to another of the stack's targets, and stops when its minimum width is wider
 *   main '<fn>' [<json arg>]      runs a function in the main process: `({ app, BrowserWindow, … }, arg) => …`
 *   menu '<id>' | '<label> > <label>'   clicks an application menu item: by its id, or by its labels from the top
 *   dialog <method> '<json>'      makes the next native dialog of that method answer with the value
 *   backend [kill]                the backend process the app spawned; kill ends it at once
 *   second-instance               starts the app a second time on the same data, as a person would; the first must run
 *   display <command> [args…]     runs a command on the app's own display, its DISPLAY and XAUTHORITY, and exits as it did
 *   csp                           every Content Security Policy violation any window reported since launch
 *   layout                        the layout checks on the attached window's current page
 *   quit                          quits the app as its menu would, and leaves the holder to relaunch it
 *   relaunch                      starts the app again on the same data, and attaches playwright-cli again
 *   close                         detaches, stops the app, and deletes its data unless --keep-data was given
 *
 * The holder's state, its log and the screenshots sit in `skrymer-ai/verify/app/` in the repo's git
 * dir. playwright-cli runs as core's playwright-cli.mjs runs it; `SKRYMER_AI_DESKTOP_HOLDER` names
 * another holder script, and `SKRYMER_AI_XVFB_RUN` another xvfb-run.
 */

import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { createServer } from 'node:net'
import { constants, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { playwrightCli, verifyCommon } from './core.mjs'
import { copyCommand, LAUNCH } from './launch-contract.mjs'

const { groupLives, removeAtomicTemps, runAsScript, startTimeOf, Stop, stopGroup, verifyConfig, verifyDir, writeFileAtomic } = await verifyCommon()
const { cli, driveCommand, lastLine, layout: layoutChecks } = await playwrightCli()
const SCRIPT = fileURLToPath(import.meta.url)
const HOLDER = process.env.SKRYMER_AI_DESKTOP_HOLDER || join(dirname(SCRIPT), 'app-holder.mjs')
const XVFB_RUN = process.env.SKRYMER_AI_XVFB_RUN || 'xvfb-run'
const STATE = 'app.json'
const READY_MS = Number(process.env.SKRYMER_AI_DESKTOP_READY_MS) || 240_000
// How long the app may take to quit, when its launch contract doesn't say: the desktop scaffold's
// backend gets 50s to stop (SHUTDOWN_GRACE_MS) before its group is killed, and Electron a little more.
const SHUTDOWN_MS = 70_000
// The part of that budget Electron's own exit takes after its backend stops; a backend told to stop
// directly gets the rest, as the app gives it, before its group is killed.
const ELECTRON_EXIT_MS = 20_000
// How long a command waits for the holder to answer: a main process that is blocked must not hang
// the walk. Status is quick; a function run in the main process or a click gets longer.
const ASK_MS = Number(process.env.SKRYMER_AI_DESKTOP_ASK_MS) || 30_000
const SECOND_MS = Number(process.env.SKRYMER_AI_DESKTOP_SECOND_MS) || 30_000

/** How long [route] may take to answer, under the launch's shutdown budget [shutdownMs]. */
function answerWithin(route, shutdownMs) {
  if (route === 'status') return Math.min(ASK_MS, 10_000)
  if (route === 'quit' || route === 'close') return shutdownMs + 5_000
  if (route === 'relaunch') return shutdownMs + READY_MS
  if (route === 'secondInstance') return SECOND_MS + ASK_MS
  return ASK_MS
}
const USAGE =
  'usage: verify-app.mjs open [--packaged] [--headed] [--no-build] [--keep-data | --data <dir>] | windows | target <name> | main <fn> [<json>] | menu <path> | dialog <method> <json> | backend [kill] | second-instance | display <command> [args…] | csp | layout | quit | relaunch | close'
const NOT_OPEN = `no app is open. Open it first: node ${SCRIPT} open`

async function main(argv, projectDir) {
  // Before parseArgs, which would take the command's own options for this script's.
  if (argv[0] === 'display') return onDisplay(projectDir, argv.slice(1))
  const options = { packaged: { type: 'boolean' }, headed: { type: 'boolean' }, 'no-build': { type: 'boolean' }, 'keep-data': { type: 'boolean' }, data: { type: 'string' } }
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, options })
  const [command, ...args] = positionals
  if (command === 'open' && !args.length) return open(projectDir, values)
  if (command === 'close' && !args.length) return close(projectDir)
  const state = load(projectDir)
  if (!command || !COMMANDS[command]) throw new Stop(USAGE)
  if (!state) throw new Stop(NOT_OPEN)
  return COMMANDS[command](projectDir, state, args, values)
}

const print = (value) => process.stdout.write(`${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}\n`)

const COMMANDS = {
  windows: async (_, state) => print(windowLines((await ask(state, 'status')).windows)),
  target: async (projectDir, state, [name]) => {
    const size = state.targets[name]
    if (!size) throw new Stop(`there is no target "${name}". Targets: ${Object.keys(state.targets).join(', ')}.`)
    await sizeTo(state, name, size)
    const switched = { ...state, target: name }
    attach(projectDir, switched, (await ask(state, 'status')).cdp)
    save(projectDir, switched)
    print(`${name} ${size[0]}x${size[1]}: ${driveCommand(state.session)} <command>`)
  },
  main: async (_, state, [fn, arg]) => print(await ask(state, 'eval', arg === undefined ? { fn } : { fn, arg: JSON.parse(arg) })),
  menu: async (_, state, [path]) => print(await ask(state, 'menu', { path: path.split('>').map((label) => label.trim()) })),
  dialog: async (_, state, [method, value]) => print(await ask(state, 'dialog', { method, value: JSON.parse(value) })),
  backend: async (_, state, [kill]) => print(await ask(state, 'backend', kill === 'kill' ? { kill: true } : {})),
  'second-instance': async (_, state) => print(await ask(state, 'secondInstance')),
  csp: async (_, state) => {
    const violations = await ask(state, 'csp')
    if (!violations.length) return print('no Content Security Policy violations since launch')
    print(`${violations.length} Content Security Policy violation${violations.length === 1 ? '' : 's'} since launch:\n${violations.map(({ url, text }) => `  ${url}: ${text}`).join('\n')}`)
    process.exitCode = 1
  },
  layout: async (projectDir, state) => layoutChecks(projectDir, state.session, state.target),
  quit: async (_, state) => print(await ask(state, 'quit')),
  relaunch: async (projectDir, state) => {
    await ask(state, 'relaunch')
    const status = await ready(state)
    attach(projectDir, state, status.cdp)
    const [width, height] = state.targets[state.target]
    await sizeTo(state, state.target, [width, height])
    print(`relaunched on the same data\n${state.target} ${width}x${height}: ${driveCommand(state.session)} <command>\n${windowLines(status.windows)}`)
  },
}

async function open(projectDir, values) {
  const [stack] = (await verifyConfig(projectDir, 'desktop')).stacks
  const root = join(projectDir, stack.root)
  const targets = stack.targets
  const [target, [width, height]] = Object.entries(targets)[0]
  await close(projectDir, { quiet: true })
  const dir = verifyDir(projectDir, 'app')
  mkdirSync(dir, { recursive: true })

  const spec = launchOf(root, stack.root, values.packaged)
  if (!values['no-build']) build(root, spec.build, join(dir, 'build.log'))
  const wrap = display(values.headed)

  if (values.data && !existsSync(join(values.data, 'user-data'))) throw new Stop(`${values.data} is not a data folder a walk kept: open --keep-data, then close, prints one.`)
  const dataDir = values.data ? resolve(values.data) : mkdtempSync(join(dir, 'data-'))
  const hash = createHash('sha256').update(dir).digest('hex').slice(0, 6)
  const socket = join(tmpdir(), `skrymer-ai-app-${hash}.sock`)
  const holderConfig = join(dir, 'holder.json')
  const shutdownMs = Number(spec.shutdownMs) || SHUTDOWN_MS
  const x11 = wrap.length > 0
  const pids = join(dir, 'pids.json')
  rmSync(pids, { force: true })
  removeAtomicTemps(pids)
  writeFileSync(holderConfig, `${JSON.stringify({ spec, dataDir, userDataDir: join(dataDir, 'user-data'), port: await freePort(), socket, pidsFile: pids, x11, shutdownMs }, null, 2)}\n`)
  const log = openSync(join(dir, 'holder.log'), 'w')
  const [command, ...args] = [...wrap, process.execPath, HOLDER, holderConfig]
  // Under xvfb, nothing may point the app at the user's Wayland session instead.
  const env = { ...process.env }
  if (x11) {
    delete env.WAYLAND_DISPLAY
    env.XDG_SESSION_TYPE = 'x11'
  }
  const holder = spawn(command, args, { cwd: root, detached: true, stdio: ['ignore', log, log], env })
  closeSync(log)
  holder.unref()
  const state = { pid: holder.pid, started: startTimeOf(holder.pid, { args: false }), socket, session: `verify-${hash}-app`, target, targets, dataDir, keepData: !!(values['keep-data'] || values.data), dir, pids, shutdownMs }
  save(projectDir, state)

  let status
  try {
    status = await ready(state, spec.mainUrl)
    state.display = status.display
    save(projectDir, state)
    attach(projectDir, state, status.cdp)
    await sizeTo(state, target, [width, height])
  } catch (error) {
    await close(projectDir, { quiet: true })
    throw error
  }
  print(
    [
      `${target} ${width}x${height}: ${driveCommand(state.session)} <command>`,
      'Windows (pick one with tab-list and tab-select):',
      windowLines(status.windows),
      `The main process, menus, dialogs, the backend and relaunch: node ${join(dirname(SCRIPT), 'verify.mjs')} app <command>`,
      `Save screenshots under ${join(dir, 'shots')}/<target>/: a relative --filename lands in the project.`,
    ].join('\n'),
  )
}

/**
 * The launch the shell's contract prints in [root], or a Stop naming the contract: for a shell
 * created before it, which has none, setup's step by hand that adds it and the copy it takes.
 */
function launchOf(root, rootName, packaged) {
  if (!existsSync(join(root, LAUNCH))) {
    const at = rootName ? `${rootName}/${LAUNCH}` : LAUNCH
    throw new Stop(
      `${rootName || '.'} has no ${LAUNCH}, the launch contract verify starts the app through (skrymer-ai ADR 0041). /core:setup --check reports it as a step by hand, ${at}: the copy from the installed desktop pack (${copyCommand(at)}), and the exports the shell must have for it to run.`,
    )
  }
  const run = spawnSync('node', ['scripts/launch.ts', ...(packaged ? ['--packaged'] : [])], { cwd: root, encoding: 'utf8' })
  try {
    const spec = JSON.parse(run.stdout.trim().split('\n').at(-1))
    if (spec.executablePath && Array.isArray(spec.args) && Array.isArray(spec.build) && spec.mainUrl) return spec
  } catch {}
  // Node ends a crash with its own version, so the thrown error's line says more than the last.
  const thrown = (run.stderr ?? '').split('\n').find((line) => /^\w*Error\b/.test(line))
  const why = run.status === 0 ? '' : `: ${thrown?.trim() ?? lastLine(run)}`
  throw new Stop(`\`node scripts/launch.ts${packaged ? ' --packaged' : ''}\` in ${rootName || '.'} printed no launch${why}. The shell's launch contract is how verify starts the app (skrymer-ai ADR 0041); /core:setup --check names the fix.`)
}

/** Runs each of [commands] in [root], their output to [log], stopping on the first that fails. */
function build(root, commands, log) {
  writeFileSync(log, '')
  for (const [command, ...args] of commands) {
    const run = spawnSync(command, args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    writeFileSync(log, `$ ${[command, ...args].join(' ')}\n${run.stdout ?? ''}${run.stderr ?? ''}`, { flag: 'a' })
    if (run.error || run.status !== 0) throw new Stop(`building the app failed (\`${[command, ...args].join(' ')}\`, whole output in ${log}): ${run.error?.message ?? lastLine(run)}`)
  }
}

/**
 * The command the holder runs under: xvfb-run on Linux, so the walk stays off screen and a machine
 * without a display can walk (https://www.electronjs.org/docs/latest/tutorial/testing-on-headless-ci);
 * nothing with --headed, or where xvfb-run is missing but a display is there, or on a Mac.
 */
function display(headed) {
  const hasDisplay = !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)
  if (process.platform !== 'linux' || (headed && hasDisplay)) return []
  if (spawnSync('sh', ['-c', `command -v ${XVFB_RUN}`]).status === 0) return [XVFB_RUN, '--auto-servernum', '--server-args=-screen 0 1920x1080x24']
  if (hasDisplay) return []
  throw new Stop(`there is no display, and no ${XVFB_RUN} to make one. Install xvfb (apt install xvfb), which gives xvfb-run.`)
}

/**
 * Runs [command] with the app's DISPLAY and XAUTHORITY in place of the caller's, and exits as it did. Both
 * come from the state, not the app, whose main process answers nothing while it shows an error box.
 */
function onDisplay(projectDir, [command, ...args]) {
  if (!command) throw new Stop(USAGE)
  if (process.platform !== 'linux') throw new Stop("app display is for Linux, where the app has an X display of its own. On a Mac the app is on the user's own screen: run the command itself.")
  const state = load(projectDir)
  if (!state) throw new Stop(NOT_OPEN)
  if (!holderAlive(state)) throw new Stop(`the app's holder stopped, and its display with it. Its log: ${join(state.dir, 'holder.log')}. Open the app again: node ${SCRIPT} open`)
  if (!state.display) throw new Stop('the app has not finished opening, so its display is not known yet: wait for app open to return. An app opened by a release without this verb has none either: close it and open it again.')
  const { DISPLAY, XAUTHORITY } = state.display
  // A variable the app has none of is left out, not the caller's.
  const run = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, DISPLAY, XAUTHORITY } })
  if (run.error?.code === 'ENOENT') throw new Stop(`${command} is not installed, or not on the PATH.`)
  if (run.error) throw new Stop(`${command} could not run (${run.error.code}).`)
  process.exitCode = run.status ?? 128 + constants.signals[run.signal]
}

/**
 * Sizes the main window to [target]. A window can't be made narrower than its minimum width, so the
 * results of a target that is would be another width's: a Stop, the window back at the current target.
 */
async function sizeTo(state, target, [width, height]) {
  const [got] = await ask(state, 'size', { width, height })
  // A scaled display can round a width up by a pixel.
  if (got <= width + 1) return
  const [currentWidth, currentHeight] = state.targets[state.target]
  await ask(state, 'size', { width: currentWidth, height: currentHeight })
  throw new Stop(`the target "${target}" is ${width}px wide, but the app's main window is ${got}px at its narrowest. Widen the target in the config's verify.targets, or lower the window's minWidth if the design document supports ${width}px.`)
}

/** Waits for the holder to say the main window shows, and returns its status; a Stop naming the windows when it never does. */
async function ready(state, mainUrl = 'the main window') {
  const deadline = Date.now() + READY_MS
  while (Date.now() < deadline) {
    if (!holderAlive(state)) throw new Stop(`the app's holder stopped before the main window showed: ${tail(join(state.dir, 'holder.log'))}`)
    const status = await ask(state, 'status', {}, { waiting: true }).catch((error) => (error instanceof Stop ? Promise.reject(error) : null))
    if (status?.ready) return status
    if (status?.settled) {
      const windows = status.windows.map(({ url, title }) => `${url} "${title}"`).join(', ') || 'none'
      throw new Stop(`the app's main window (${status.mainUrl ?? mainUrl}) never showed. Its windows: ${windows}${status.error ? `. ${status.error}` : ''}. The holder's log: ${join(state.dir, 'holder.log')}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  throw new Stop(`the app's main window did not show in ${READY_MS / 1000}s. The holder's log: ${join(state.dir, 'holder.log')}`)
}

/**
 * Attaches the walk's playwright-cli session to the app at [cdp], again after a relaunch, its snapshots
 * and files kept beside the walk's state, not in the project.
 */
function attach(projectDir, state, cdp) {
  const config = join(state.dir, 'cli.json')
  writeFileSync(config, `${JSON.stringify({ outputDir: join(state.dir, 'shots', state.target) }, null, 2)}\n`)
  cli(projectDir, [`-s=${state.session}`, 'detach'])
  const run = cli(projectDir, [`-s=${state.session}`, 'attach', `--cdp=${cdp}`, `--config=${config}`])
  if (run.status !== 0) throw new Stop(`playwright-cli did not attach to the app at ${cdp}: ${lastLine(run)}`)
}

const windowLines = (windows) => windows.map(({ url, title, visible }) => `  ${url}  ${title}${visible === false ? '  (hidden)' : ''}`).join('\n')

/**
 * Sends [route] with [body] to the holder and returns what the app answered. A holder not answering is
 * a Stop, unless [waiting] for it to listen, when the connection error rejects as itself; so is an
 * error the app answered.
 */
function ask(state, route, body = {}, { waiting = false } = {}) {
  return new Promise((resolve, reject) => {
    const within = answerWithin(route, state.shutdownMs ?? SHUTDOWN_MS)
    const timer = setTimeout(() => {
      req.destroy()
      reject(new Stop(`the app's holder did not answer ${route} in ${within / 1000}s, so the app's main process may be blocked. Its log: ${join(state.dir, 'holder.log')}. Stop it and what it started: node ${SCRIPT} close`))
    }, within)
    const req = httpRequest({ socketPath: state.socket, path: `/${route}`, method: 'POST' }, async (res) => {
      let raw = ''
      for await (const chunk of res) raw += chunk
      clearTimeout(timer)
      let answer
      try {
        answer = JSON.parse(raw)
      } catch {
        return reject(new Stop(`the app's holder answered ${route} with no JSON: ${raw.slice(0, 200)}`))
      }
      if (answer.error) return reject(new Stop(`the app answered ${route} with an error: ${answer.error.split('\n')[0]}`))
      resolve(answer.ok)
    })
    // A holder that is gone is a Stop; ready waits through the one still starting to listen.
    req.on('error', (error) => clearTimeout(timer) || reject(waiting ? error : new Stop(`the app's holder is not answering (${error.code ?? error.message}): it stopped. Its log: ${join(state.dir, 'holder.log')}. Open the app again: node ${SCRIPT} open`)))
    req.end(JSON.stringify(body))
  })
}

async function close(projectDir, { quiet = false } = {}) {
  const state = load(projectDir)
  if (!state) return quiet || print('no app is open')
  // Detaching is a courtesy to playwright-cli: one that can't run must not keep the app running.
  try {
    cli(projectDir, [`-s=${state.session}`, 'detach'])
  } catch {}
  const budget = state.shutdownMs ?? SHUTDOWN_MS
  // The holder quits the app, which stops its backend, within the app's own shutdown budget; one
  // that doesn't answer in it is swept with the rest.
  const deadline = Date.now() + budget + 5_000
  await ask(state, 'close').catch(() => null)
  while (holderAlive(state) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100))
  // Then whatever it left: the app's group, then each backend's, then the holder's with xvfb last.
  const { apps = [], backends = [] } = existsSync(state.pids ?? '') ? JSON.parse(readFileSync(state.pids, 'utf8')) : {}
  for (const app of apps) await stopOwn(app, 5_000)
  // A backend is told to stop as the app tells it, java alone, so it stops its database in order (ADR 0037).
  for (const backend of backends) await stopOwn(backend, Math.max(budget - ELECTRON_EXIT_MS, 5_000), { leaderFirst: true })
  if (holderAlive(state)) await stopGroup(state.pid, 5_000)
  const running = backends.filter(isOurs)
  rmSync(state.socket, { force: true })
  rmSync(join(verifyDir(projectDir, 'app'), STATE), { force: true })
  // A holder or walk killed mid-write leaves a temporary file beside the file it was writing.
  if (state.pids) removeAtomicTemps(state.pids)
  removeAtomicTemps(join(verifyDir(projectDir, 'app'), STATE))
  if (running.length) {
    throw new Stop(`the app's backend (pid ${running.map(({ pid }) => pid).join(', ')}) would not stop, so its data is left in ${state.dataDir}. Stop it, then remove that folder.`)
  }
  if (!state.keepData) rmSync(state.dataDir, { recursive: true, force: true })
  if (!quiet) print(state.keepData ? `closed the app; its data is kept in ${state.dataDir}` : 'closed the app')
}

const load = (projectDir) => {
  const file = join(verifyDir(projectDir, 'app'), STATE)
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
}

const save = (projectDir, state) => writeFileAtomic(join(verifyDir(projectDir, 'app'), STATE), `${JSON.stringify(state, null, 2)}\n`)

/** A TCP port free on loopback now, for the backend the app spawns. */
const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })

/** Whether the holder this walk started still runs: its PID alive, and started when it was. */
const holderAlive = ({ pid, started }) => started !== null && startTimeOf(pid, { args: false }) === started

/** Whether the process [pid] noted still runs as the one started then, or its group lives on without it. */
function isOurs({ pid, started }) {
  const now = startTimeOf(pid, { args: false })
  return now ? now === started : groupLives(pid)
}

/**
 * Stops the process group [process] leads, the app's or a backend's, each of which Playwright or the
 * app starts apart from the holder's: TERM, then KILL after [graceMs]. A group's ID is never reused
 * while the group lives, so one whose leader is gone is still the one noted.
 */
async function stopOwn(process, graceMs, { leaderFirst = false } = {}) {
  if (isOurs(process)) await stopGroup(process.pid, graceMs, { leaderFirst })
}

const tail = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').slice(-3).join(' | ') : 'no log')

runAsScript(SCRIPT, 'verify-app', main)
