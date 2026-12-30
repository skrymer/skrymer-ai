import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, writeFiles } from '../../core/scripts/git-fixture.mjs'
import { tempDir } from '../../core/scripts/temp-dir.mjs'
import { runScript } from '../../core/scripts/verify-fixtures.mjs'

/** A stand-in for playwright-cli: each call's arguments go to `cli.log` as a JSON line. */
const CLI = `
import { appendFileSync } from 'node:fs'
appendFileSync('cli.log', JSON.stringify(process.argv.slice(2)) + '\\n')
if (process.env.FAIL_ATTACH && process.argv.includes('attach')) { console.error('Error: connect ECONNREFUSED'); process.exit(1) }
`

const VERIFY_COMMON = join(import.meta.dirname, '..', '..', 'core', 'scripts', 'verify-common.mjs')

/**
 * A stand-in for the holder. It logs its config and the environment it got, then each request it is
 * sent, to `holder.log` in the project, and answers on the config's socket: status ready with a CDP
 * address that changes on each launch and the display it got (or never ready, with a failure window, under NEVER_READY), csp
 * with the project's csp.json, and every other route with what it was sent. close answers, then exits
 * (or, under STUCK_CLOSE, stays until signalled), and the routes HANG names are never answered. As it starts it spawns the app and a backend, each a
 * short-lived shell in a process group of its own, as Playwright and the app start them, writes both
 * to the config's pids file, and leaves them for verify to stop. Each, and the holder, appends its
 * name to `order.log` when it is told to stop.
 */
const HOLDER = `
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { startTimeOf } from ${JSON.stringify(VERIFY_COMMON)}
const config = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const log = (entry) => appendFileSync(process.env.HOLDER_LOG, JSON.stringify(entry) + '\\n')
log({ config, cwd: process.cwd(), env: { WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY ?? null, XDG_SESSION_TYPE: process.env.XDG_SESSION_TYPE ?? null } })
const order = process.env.HOLDER_LOG.replace('holder.log', 'order.log')
const group = (name) => spawn('sh', ['-c', 'trap "echo ' + name + ' >> ' + order + '; exit 0" TERM; sleep 20 & wait'], { detached: true, stdio: 'ignore' })
const app = group('app')
// The backend leads its group with a child in it, as java does with its database; each logs a TERM.
const backend = spawn('sh', ['-c', 'trap "echo backend >> ' + order + '; exit 0" TERM; sh -c \\'trap "echo backend-child >> ' + order + '; exit 0" TERM; sleep 20 & wait\\' & sleep 20 & wait'], { detached: true, stdio: 'ignore' })
app.unref()
backend.unref()
const noted = (pid) => ({ pid, started: startTimeOf(pid, { args: false }) })
// Under ZOMBIE_BACKEND, a second backend leads a group of its own, then exits unreaped by its parent.
let zombie = []
if (process.env.ZOMBIE_BACKEND) {
  const pidFile = process.env.HOLDER_LOG.replace('holder.log', 'zombie.pid')
  spawn('sh', ['-c', 'setsid sleep 0.3 & echo $! > ' + pidFile + '; exec sleep 20'], { detached: true, stdio: 'ignore' }).unref()
  while (!existsSync(pidFile) || !readFileSync(pidFile, 'utf8').trim()) await new Promise((resolve) => setTimeout(resolve, 10))
  zombie = [Number(readFileSync(pidFile, 'utf8'))]
}
await new Promise((resolve) => setTimeout(resolve, 100))
writeFileSync(config.pidsFile, JSON.stringify({ apps: [noted(app.pid)], backends: [noted(backend.pid), ...zombie.map(noted)] }))
process.on('SIGTERM', () => (appendFileSync(order, 'holder\\n'), process.exit(0)))
let launch = 1
rmSync(config.socket, { force: true })
const server = createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  const route = req.url.slice(1)
  const body = raw ? JSON.parse(raw) : {}
  if (route !== 'status') log({ route, body })
  // HANG names the routes this holder never answers, as one whose main process is blocked.
  if ((process.env.HANG ?? '').split(',').includes(route)) return
  const answer = (ok) => res.end(JSON.stringify({ ok }))
  if (route === 'status') {
    if (process.env.NEVER_READY) return answer({ ready: false, settled: true, windows: [{ url: 'app://failure/', title: 'shop stopped', visible: true }] })
    return answer({ ready: true, settled: true, cdp: 'http://127.0.0.1:' + (9300 + launch), display: { DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY }, windows: [{ url: 'app://app/', title: 'shop', visible: true, size: [1000, 693] }] })
  }
  if (route === 'csp') return answer(existsSync('../csp.json') ? JSON.parse(readFileSync('../csp.json', 'utf8')) : [])
  if (route === 'relaunch') launch++
  // As Electron does, a window is never made narrower than its minimum width.
  if (route === 'size') return answer([Math.max(body.width, Number(process.env.MIN_WIDTH ?? 0)), body.height])
  if (route === 'close') { answer('closed'); return process.env.STUCK_CLOSE || server.close(() => process.exit(0)) }
  answer({ route, body })
})
server.listen(config.socket)
`

