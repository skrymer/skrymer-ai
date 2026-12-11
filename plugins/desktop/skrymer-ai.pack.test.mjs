import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { creators, plan, readAnswers } from '../core/scripts/new.mjs'
import { PNPM_MAJOR as CORE_PNPM_MAJOR } from '../core/scripts/toolchains.mjs'
import pack, { PNPM_MAJOR, PORTS, freePortFor, packageJson, portFor, portFree, portProblem } from './skrymer-ai.pack.mjs'

/** The wizard's packs, as installed beside this one. */
const installed = await creators(join(import.meta.dirname, '..', 'core'))

/** A machine with Java 25 and mise, as the wizard's plan reads it. */
const java25 = { has: () => true, readVersion: () => 'openjdk version "25.0.1" 2025-10-21' }

const desktop = (more = {}) => readAnswers(JSON.stringify({ name: 'shop', stacks: ['desktop'], group: 'dev.skrymer', port: '47123', github: 'no', ...more }), 'a.json', installed)

/** The plan for [answers] in a fresh empty folder, removed after. */
function planned(answers) {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-plan-'))
  try {
    return plan(dir, answers, installed, '', java25)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('the suggested port is the same for the same name, within the range, and differs between names', () => {
  // Given two names, one asked twice

  // When a port is suggested for each
  const [shop, again, ledger] = ['shop', 'shop', 'ledger'].map(portFor)

  // Then the same name gets the same port, both lie in the range, and the names differ
  assert.equal(shop, again)
  for (const port of [shop, ledger]) assert.ok(port >= PORTS.from && port <= PORTS.to, String(port))
  assert.notEqual(shop, ledger)
})

test('a taken suggestion moves to the next free port, wrapping round to the range\'s start, and stays put when none is free', async () => {
  // Given the name's own port and the next one taken, a range free only at its first port, and a range all taken
  const start = portFor('shop')
  const taken = new Set([start, start + 1])

  // When a free port is found in each
  const next = await freePortFor('shop', async (port) => !taken.has(port))
  const wrapped = await freePortFor('shop', async (port) => port === PORTS.from)
  const none = await freePortFor('shop', async () => false)

  // Then the first skips both, the second comes round to the start, and the last keeps the name's port
  assert.equal(next, start + 2)
  assert.equal(wrapped, PORTS.from)
  assert.equal(none, start)
})

test('a port something listens on is not free', async () => {
  // Given a server listening on a loopback port
  const server = createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()

  // When the port is probed
  const free = await portFree(port)
  await new Promise((resolve) => server.close(resolve))

  // Then it is taken
  assert.equal(free, false)
})

test('the port answer must be a whole number in the range', () => {
  // Given answers in range, out of it, and not numbers

  // When each is checked
  const reasons = ['47000', '47999', '46999', '48000', '47 000', '4.7e4', ''].map(portProblem)

  // Then only those in range pass
  assert.deepEqual(reasons.map(Boolean), [false, false, true, true, true, true, true])
  assert.equal(reasons[2], 'the port must be a whole number from 47000 to 47999')
})

test('the wizard suggests the name\'s free port as the default', async () => {
  // Given the port question

  // When its default is worked out for the app shop
  const suggested = await pack.create.questions.find(({ key }) => key === 'port').default({}, { name: 'shop' })

  // Then it is a port in the range that is free now
  assert.equal(portProblem(suggested), undefined)
  assert.equal(await portFree(Number(suggested)), true)
})

test('a desktop app builds the SPA proxying to the loopback port, the backend on SQLite bound to it, then the shell in desktop/', () => {
  // Given a desktop app shop on port 47123

  // When the wizard plans it
  const steps = planned(desktop())

  // Then the SPA is built in frontend/, proxying /api to 127.0.0.1:47123
  const vite = steps.find(({ root, write }) => root === 'frontend' && write === 'vite.config.ts')
  assert.match(vite.content(), /"\/api\/": "http:\/\/127\.0\.0\.1:47123"/)
  // And the backend in backend/, on SQLite, bound to the port with its actuator under /api
  const backend = steps.filter(({ root }) => root === 'backend')
  assert.ok(backend.some(({ name }) => /SQLite/.test(name)))
  const properties = backend.filter(({ edit }) => edit === 'src/main/resources/application.properties').reduce((text, step) => step.change(text), 'spring.application.name=shop\n')
  assert.match(properties, /\nserver\.address=127\.0\.0\.1\nserver\.port=47123\nmanagement\.endpoints\.web\.base-path=\/api\/actuator\n$/)
  // And the shell's files go in desktop/, the port in its own module, before its install
  const shell = steps.filter(({ root }) => root === 'desktop')
  assert.equal(shell.find(({ write }) => write === 'src/main/port.ts').content(), "// The backend's loopback port, as the wizard was answered; DESKTOP_BACKEND_PORT overrides it.\nexport const BACKEND_PORT = 47123\n")
  assert.ok(shell.some(({ write }) => write === 'electron.vite.config.ts'))
  assert.deepEqual(shell.at(-1).run, ['pnpm', 'install'])
  // And the shell's files, the SPA's and the backend's all come before the workflow's setup
  const setup = steps.findIndex(({ name }) => name === 'Set up the workflow')
  assert.ok(steps.findLastIndex(({ root }) => root) < setup)
})

test('a desktop app\'s database is SQLite, so an answers file naming another is refused', () => {
  // Given answers naming PostgreSQL

  // When they are read
  const read = () => desktop({ database: 'postgres' })

  // Then they are refused
  assert.throws(read, /"database" is sqlite for Desktop app, so it can't be postgres/)
})

test('a port out of the range is refused from an answers file', () => {
  // Given answers naming port 8080

  // When they are read
  const read = () => desktop({ port: '8080' })

  // Then they are refused, saying the range
  assert.throws(read, /from 47000 to 47999/)
})

test('the shell\'s package.json pins pnpm\'s major as core does, every tool exact, and the scripts the checks run', () => {
  // Given the shell's package.json for shop
  const pkg = JSON.parse(packageJson('shop'))

  // When its pins and scripts are read
  const versions = Object.values(pkg.devDependencies)

  // Then pnpm is core's major, every version exact and pinned for the weekly check, and each check names a script it has
  assert.equal(PNPM_MAJOR, CORE_PNPM_MAJOR)
  assert.equal(pkg.devEngines.packageManager.version, `^${CORE_PNPM_MAJOR}`)
  for (const version of versions) assert.match(version, /^\d+\.\d+\.\d+$/)
  assert.deepEqual(pkg.devDependencies, Object.fromEntries(Object.entries(pack.create.pins.npm).sort(([a], [b]) => a.localeCompare(b))))
  for (const [, script] of pack.check) assert.ok(pkg.scripts[script], script)
  assert.equal(pkg.productName, 'shop')
})

test('the starter files the ranges cover match the versions installed', () => {
  // Given the ranges the pack's starter files target, and the versions the wizard installs

  // When each range's major is set beside the installed one
  const majors = Object.entries(pack.versions).map(([name, range]) => [range.replace(/^\^/, ''), pack.create.pins.npm[name].split('.')[0]])

  // Then they agree
  for (const [range, installed] of majors) assert.equal(range, installed)
})

test('the shell\'s e2e config is never taken for a browser app\'s Playwright config', () => {
  // Given the starter files

  // When the e2e config's name is read
  const names = readFileSync(new URL('./skrymer-ai.pack.mjs', import.meta.url), 'utf8')

  // Then the shell has no playwright.config.ts, which the web-e2e pack detects
  assert.doesNotMatch(names, /'playwright\.config\.ts'/)
  assert.match(names, /'e2e\.config\.ts'/)
})

test('the shell gives the backend longer to stop than Spring\'s graceful shutdown may take before it kills it', () => {
  // Given the backend's defaults and the shell's backend module
  const defaults = readFileSync(new URL('../kotlin-spring/container/skrymer-ai-defaults.properties', import.meta.url), 'utf8')
  const backend = readFileSync(new URL('./create/src/main/backend.ts', import.meta.url), 'utf8')

  // When Spring's shutdown phase and the shell's grace are read
  const phase = Number(/^spring\.lifecycle\.timeout-per-shutdown-phase=(\d+)s$/m.exec(defaults)?.[1]) * 1000
  const grace = Number(/^export const SHUTDOWN_GRACE_MS = ([\d_]+)$/m.exec(backend)?.[1].replaceAll('_', ''))

  // Then the grace is longer, by at least five seconds for the JVM to exit
  assert.ok(grace >= phase + 5000, `grace ${grace}ms against Spring's ${phase}ms`)
})

test('the shell\'s workspace allows no build scripts, since Electron runs none and fetches its binary on first import', () => {
  // Given the steps that write the shell, and its starter test of Electron's package
  const workspace = pack.create.steps({ name: 'shop', port: '47123' }).find(({ write }) => write === 'pnpm-workspace.yaml').content()
  const written = pack.create.steps({ name: 'shop', port: '47123' }).map(({ write }) => write)

  // When the workspace's build policy is read
  const allowed = /^allowBuilds:/m.test(workspace)

  // Then it allows none, and the shell's own test fails should an Electron upgrade bring an install script
  assert.equal(allowed, false)
  assert.ok(written.includes('scripts/electron.test.ts'))
})