/** Prints a launch for the stand-in app, and the arguments it was given to `launch.log`. */
const LAUNCH = `
import { appendFileSync } from 'node:fs'
appendFileSync('launch.log', JSON.stringify(process.argv.slice(2)) + '\\n')
const build = process.env.BUILD_FAILS ? [['node', '-e', 'console.error("e: Unresolved reference: Ordr"); process.exit(1)']] : [['node', '-e', 'require("fs").appendFileSync("build.log", "built\\\\n")']]
console.log(JSON.stringify({ build, executablePath: '/electron', args: ['/app'], env: { DESKTOP_BACKEND: 'spawn' }, mainUrl: 'app://app/', failureUrl: 'app://failure/', shutdownMs: 1500 }))
`

/** An xvfb-run stand-in: logs that it ran, drops its own options and runs the rest on a display and authority file of its own. */
const XVFB = `#!/bin/sh
echo "xvfb-run $*" >> "$XVFB_LOG"
while [ "\${1#-}" != "$1" ]; do shift; done
DISPLAY=:97 XAUTHORITY=/xvfb/Xauthority exec "$@"
`

/** A command for `app display`: prints its arguments, the display it got and a variable of the caller's, and exits 7. */
const SHOW = `#!/usr/bin/env node
const { DISPLAY, XAUTHORITY, CALLER } = process.env
console.log(JSON.stringify({ args: process.argv.slice(2), DISPLAY, XAUTHORITY, CALLER }))
process.exit(7)
`

/** A desktop app's project: the shell under `desktop` with the stand-in launch contract, the stand-ins beside it. */
function project({ targets } = {}) {
  const dir = tempDir('desktop-verify-')
  const verify = targets ? `, verify: { targets: ${JSON.stringify(targets)} }` : ''
  writeFiles(dir, {
    '.claude/skrymer-ai.config.mjs': `export default { stacks: { desktop: { roots: ['desktop']${verify} } } }\n`,
    'desktop/electron.vite.config.ts': '',
    'desktop/scripts/launch.ts': LAUNCH,
    'cli.mjs': CLI,
    'holder.mjs': HOLDER,
    'bin/xvfb-run': XVFB,
    'bin/show': SHOW,
    '.gitignore': '*.log\n',
  })
  chmodSync(join(dir, 'bin', 'show'), 0o755)
  chmodSync(join(dir, 'bin', 'xvfb-run'), 0o755)
  git(dir, 'init', '-q', '-b', 'main')
  return dir
}

/** Runs the app script in [dir] with [args], through the stand-ins, on a machine with a display and xvfb-run. */
const app = (dir, args, env = {}) =>
  runScript(join('..', '..', 'desktop', 'scripts', 'verify-app.mjs'), dir, args, {
    SKRYMER_AI_PLAYWRIGHT_CLI: `node ${join(dir, 'cli.mjs')}`,
    SKRYMER_AI_DESKTOP_HOLDER: join(dir, 'holder.mjs'),
    HOLDER_LOG: join(dir, 'holder.log'),
    XVFB_LOG: join(dir, 'xvfb.log'),
    PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
    DISPLAY: ':0',
    ...env,
  })

const lines = (dir, file) => (existsSync(join(dir, file)) ? readFileSync(join(dir, file), 'utf8').trim().split('\n').filter(Boolean) : [])
const json = (dir, file) => lines(dir, file).map((line) => JSON.parse(line))
const requests = (dir) => json(dir, 'holder.log').filter((entry) => entry.route)
const appDir = (dir) => join(dir, '.git', 'skrymer-ai', 'verify', 'app')

test('open builds the app, starts it off screen on fresh data, attaches playwright-cli to its CDP address, its output kept out of the project, and sizes its main window to the target', (t) => {
  // Given a desktop app whose stack walks at the pack's window target
  const dir = project()
  t.after(() => app(dir, ['close']))

  // When the app opens
  const { status, out } = app(dir, ['open'])

  // Then the launch was read in the shell's root and its build ran there, before the holder started under xvfb-run
  assert.equal(status, 0, out)
  assert.deepEqual(json(dir, 'desktop/launch.log'), [[]])
  assert.deepEqual(lines(dir, 'desktop/build.log'), ['built'])
  assert.equal(lines(dir, 'xvfb.log').length, 1)
  // And the holder got the launch, a fresh data folder, a user data folder and a backend port of the walk's own
  const [{ config, cwd }] = json(dir, 'holder.log')
  assert.equal(cwd, join(dir, 'desktop'))
  assert.equal(config.spec.executablePath, '/electron')
  assert.ok(config.dataDir.startsWith(appDir(dir)) && config.userDataDir.startsWith(appDir(dir)))
  assert.ok(Number.isInteger(config.port) && config.port > 0)
  // And playwright-cli attached to the address the holder reported, and the main window was sized to 1280x800
  const attach = json(dir, 'cli.log').find((args) => args.includes('attach'))
  assert.ok(attach.includes('attach') && attach.includes('--cdp=http://127.0.0.1:9301'), attach.join(' '))
  // And its snapshots go beside the walk's state, under the target, not into the project
  const cliConfig = attach.find((arg) => arg.startsWith('--config=')).slice(9)
  assert.equal(JSON.parse(readFileSync(cliConfig, 'utf8')).outputDir, join(appDir(dir), 'shots', 'window'))
  assert.deepEqual(requests(dir), [{ route: 'size', body: { width: 1280, height: 800 } }])
  // And it printed the command that drives the window target, update notice off, the windows, and where screenshots go
  const session = attach.find((arg) => arg.startsWith('-s='))
  assert.match(out, new RegExp(`^window 1280x800: NO_UPDATE_NOTIFIER=1 node \\S+cli\\.mjs ${session} <command>$`, 'm'))
  assert.match(out, /^ {2}app:\/\/app\/ {2}shop$/m)
  assert.ok(out.includes(`Save screenshots under ${join(appDir(dir), 'shots')}/<target>/`), out)
})

test('open --packaged asks the launch contract for the packaged app, and --no-build builds nothing', (t) => {
  // Given a desktop app
  const dir = project()
  t.after(() => app(dir, ['close']))

  // When the packaged app opens without a build
  const { status, out } = app(dir, ['open', '--packaged', '--no-build'])

  // Then the contract was asked for the packaged app, and nothing was built
  assert.equal(status, 0, out)
  assert.deepEqual(json(dir, 'desktop/launch.log'), [['--packaged']])
  assert.deepEqual(lines(dir, 'desktop/build.log'), [])
})

test('open stops on a failing build with its last line, and starts nothing', () => {
  // Given a desktop app whose backend doesn't compile
  const dir = project()

  // When the app opens
  const { status, out } = app(dir, ['open'], { BUILD_FAILS: '1' })

  // Then it stops on the compiler's error, and no holder started
  assert.equal(status, 1)
  assert.match(out, /^STOP: building the app failed .*e: Unresolved reference: Ordr/m)
  assert.deepEqual(json(dir, 'holder.log'), [])
})

test('open stops without the launch contract, naming setup\'s step that adds it and the copy it takes', () => {
  // Given a shell created before the launch contract, with no scripts/launch.ts
  const dir = project()
  rmSync(join(dir, 'desktop', 'scripts', 'launch.ts'))

  // When the app opens
  const { status, out } = app(dir, ['open'])

  // Then it stops, naming the missing file, setup's step by hand for it, and the copy from the installed pack
  const starter = join(dirname(fileURLToPath(import.meta.url)), '..', 'create', 'scripts', 'launch.ts')
  assert.equal(status, 1)
  assert.equal(
    out.split('\n').find((line) => line.startsWith('STOP:')),
    `STOP: desktop has no scripts/launch.ts, the launch contract verify starts the app through (skrymer-ai ADR 0041). /core:setup --check reports it as a step by hand, desktop/scripts/launch.ts: the copy from the installed desktop pack (cp '${starter}' 'desktop/scripts/launch.ts'), and the exports the shell must have for it to run.`
  )
})

test('open stops on a launch contract that prints no launch, naming it', () => {
  // Given a shell whose scripts/launch.ts exits without printing one
  const dir = project()
  writeFileSync(join(dir, 'desktop', 'scripts', 'launch.ts'), 'process.exit(1)\n')

  // When the app opens
  const { status, out } = app(dir, ['open'])

  // Then it stops, naming the contract and the ADR
  assert.equal(status, 1)
  assert.match(out, /^STOP: `node scripts\/launch\.ts` in desktop printed no launch.*ADR 0041/m)
})

test('open stops on a launch contract that crashes, naming its error rather than Node\'s version', () => {
  // Given a launch contract that throws, as one does without its dependencies installed
  const dir = project()
  writeFileSync(join(dir, 'desktop', 'scripts', 'launch.ts'), "import 'electron-missing-here'\n")

  // When the app opens
  const { status, out } = app(dir, ['open'])

  // Then the stop names the error, not the Node.js version Node prints last
  assert.equal(status, 1)
  assert.match(out, /^STOP: .*printed no launch: Error \[ERR_MODULE_NOT_FOUND\]: Cannot find package 'electron-missing-here'.*ADR 0041/m)
})

test('on Linux with no display and no xvfb-run, open stops naming xvfb', () => {
  // Given a machine with neither a display nor xvfb-run
  const dir = project()

  // When the app opens
  const { status, out } = app(dir, ['open', '--no-build'], { DISPLAY: '', WAYLAND_DISPLAY: '', PATH: process.env.PATH.split(':').filter((part) => !part.includes('xvfb')).join(':'), SKRYMER_AI_XVFB_RUN: 'no-such-xvfb-run' })

  // Then it stops, saying what to install
  assert.equal(status, 1)
  assert.match(out, /^STOP: .*no display.*xvfb-run/m)
})

test('open stops with the windows the app showed when its main window never shows, and stops the app', () => {
  // Given an app that only ever shows its failure window
  const dir = project()

  // When the app opens
  const { status, out } = app(dir, ['open', '--no-build'], { NEVER_READY: '1' })

  // Then it stops naming the failure window, and closed the holder it started
  assert.equal(status, 1)
  assert.match(out, /^STOP: the app's main window \(app:\/\/app\/\) never showed\. Its windows: app:\/\/failure\/ "shop stopped"/m)
  assert.deepEqual(requests(dir).map(({ route }) => route), ['close'])
})

test('main, menu, dialog, backend and second-instance go to the app and print what it answered', (t) => {
  // Given an open app
  const dir = project()
  t.after(() => app(dir, ['close']))
  app(dir, ['open', '--no-build'])

  // When each is driven
  const runs = [
    ['main', '({ app }) => app.getName()'],
    ['menu', 'Settings > API key…'],
    ['dialog', 'showOpenDialog', '{"canceled":false,"filePaths":["/tmp/x.db"]}'],
    ['backend', 'kill'],
    ['second-instance'],
  ].map((args) => app(dir, args))

  // Then each succeeded, and the holder got each with its arguments
  assert.deepEqual(runs.map(({ status }) => status), [0, 0, 0, 0, 0], runs.map(({ out }) => out).join('\n'))
  assert.deepEqual(requests(dir).slice(1), [
    { route: 'eval', body: { fn: '({ app }) => app.getName()' } },
    { route: 'menu', body: { path: ['Settings', 'API key…'] } },
    { route: 'dialog', body: { method: 'showOpenDialog', value: { canceled: false, filePaths: ['/tmp/x.db'] } } },
    { route: 'backend', body: { kill: true } },
    { route: 'secondInstance', body: {} },
  ])
  assert.match(runs[0].out, /"route": "eval"/)
})

test('csp fails on any Content Security Policy violation a window reported since launch, and passes none', (t) => {
  // Given an app whose main window had a style blocked at startup
  const dir = project()
  t.after(() => app(dir, ['close']))
  app(dir, ['open', '--no-build'])
  const violation = [{ url: 'app://app/', text: "Refused to apply inline style because it violates the following Content Security Policy directive: \"style-src 'self'\"." }]

  // When the violations are read, with that one and with none
  writeFileSync(join(dir, 'csp.json'), JSON.stringify(violation))
  const found = app(dir, ['csp'])
  rmSync(join(dir, 'csp.json'))
  const clean = app(dir, ['csp'])

  // Then the first fails naming the window and the directive, and the second passes
  assert.equal(found.status, 1)
  assert.match(found.out, /^1 Content Security Policy violation since launch:\n {2}app:\/\/app\/: Refused to apply inline style/m)
  assert.equal(clean.status, 0, clean.out)
  assert.match(clean.out, /no Content Security Policy violations since launch/)
})

test('relaunch attaches playwright-cli again at the new CDP address and sizes the window to the current target', (t) => {
  // Given an open app
  const dir = project()
  t.after(() => app(dir, ['close']))
  app(dir, ['open', '--no-build'])

  // When it is relaunched
  const { status, out } = app(dir, ['relaunch'])

  // Then the holder relaunched, the window was sized again, and the session attached at the new address
  assert.equal(status, 0, out)
  assert.deepEqual(requests(dir).map(({ route }) => route), ['size', 'relaunch', 'size'])
  const attaches = json(dir, 'cli.log').filter((args) => args.includes('attach'))
  assert.deepEqual(attaches.map((args) => args.find((arg) => arg.startsWith('--cdp='))), ['--cdp=http://127.0.0.1:9301', '--cdp=http://127.0.0.1:9302'])
})

test('target sizes the main window to another target, and stops on one the project has none of', (t) => {
  // Given an app open at a project's two targets
  const dir = project({ targets: { laptop: [1280, 800], small: [1024, 700] } })
  t.after(() => app(dir, ['close']))
  app(dir, ['open', '--no-build'])

  // When it is switched to small, then to a target there is none of
  const small = app(dir, ['target', 'small'])
  const none = app(dir, ['target', 'phone'])

  // Then the window was sized to small, and playwright-cli attached again with small's folder for its output
  assert.equal(small.status, 0, small.out)
  assert.deepEqual(requests(dir).at(-1), { route: 'size', body: { width: 1024, height: 700 } })
  const attach = json(dir, 'cli.log').filter((args) => args.includes('attach')).at(-1)
  const cliConfig = attach.find((arg) => arg.startsWith('--config=')).slice(9)
  assert.equal(JSON.parse(readFileSync(cliConfig, 'utf8')).outputDir, join(appDir(dir), 'shots', 'small'))
  // And phone stops naming the targets
  assert.equal(none.status, 1)
  assert.match(none.out, /^STOP: there is no target "phone"\. Targets: laptop, small\./m)
})

test('a target narrower than the window gets stops, at open and at target, since the walk would record a width it never had', (t) => {
  // Given an app whose window is never narrower than 1024, and targets of which one is
  const wide = project({ targets: { laptop: [1280, 800], smallest: [1024, 700], small: [800, 600] } })
  const narrow = project({ targets: { small: [800, 600] } })
  t.after(() => app(wide, ['close']))
  app(wide, ['open', '--no-build'], { MIN_WIDTH: '1024' })

  // When it is switched to the smallest it goes and then narrower, and another opens at the narrower one
  const smallest = app(wide, ['target', 'smallest'])
  const switched = app(wide, ['target', 'small'])
  const opened = app(narrow, ['open', '--no-build'], { MIN_WIDTH: '1024' })

  // Then the smallest is taken, and the narrower one stops both times, saying what the window got and what to change
  assert.equal(smallest.status, 0, smallest.out)
  for (const { status, out } of [switched, opened]) {
    assert.equal(status, 1, out)
    assert.match(out, /^STOP: the target "small" is 800px wide, but the app's main window is 1024px at its narrowest\. .*verify\.targets.*minWidth/m)
  }
  // And the window is back at the target it was on
  assert.deepEqual(requests(wide).at(-1), { route: 'size', body: { width: 1024, height: 700 } })
})

test('close detaches playwright-cli, stops the app and forgets it; a second close has nothing to close', () => {
  // Given an open app
  const dir = project()
  app(dir, ['open', '--no-build'])

  // When it is closed, twice
  const first = app(dir, ['close'])
  const second = app(dir, ['close'])

  // Then the session was detached and the holder closed, and the second close says nothing is open
  assert.equal(first.status, 0, first.out)
  assert.ok(json(dir, 'cli.log').some((args) => args.includes('detach')))
  assert.deepEqual(requests(dir).map(({ route }) => route), ['size', 'close'])
  assert.ok(!existsSync(join(appDir(dir), 'app.json')))
  assert.match(second.out, /no app is open/)
})

/** The app's and backends' pids the stand-in holder noted in [dir]. */
const noted = (dir) => JSON.parse(readFileSync(join(appDir(dir), 'pids.json'), 'utf8'))

const groupGone = (pid) => assert.throws(() => process.kill(-pid, 0), { code: 'ESRCH' })

test('close stops the app and its backend the holder left running, each in a process group of its own, then removes the data', () => {
  // Given an open app whose holder exits on close without stopping the app or its backend
  const dir = project()
  app(dir, ['open', '--no-build'])
  const { apps, backends } = noted(dir)
  const { dataDir } = JSON.parse(readFileSync(join(appDir(dir), 'app.json'), 'utf8'))

  // When it is closed
  const { status, out } = app(dir, ['close'])

  // Then the app's group and the backend's are gone, and the data with them
  assert.equal(status, 0, out)
  groupGone(apps[0].pid)
  groupGone(backends[0].pid)
  assert.equal(existsSync(dataDir), false)
})

test('a holder that will not close is stopped last, after the app and its backend, within the launch\'s shutdown budget', () => {
  // Given an open app whose holder stays up on close, and a launch that gives the app 1.5s to quit
  const dir = project()
  app(dir, ['open', '--no-build'], { STUCK_CLOSE: '1' })
  const { apps, backends } = noted(dir)

  // When it is closed
  const started = Date.now()
  const { status, out } = app(dir, ['close'])

  // Then the app, then its backend, then the holder were told to stop, all within the budget's reach
  assert.equal(status, 0, out)
  assert.deepEqual(lines(dir, 'order.log'), ['app', 'backend', 'holder'])
  assert.ok(Date.now() - started < 15_000, `close took ${Date.now() - started}ms`)
  groupGone(apps[0].pid)
  groupGone(backends[0].pid)
})

test('a backend group left holding only a process its parent never reaped counts as stopped, so the data goes', (t) => {
  // Given an open app with a second backend that has exited but not been reaped, the last of its group
  const dir = project()
  app(dir, ['open', '--no-build'], { ZOMBIE_BACKEND: '1' })
  const { dataDir } = JSON.parse(readFileSync(join(appDir(dir), 'app.json'), 'utf8'))
  const zombie = Number(readFileSync(join(dir, 'zombie.pid'), 'utf8'))
  t.after(() => {
    // Its parent, which never reaps it, is stopped by its group, the zombie's parent shell's.
    for (const line of execFileSync('ps', ['-A', '-o', 'pid=,ppid=']).toString().split('\n')) {
      const [pid, ppid] = line.trim().split(/\s+/).map(Number)
      if (pid === zombie) process.kill(ppid, 'SIGKILL')
    }
  })

  // When it is closed
  const { status, out } = app(dir, ['close'])

  // Then close succeeded and removed the data
  assert.equal(status, 0, out)
  assert.equal(existsSync(dataDir), false)
})

test('a command the holder never answers stops when its time is up, naming the route and how to get out', () => {
  // Given an open app whose holder never answers a menu click, and 2s for a command
  const dir = project()
  app(dir, ['open', '--no-build'], { HANG: 'menu' })

  // When a menu item is clicked
  const started = Date.now()
  const { status, out } = app(dir, ['menu', 'api-key'], { SKRYMER_AI_DESKTOP_ASK_MS: '2000' })

  // Then it stops in about that time, naming the route and close
  assert.equal(status, 1, out)
  assert.ok(Date.now() - started < 10_000, `took ${Date.now() - started}ms`)
  assert.match(out, /^STOP: the app's holder did not answer menu in 2s.*verify-app\.mjs close/m)
  app(dir, ['close'])
})

test('a close the holder never answers still stops the app and its backend, within the shutdown budget', () => {
  // Given an open app whose holder never answers close, and a launch giving the app 1.5s to quit
  const dir = project()
  app(dir, ['open', '--no-build'], { HANG: 'close' })
  const { apps, backends } = noted(dir)

  // When it is closed
  const started = Date.now()
  const { status, out } = app(dir, ['close'])

  // Then it swept the app and the backend, and the holder last, without waiting past its budgets
  assert.equal(status, 0, out)
  assert.ok(Date.now() - started < 20_000, `took ${Date.now() - started}ms`)
  groupGone(apps[0].pid)
  groupGone(backends[0].pid)
})

test('close tells the backend alone to stop, as the app does, and kills what is left of its group only after', () => {
  // Given an open app whose backend leads a group with a child in it, and a holder that leaves both running
  const dir = project()
  app(dir, ['open', '--no-build'])
  const { backends } = noted(dir)

  // When it is closed
  const { status, out } = app(dir, ['close'])

  // Then the backend got the TERM, its child none, and the group is gone
  assert.equal(status, 0, out)
  assert.ok(lines(dir, 'order.log').includes('backend'))
  assert.ok(!lines(dir, 'order.log').includes('backend-child'), lines(dir, 'order.log').join(','))
  groupGone(backends[0].pid)
})

test('an open whose main window never shows still stops the app and the backend it launched', () => {
  // Given an app that launches but never shows its main window
  const dir = project()

  // When it is opened
  const { status } = app(dir, ['open', '--no-build'], { NEVER_READY: '1' })

  // Then the open failed, and the app and backend noted at launch are gone
  assert.equal(status, 1)
  const { apps, backends } = noted(dir)
  groupGone(apps[0].pid)
  groupGone(backends[0].pid)
})

test('under xvfb the app is kept off Wayland: no WAYLAND_DISPLAY, an x11 session and the x11 platform', (t) => {
  // Given a Wayland session with xvfb-run to hand
  const dir = project()
  t.after(() => app(dir, ['close']))

  // When the app opens
  const { status, out } = app(dir, ['open', '--no-build'], { WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland' })

  // Then the holder ran without the Wayland display, in an x11 session, told to put the app on X
  assert.equal(status, 0, out)
  const [{ config, env }] = json(dir, 'holder.log')
  assert.deepEqual(env, { WAYLAND_DISPLAY: null, XDG_SESSION_TYPE: 'x11' })
  assert.equal(config.x11, true)
})

test('headed on a display, the app keeps the session it was given', (t) => {
  // Given a Wayland session
  const dir = project()
  t.after(() => app(dir, ['close']))

  // When the app opens headed
  app(dir, ['open', '--no-build', '--headed'], { WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland' })

  // Then the holder got the session as it was, and no x11 platform
  const [{ config, env }] = json(dir, 'holder.log')
  assert.deepEqual(env, { WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland' })
  assert.equal(config.x11, false)
})

test('close still stops the app when playwright-cli cannot run to detach', () => {
  // Given an open app
  const dir = project()
  app(dir, ['open', '--no-build'])

  // When it is closed with no playwright-cli to run
  const { status, out } = app(dir, ['close'], { SKRYMER_AI_PLAYWRIGHT_CLI: join(dir, 'no-such-cli') })

  // Then the holder was told to close and the app is forgotten
  assert.equal(status, 0, out)
  assert.equal(requests(dir).at(-1).route, 'close')
  assert.equal(existsSync(join(appDir(dir), 'app.json')), false)
})

test('a command with no app open stops, saying how to open it', () => {
  // Given an app never opened
  const dir = project()

  // When the backend is killed
  const { status, out } = app(dir, ['backend', 'kill'])

  // Then it stops and says to open the app first
  assert.equal(status, 1)
  assert.match(out, /^STOP: no app is open\. Open it first: node \S+verify-app\.mjs open/m)
})

test('a command whose holder has stopped stops, naming its log and how to open the app again', () => {
  // Given an app opened, whose holder then died
  const dir = project()
  app(dir, ['open', '--no-build'])
  const { pid } = JSON.parse(readFileSync(join(appDir(dir), 'app.json'), 'utf8'))
  process.kill(-pid, 'SIGKILL')

  // When the windows are asked for
  const { status, out } = app(dir, ['windows'])
  app(dir, ['close'])

  // Then it stops, naming the holder's log and open
  assert.equal(status, 1)
  assert.match(out, /^STOP: the app's holder is not answering \(\w+\): it stopped\. Its log: \S+holder\.log\. Open the app again: node \S+verify-app\.mjs open$/m)
})

test('open --keep-data keeps the data on close, and open --data starts the app on it again, keeping it', () => {
  // Given an app opened keeping its data, then closed
  const dir = project()
  app(dir, ['open', '--no-build', '--keep-data'])
  const kept = JSON.parse(readFileSync(join(appDir(dir), 'holder.json'), 'utf8')).dataDir
  const closed = app(dir, ['close'])
  // (the stand-in holder writes nothing, so the folder gets what the real app's user data would be)
  mkdirSync(join(kept, 'user-data'), { recursive: true })

  // When it is opened on that folder, then closed
  const reopened = app(dir, ['open', '--no-build', '--data', kept])
  const holder = JSON.parse(readFileSync(join(appDir(dir), 'holder.json'), 'utf8'))
  app(dir, ['close'])

  // Then close named the kept folder, the second open used it, and it is still there
  assert.ok(closed.out.includes(`its data is kept in ${kept}`), closed.out)
  assert.equal(reopened.status, 0, reopened.out)
  assert.equal(holder.dataDir, kept)
  assert.ok(existsSync(join(kept, 'user-data')))
})

test('open --data on a folder no walk kept stops, saying how to get one', () => {
  // Given a folder that isn't a kept data folder
  const dir = project()

  // When the app opens on it
  const { status, out } = app(dir, ['open', '--no-build', '--data', dir])

  // Then it stops and says what prints one
  assert.equal(status, 1)
  assert.match(out, /^STOP: \S+ is not a data folder a walk kept: open --keep-data, then close, prints one\./m)
})

/** What `show` printed in [out]. */
function shown(out) {
  const last = out.trim().split('\n').at(-1)
  assert.match(last, /^\{.*\}$/, `the command did not run: ${out}`)
  return JSON.parse(last)
}

test("display runs a command on the app's own display, with the caller's environment otherwise, and exits as it did", (t) => {
  // Given an app open off screen, on the display xvfb-run made
  const dir = project()
  t.after(() => app(dir, ['close']))
  app(dir, ['open', '--no-build'])

  // When a command is run on its display by a caller with a display of its own
  const { status, out } = app(dir, ['display', 'show'], { DISPLAY: ':0', XAUTHORITY: '/home/me/.Xauthority', CALLER: 'mine' })

  // Then the command got the app's display and authority file and the caller's own variable, and its exit code came back
  assert.deepEqual(shown(out), { args: [], DISPLAY: ':97', XAUTHORITY: '/xvfb/Xauthority', CALLER: 'mine' })
  assert.equal(status, 7, out)
})

test('display hands the command every argument unchanged, through the entrypoint too', (t) => {
  // Given an open app, and arguments a shell or the script's own options would take
  const dir = project()
  t.after(() => app(dir, ['close']))
  app(dir, ['open', '--no-build'])
  const args = ['-window', 'root', '--headed', '--data', '--packaged', '--', 'two words', `"it's"`, '$HOME;*', '', '--data=x']

  // When a command is run with them through verify.mjs
  const { status, out } = runScript(join('..', '..', 'desktop', 'scripts', 'verify.mjs'), dir, ['app', 'display', 'show', ...args], { PATH: `${join(dir, 'bin')}:${process.env.PATH}` })

  // Then it got each as it was, and its exit code came back
  assert.deepEqual(shown(out).args, args)
  assert.equal(status, 7, out)
})

test('display exits as a shell would for a command a signal ended', (t) => {
  // Given an open app
  const dir = project()
  t.after(() => app(dir, ['close']))
  app(dir, ['open', '--no-build'])

  // When the command is ended by SIGTERM
  const { status, out } = app(dir, ['display', 'sh', '-c', 'kill -TERM $$'])

  // Then the exit code is 128 and the signal's number
  assert.equal(status, 143, out)
})

test('display stops on a command that is not installed or cannot run, naming it, and on none at all', (t) => {
  // Given an open app, and a file that isn't executable
  const dir = project()
  t.after(() => app(dir, ['close']))
  app(dir, ['open', '--no-build'])

  // When a missing command, the file, and no command are run
  const missing = app(dir, ['display', 'no-such-tool', '-window', 'root'])
  const denied = app(dir, ['display', './cli.mjs'])
  const none = app(dir, ['display'])

  // Then each stops, the first two with the command's name and the last with the usage
  assert.deepEqual([missing.status, denied.status, none.status], [1, 1, 1])
  assert.match(missing.out, /^STOP: no-such-tool is not installed/m)
  assert.match(denied.out, /^STOP: \.\/cli\.mjs could not run \(EACCES\)/m)
  assert.match(none.out, /^STOP: usage: .*display <command> \[args…\]/m)
})

for (const [when, args, env] of [
  ['the app was opened headed', ['--headed'], {}],
  ['the machine has no xvfb-run', [], { SKRYMER_AI_XVFB_RUN: 'no-such-xvfb-run' }],
]) {
  test(`display runs the command on the user's own display when ${when}`, (t) => {
    // Given an app open on the user's display, which has no authority file named
    const dir = project()
    t.after(() => app(dir, ['close']))
    app(dir, ['open', '--no-build', ...args], { DISPLAY: ':5', XAUTHORITY: undefined, ...env })

    // When a command is run by a caller whose own display is another
    const { out } = app(dir, ['display', 'show'], { DISPLAY: ':6', XAUTHORITY: '/other/Xauthority' })

    // Then it ran on the app's, with no authority file, as the app has none
    assert.deepEqual(shown(out), { args: [], DISPLAY: ':5' })
  })
}

test('display stops with no app open, and with one whose holder has stopped, saying so', () => {
  // Given a project whose app was never opened
  const dir = project()

  // When a command is run on its display, then again once an app opened and its holder died
  const never = app(dir, ['display', 'show'])
  app(dir, ['open', '--no-build'])
  process.kill(-JSON.parse(readFileSync(join(appDir(dir), 'app.json'), 'utf8')).pid, 'SIGKILL')
  const died = app(dir, ['display', 'show'])
  app(dir, ['close'])

  // Then both stop, and say how to open the app
  assert.deepEqual([never.status, died.status], [1, 1])
  assert.match(never.out, /^STOP: no app is open\. Open it first: node \S+verify-app\.mjs open/m)
  assert.match(died.out, /^STOP: the app's holder stopped, and its display with it\. .*Open the app again: node \S+verify-app\.mjs open/m)
})

test('display stops while the app is still opening, before its display is known', (t) => {
  // Given an app whose state is the one open saves before the main window shows
  const dir = project()
  t.after(() => app(dir, ['close']))
  app(dir, ['open', '--no-build'])
  const file = join(appDir(dir), 'app.json')
  const { display, ...opening } = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify(opening))

  // When a command is run on its display
  const { status, out } = app(dir, ['display', 'show'])

  // Then it stops rather than run on the caller's display
  assert.equal(status, 1)
  assert.match(out, /^STOP: the app has not finished opening/m)
})

test('display stops on a Mac, saying the app has no display of its own there', () => {
  // Given a Mac
  const dir = project()
  writeFileSync(join(dir, 'mac.mjs'), "Object.defineProperty(process, 'platform', { value: 'darwin' })\n")

  // When a command is run on the app's display
  const { status, out } = app(dir, ['display', 'show'], { NODE_OPTIONS: `--import=${join(dir, 'mac.mjs')}` })

  // Then it stops and says why
  assert.equal(status, 1)
  assert.match(out, /^STOP: app display is for Linux.*a Mac/m)
})

test('display works while the app answers nothing, as under an error box', (t) => {
  // Given an open app whose holder is stopped where it stands, so no request is answered
  const dir = project()
  app(dir, ['open', '--no-build'])
  const { pid } = JSON.parse(readFileSync(join(appDir(dir), 'app.json'), 'utf8'))
  process.kill(-pid, 'SIGSTOP')
  t.after(() => {
    process.kill(-pid, 'SIGCONT')
    app(dir, ['close'])
  })

  // When a command is run on its display
  const { status, out } = app(dir, ['display', 'show'])

  // Then it ran there
  assert.equal(status, 7, out)
  assert.equal(shown(out).DISPLAY, ':97')
})

test("display still reaches the app's display after a relaunch", (t) => {
  // Given an app opened, then relaunched
  const dir = project()
  t.after(() => app(dir, ['close']))
  app(dir, ['open', '--no-build'])
  assert.equal(app(dir, ['relaunch']).status, 0)

  // When a command is run on its display
  const { out } = app(dir, ['display', 'show'])

  // Then it ran there
  assert.equal(shown(out).DISPLAY, ':97')
})

test('of the environment, the state file keeps the display and its authority file alone, and no error prints more', (t) => {
  // Given an app opened from an environment with a secret in it
  const dir = project()
  const secret = { SHOP_API_KEY: 'sk-made-up-secret' }
  t.after(() => app(dir, ['close']))
  const opened = app(dir, ['open', '--no-build'], secret)

  // When the state file is read, and a command that isn't installed is run with the secret set
  const state = readFileSync(join(appDir(dir), 'app.json'), 'utf8')
  const { out } = app(dir, ['display', 'no-such-tool'], secret)

  // Then the state holds the two variables, and the secret is in neither it nor what was printed
  assert.deepEqual(JSON.parse(state).display, { DISPLAY: ':97', XAUTHORITY: '/xvfb/Xauthority' })
  assert.doesNotMatch(state + opened.out + out, /SHOP_API_KEY|sk-made-up-secret/)
})
