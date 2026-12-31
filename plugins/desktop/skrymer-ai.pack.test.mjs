import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, matchesGlob, posix } from 'node:path'
import { createServer } from 'node:net'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { pathWith } from '../core/scripts/server-stubs.mjs'
import { GRADLE_RETRIES } from '../core/scripts/gradle-retries.mjs'
import { loadConfig } from '../core/scripts/config.mjs'
import { tempDir } from '../core/scripts/temp-dir.mjs'
import { runnerFor } from '../core/scripts/test-runners.mjs'
import { creators, plan, readAnswers } from '../core/scripts/new.mjs'
import { releaseStarters } from '../core/scripts/starters.mjs'
import { PNPM_MAJOR as CORE_PNPM_MAJOR } from '../core/scripts/toolchains.mjs'
import { OPENAPI_DOCUMENT } from '../kotlin-spring/skrymer-ai.pack.mjs'
import imported, { BACKEND_DOCUMENT, DEV_SHELL_TOKEN, DEV_UI_TOKEN, GET_NONCE, PNPM_MAJOR, PORTS, PRESETS, freePortFor, packageJson, portFor, portFree, portModule, portProblem, withSpaRules, withSpaRulesFormatIgnored } from './skrymer-ai.pack.mjs'
import reactPack, { DEV_PORTS, devPortFor } from '../react/skrymer-ai.pack.mjs'
import { withPart } from '../core/scripts/parts.mjs'
import { reformatsIn } from '../core/scripts/prettier-ignore.mjs'

/** The pack, its steps given what the planner gives them beside the answers: core's withPart. */
const pack = { ...imported, create: { ...imported.create, steps: (answers, context = {}) => imported.create.steps(answers, { withPart, ...context }) } }

/** The wizard's packs, as installed beside this one. */
const installed = await creators(join(import.meta.dirname, '..', 'core'))

/** A machine with Java 25 and mise, as the wizard's plan reads it. */
const java25 = { has: () => true, readVersion: () => 'openjdk version "25.0.1" 2025-10-21' }

const desktop = (more = {}) => readAnswers(JSON.stringify({ name: 'shop', stacks: ['desktop'], group: 'dev.skrymer', port: '23123', devPort: '24123', mcp: 'yes', database: 'sqlite', github: 'no', ...more }), 'a.json', installed)

/** The shell's files among the wizard's [steps], by their path in desktop/. */
const shellOf = (steps) => Object.fromEntries(steps.filter(({ root, write }) => root === 'desktop' && write).map(({ write, content }) => [write, content()]))

/** The shell's files the wizard writes for [answers], by their path in desktop/. */
const shellFiles = (answers) => shellOf(planned(answers))

/** The plan for [answers] in a fresh empty folder, removed after. */
function planned(answers) {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-plan-'))
  try {
    return plan(dir, answers, installed, '', java25)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

let everyPlan
/** The plan for each MCP and database answer, made once: `answers` naming them, and its `steps`. */
const everyAnswer = () =>
  (everyPlan ??= ['yes', 'no'].flatMap((mcp) => ['sqlite', 'embedded-postgres'].map((database) => ({ answers: `${mcp} ${database}`, steps: planned(desktop({ mcp, database })) }))))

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

test('the suggested range is 1,000 ports below 32768, where Linux takes ports for outgoing connections from by default', () => {
  // Given many names
  const names = Array.from({ length: 5000 }, (_, at) => `app-${at}`)

  // When a port is suggested for each
  const ports = names.map(portFor)

  // Then none is 32768 or above, so no outgoing connection takes one, and they spread over 1,000 ports
  assert.ok(Math.max(...ports) < 32768, String(Math.max(...ports)))
  assert.equal(PORTS.to - PORTS.from + 1, 1000)
  assert.ok(new Set(ports).size > 900, String(new Set(ports).size))
})

test('a port typed in must be a whole number in the range, and one from an answers file may also be from the range before v0.10.6', () => {
  // Given answers in the range, in the one before it, out of both, and not numbers
  const answers = ['23000', '23999', '47000', '47999', '22999', '24000', '46999', '48000', '23 000', '2.3e4', '']

  // When each is checked as typed in, and as read from an answers file
  const typed = answers.filter((answer) => !portProblem(answer))
  const recorded = answers.filter((answer) => !portProblem(answer, { recorded: true }))

  // Then only the range passes when typed in, and a file's may be of either
  assert.deepEqual(typed, ['23000', '23999'])
  assert.deepEqual(recorded, ['23000', '23999', '47000', '47999'])
  assert.equal(portProblem('24000'), 'the port must be a whole number from 23000 to 23999')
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
  // Given a desktop app shop on port 23123

  // When the wizard plans it
  const steps = planned(desktop())

  // Then the SPA is built in frontend/, proxying /api to 127.0.0.1:23123 with the dev profile's UI token, under the backend's own Host
  const vite = steps.find(({ root, write }) => root === 'frontend' && write === 'vite.config.ts').content()
  assert.match(vite, /"\/api\/": \{\n\s*target: "http:\/\/127\.0\.0\.1:23123",\n\s*changeOrigin: true,/)
  assert.ok(vite.includes(`headers: { Authorization: "Bearer ${DEV_UI_TOKEN}" }`))
  // And never the shell's own dev token, so the renderer can't manage the API key in dev either
  assert.ok(!vite.includes(DEV_SHELL_TOKEN))
  // And the backend in backend/, on SQLite, bound to the port with its actuator under /api
  const backend = steps.filter(({ root }) => root === 'backend')
  assert.ok(backend.some(({ name }) => /SQLite/.test(name)))
  const properties = backend.filter(({ edit }) => edit === 'src/main/resources/application.properties').reduce((text, step) => step.change(text), 'spring.application.name=shop\n')
  assert.match(properties, /\nserver\.address=127\.0\.0\.1\nserver\.port=23123\nmanagement\.endpoints\.web\.base-path=\/api\/actuator\n$/)
  // And its local API guarded, its dev profile accepting the same UI token and the shell's own dev token, from the shell's page or the dev server's
  assert.match(backend[0].run.at(-1), /dependencies=[^&]*security/)
  const dev = backend.find(({ write }) => write === 'src/main/resources/config/application-dev.properties').content()
  assert.match(dev, new RegExp(`^app\\.local-api\\.ui-token=${DEV_UI_TOKEN}$`, 'm'))
  assert.match(dev, new RegExp(`^app\\.local-api\\.shell-token=${DEV_SHELL_TOKEN}$`, 'm'))
  assert.notEqual(DEV_SHELL_TOKEN, DEV_UI_TOKEN)
  assert.match(dev, /^app\.local-api\.allowed-origins=app:\/\/app,http:\/\/localhost:24123$/m)
  // And the shell's files go in desktop/, the port in its own module, before its install, the last of its steps before setup's
  const shell = steps.filter(({ root }) => root === 'desktop')
  assert.equal(shell.find(({ write }) => write === 'src/main/port.ts').content(), "// The backend's loopback port, as the wizard was answered; DESKTOP_BACKEND_PORT overrides it.\nexport const BACKEND_PORT = 23123\n\n// The SPA's dev server's port, the same as in frontend/dev-port.ts; DESKTOP_DEV_URL overrides the URL.\nexport const DEV_PORT = 24123\n")
  assert.ok(shell.some(({ write }) => write === 'electron.vite.config.ts'))
  assert.deepEqual(shell.filter(({ hint }) => !hint).at(-1).run, ['pnpm', 'install'])
  // And the shell's files, the SPA's and the backend's all come before the workflow's setup, and after it only the backend's run writing its OpenAPI document, once setup's files are there, then the SPA's generating its client from it and formatting itself, then the shell formatting itself
  const setup = steps.findIndex(({ name }) => name === 'Set up the workflow')
  assert.ok(steps.slice(0, setup).findLastIndex(({ root }) => root === 'desktop') > steps.slice(0, setup).findLastIndex(({ root }) => root === 'backend'))
  assert.deepEqual(steps.slice(setup).filter(({ root }) => root).map(({ root, run }) => [root, run?.join(' ')]), [['backend', './gradlew --quiet test --tests *.OpenApiDocumentTest'], ['frontend', 'pnpm generate:api'], ['frontend', 'pnpm exec prettier --write --log-level warn .'], ['desktop', 'pnpm exec prettier --write --log-level warn .']])
})

test('the scaffold check holds the whole shell to Prettier, its starters to ESLint, and names every file a step writes there, for every answer', () => {
  // Given the desktop pack, and the wizard's plan for each MCP and database answer
  const plans = everyAnswer().map(({ steps }) => steps)

  // When its starters and its format check are read
  const { files, check } = pack.starters

  // Then Prettier checks the whole shell, ESLint the starters with no warning, and every file a step writes in the shell is a starter
  assert.deepEqual(pack.formatCheck, [['pnpm', 'exec', 'prettier', '--check', '.']])
  assert.deepEqual(check, [['pnpm', 'exec', 'eslint', '--max-warnings', '0', '--no-warn-ignored']])
  const written = new Set(plans.flatMap((steps) => Object.keys(shellOf(steps))))
  assert.deepEqual([...written].filter((path) => !files.includes(path)), [])
})

test('the shell\'s author is the same wherever the plan runs, so the scaffold check\'s plan writes the package.json the wizard did', () => {
  // Given a global git identity, and a repository whose own config names another, as a checkout the scaffold check runs from may
  const dir = tempDir('desktop-author-')
  writeFileSync(join(dir, 'global'), '[user]\n\tname = Global Name\n\temail = global@example.com\n')
  const repo = join(dir, 'repo')
  mkdirSync(repo)
  const env = { ...process.env, GIT_CONFIG_GLOBAL: join(dir, 'global'), GIT_CONFIG_NOSYSTEM: '1' }
  for (const name of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'EMAIL']) delete env[name]
  spawnSync('git', ['init', '--quiet'], { cwd: repo, env })
  spawnSync('git', ['config', 'user.name', 'Local Name'], { cwd: repo, env })
  const authorIn = (cwd) => spawnSync('node', ['--input-type=module', '-e', `import { gitAuthor } from ${JSON.stringify(join(import.meta.dirname, 'skrymer-ai.pack.mjs'))}; console.log(JSON.stringify(gitAuthor()))`], { cwd, env, encoding: 'utf8' }).stdout.trim()

  // When the author is read from inside that repository and from the folder beside it
  const [inside, beside] = [repo, dir].map(authorIn)

  // Then both read the global identity, never the repository's own
  assert.equal(inside, JSON.stringify({ name: 'Global Name', email: 'global@example.com' }))
  assert.equal(beside, inside)
})

test('the wizard formats the shell with its own Prettier config as its last step there, once setup has applied', () => {
  // Given the desktop stack's answers
  const answers = { name: 'shop', port: '47123', mcp: 'yes', database: 'sqlite' }

  // When its settled steps are read
  const settled = pack.create.settled(answers)

  // Then the one step writes the whole shell in the format, through the shell's own Prettier
  assert.deepEqual(settled, [{ name: 'Format the shell with its own Prettier config', root: 'desktop', run: ['pnpm', 'exec', 'prettier', '--write', '--log-level', 'warn', '.'] }])
})

test('every file the wizard writes for a desktop app ends in a newline, whichever parts its answers leave out', () => {
  // Given the wizard's plan for each MCP and database answer
  const plans = everyAnswer()

  // When each file a step writes is read
  const unended = plans.flatMap(({ answers, steps }) => steps.filter(({ write }) => write).filter(({ content }) => !content().endsWith('\n')).map(({ root, write }) => `${answers}: ${root}/${write}`))

  // Then none lacks its final newline (#336)
  assert.deepEqual(unended, [])
})

test('the wizard asks whether to serve MCP, yes first, naming what it costs at startup, and an answers file must say', () => {
  // Given the desktop stack's questions
  const question = pack.create.questions.find(({ key }) => key === 'mcp')

  // When the MCP question is read, and an answers file without it is read
  const unanswered = () => desktop({ mcp: undefined })

  // Then it offers yes, the recommended answer, before no, says what it costs, and a file must answer it
  assert.deepEqual(question.options.map(({ value }) => value), ['yes', 'no'])
  assert.match(question.header, /MCP/)
  assert.match(question.header, /startup/)
  assert.throws(unanswered, /"mcp" must be one of yes, no/)
})

test('a desktop app serving MCP has its backend serve it, and the shell\'s README, e2e test and forwarding test cover it, with no part markers left', () => {
  // Given a desktop app whose user said yes to MCP

  // When the wizard plans it
  const steps = planned(desktop({ mcp: 'yes' }))

  // Then the backend serves MCP beside the example's REST endpoint
  const backend = steps.filter(({ root }) => root === 'backend')
  assert.ok(backend.some(({ write }) => write?.endsWith('greeting/api/GreetingTools.kt')))
  assert.ok(backend.some(({ edit, name }) => edit === 'build.gradle.kts' && /MCP server/.test(name)))
  // And the shell's README, e2e tests, their MCP helpers and forwarding test speak of it, their markers gone
  const shell = shellOf(steps)
  assert.match(shell['README.md'], /^## Letting an AI agent call the app$/m)
  assert.match(shell['e2e/app.spec.ts'], /an agent with the API key opens an MCP session and lists the app's tools/)
  assert.match(shell['e2e/greeting.spec.ts'], /from "\.\/support\/mcp\.ts"/)
  assert.match(shell['e2e/support/mcp.ts'], /export async function openedSession\(/)
  assert.match(shell['src/main/protocol.test.ts'], /leave out MCP/)
  for (const [path, text] of Object.entries(shell)) assert.doesNotMatch(text, /<\/?mcp>/, path)
})

test('a desktop app serving no MCP keeps its REST example, with no MCP in the backend\'s plan or the shell\'s README, e2e test or forwarding test', () => {
  // Given a desktop app whose user said no to MCP

  // When the wizard plans it
  const steps = planned(desktop({ mcp: 'no' }))

  // Then the backend writes no MCP piece, and still the example's REST endpoint
  const backend = steps.filter(({ root }) => root === 'backend')
  assert.deepEqual(backend.filter(({ name }) => /MCP/.test(name)).map(({ name }) => name), [])
  assert.ok(backend.some(({ write }) => write?.endsWith('greeting/api/GreetingController.kt')))
  // And the shell has no MCP helpers for its e2e tests, and its files never name MCP, nor leave two blank lines where its part was
  const shell = shellOf(steps)
  assert.equal(shell['e2e/support/mcp.ts'], undefined)
  for (const [path, text] of Object.entries(shell)) {
    assert.doesNotMatch(text, /\bmcp\b/i, path)
    assert.doesNotMatch(text, /\n\n\n/, path)
  }
})

test('the shell attaches with the dev tokens the backend\'s dev profile has, and loads the dev server whose origin the profile allows', () => {
  // Given the shell's token module and settings, as the wizard writes them
  const token = readFileSync(new URL('./create/src/main/token.ts', import.meta.url), 'utf8')
  const settings = readFileSync(new URL('./create/src/main/settings.ts', import.meta.url), 'utf8')

  // When their dev tokens and dev URL are read

  // Then they are the ones the wizard gives the SPA and the backend
  assert.ok(token.includes(`export const DEV_UI_TOKEN = "${DEV_UI_TOKEN}"`))
  assert.ok(token.includes(`export const DEV_SHELL_TOKEN = "${DEV_SHELL_TOKEN}"`))
  assert.ok(settings.includes('env.DESKTOP_DEV_URL ?? `http://localhost:${DEV_PORT}`'))
})

test('Vite, Playwright, the shell and the backend\'s dev profile agree on the project\'s own dev port, in every stack with a SPA', () => {
  // Given a frontend alone, one beside a backend and a desktop app, each on dev port 24123
  const alone = readAnswers(JSON.stringify({ name: 'shop', stacks: ['react'], devPort: '24123' }), 'a.json', installed)
  const paired = readAnswers(JSON.stringify({ name: 'shop', stacks: ['react', 'kotlin-spring'], devPort: '24123', group: 'dev.skrymer', database: 'postgres' }), 'a.json', installed)
  const fileOf = (steps, root, path) => steps.find((step) => step.root === root && step.write === path)?.content()

  // When each is planned
  const spas = [[planned(alone), undefined], [planned(paired), 'frontend'], [planned(desktop()), 'frontend']]
  const app = spas[2][0]

  // Then one module names the port, Vite serves on it or fails, and Playwright waits on it and tests it, none naming another
  for (const [steps, root] of spas) {
    assert.match(fileOf(steps, root, 'dev-port.ts'), /^export const DEV_PORT = 24123$/m)
    const vite = fileOf(steps, root, 'vite.config.ts')
    assert.match(vite, /import \{ DEV_PORT \} from "\.\/dev-port\.ts"/)
    assert.match(vite, /server: \{\n {4}port: DEV_PORT,\n {4}strictPort: true,\n/)
    const playwright = fileOf(steps, root, 'playwright.config.ts')
    assert.match(playwright, /import \{ DEV_PORT \} from "\.\/dev-port"/)
    assert.equal(playwright.match(/\b(?:baseURL|url): `http:\/\/localhost:\$\{DEV_PORT\}`/g)?.length, 2, playwright)
    for (const text of [vite, playwright]) assert.doesNotMatch(text, /5173/)
  }
  // And the shell loads that port in dev, which its navigation guard and dev policy take from the same URL, and the backend's dev profile allows its origin
  assert.match(fileOf(app, 'desktop', 'src/main/port.ts'), /^export const DEV_PORT = 24123$/m)
  assert.match(fileOf(app, 'desktop', 'src/main/settings.ts'), /env\.DESKTOP_DEV_URL \?\? `http:\/\/localhost:\$\{DEV_PORT\}`/)
  assert.doesNotMatch(fileOf(app, 'desktop', 'src/main/security.ts'), /localhost:\d/)
  assert.match(fileOf(app, 'backend', 'src/main/resources/config/application-dev.properties'), /allowed-origins=app:\/\/app,http:\/\/localhost:24123$/m)
})

test('the dev port\'s range and the backend\'s never meet, and one name takes the same place in each', () => {
  // Given many names
  const names = Array.from({ length: 200 }, (_, at) => `app-${at}`)

  // When both ports are suggested for each
  const places = names.map((name) => [portFor(name) - PORTS.from, devPortFor(name) - DEV_PORTS.from])

  // Then the ranges are apart, and the two packs' copies of the hash agree
  assert.ok(DEV_PORTS.from > PORTS.to, `${DEV_PORTS.from} is in the backend's range`)
  for (const [backend, dev] of places) assert.equal(dev, backend)
})

test('a shell or a backend that names another dev port than Vite serves the SPA on is a step by hand, one made before the port was in port.ts included', () => {
  // Given a desktop app as the wizard writes it, one whose Vite moved on, and apps made before v0.11 on 5173, still there, moved in Vite alone, and moved in all three
  const DEV_PROPERTIES = '../backend/src/main/resources/config/application-dev.properties'
  const origins = (port) => ({ [DEV_PROPERTIES]: `app.local-api.allowed-origins=app://app,http://localhost:${port}\n` })
  const app = { 'src/main/port.ts': portModule(23123, 24123), ...origins(24123) }
  const older = (port = 5173) => ({ 'src/main/port.ts': 'export const BACKEND_PORT = 23123\n', 'src/main/settings.ts': `devUrl: mode === "attach" ? (env.DESKTOP_DEV_URL ?? "http://localhost:${port}") : null`, ...origins(port) })
  const stepsOf = (files, port) => pack.hand({ read: (path) => files[path] ?? null, root: 'desktop', reformats: () => false, devPorts: port === undefined ? [] : [{ root: '../site', port: 9999 }, { root: '../frontend', port }] }).filter(({ todo }) => /Vite serves the SPA/.test(todo))
  const pathsOf = (...args) => stepsOf(...args).map(({ path }) => path)

  // When setup reads each beside the port Vite serves on
  const agreeing = [pathsOf(app, 24123), pathsOf(older(), 5173), pathsOf(older(24500), 24500)]
  const moved = [pathsOf(app, 24999), pathsOf(older(), 24500)]
  // And where Vite's port can't be told, the shell's dev script names the URL, or the origins are resolved elsewhere
  const unsure = [pathsOf(app), pathsOf({ ...app, 'scripts/dev.ts': 'env: { DESKTOP_DEV_URL: url }', [DEV_PROPERTIES]: 'app.local-api.allowed-origins=${ORIGINS}\n' }, 24999)]

  // Then the two that disagree are named, at the file that holds the shell's and at the backend's, and no other
  assert.deepEqual(agreeing, [[], [], []])
  assert.deepEqual(moved, [['src/main/port.ts', DEV_PROPERTIES], ['src/main/settings.ts', DEV_PROPERTIES]])
  assert.deepEqual(unsure, [[], []])
  for (const { todo } of stepsOf(older(), 24500)) assert.match(todo, /http:\/\/localhost:24500/)
})

test('a desktop app\'s database is one it runs itself, SQLite or embedded PostgreSQL, so an answers file naming a server one is refused', () => {
  // Given answers naming a PostgreSQL server, and answers naming none

  // When they are read
  const server = () => desktop({ database: 'postgres' })
  const none = () => desktop({ database: undefined })

  // Then both are refused, naming the two it may be
  assert.throws(server, /"database" must be one of sqlite, embedded-postgres/)
  assert.throws(none, /"database" must be one of sqlite, embedded-postgres/)
})

test('a desktop app on SQLite has backup and restore in its shell, and none of the shipped PostgreSQL, with no part markers left', () => {
  // Given a desktop app on SQLite

  // When the wizard plans it
  const steps = planned(desktop({ database: 'sqlite' }))

  // Then the shell has backup and restore, in its menu, README and e2e test, and ships no PostgreSQL
  const shell = shellOf(steps)
  assert.ok('src/main/backup.ts' in shell)
  assert.match(shell['src/main/menu.ts'], /Back up…/)
  assert.match(shell['README.md'], /^## Backing up and restoring$/m)
  assert.match(shell['e2e/app.spec.ts'], /File ▸ Back up… saves the data/)
  assert.match(shell['e2e/app.spec.ts'], /extension: "db", magic: "SQLite format 3\\0"/)
  assert.match(shell['src/main/backend.ts'], /--enable-native-access=ALL-UNNAMED/)
  for (const [path, text] of Object.entries(shell)) {
    assert.doesNotMatch(text, /postgres/i, path)
    assert.doesNotMatch(text, /<\/?(sqlite|backup)>/, path)
    assert.doesNotMatch(text, /\n\n\n/, path)
  }
})

test('a desktop app on embedded PostgreSQL ships its binaries, explains its failures, upgrades its data behind the splash and backs it up, with no SQLite nor part markers left', () => {
  // Given a desktop app on embedded PostgreSQL

  // When the wizard plans it
  const steps = planned(desktop({ database: 'embedded-postgres' }))

  // Then the backend runs the PostgreSQL the build downloads
  const backend = steps.filter(({ root }) => root === 'backend')
  assert.ok(backend.some(({ write }) => write?.endsWith('database/EmbeddedPostgres.kt')))
  // And the shell passes the binaries, bundles them, checks glibc, and explains the database's exit codes
  const shell = shellOf(steps)
  assert.match(shell['src/main/backend.ts'], /--app\.postgres\.binaries=/)
  assert.match(shell['src/main/backend.ts'], /export function glibcFailure/)
  assert.match(shell['electron-builder.yml'], /postgres\/\*\*/)
  assert.match(shell['scripts/build-all.ts'], /postgresqlBinaries/)
  assert.match(shell['README.md'], /^## The database$/m)
  assert.match(shell['e2e/app.spec.ts'], /a newer major version of PostgreSQL made, as a downgraded app finds it, shows the failure window/)
  // And the splash says while the backend upgrades the data to a new major, which the e2e test proves from the previous major
  assert.match(shell['src/main/index.ts'], /upgrade\.upgradingTo\(\)/)
  // And the health wait counts its deadline from when the upgrade was last heard, so one begun and ended within a request still counts
  assert.match(shell['src/main/index.ts'], /lastAt: upgrade\.lastHeard\(\)/)
  assert.match(shell['src/main/backend.ts'], /case EXIT_DATABASE_UPGRADE_FAILED:/)
  assert.match(shell['scripts/e2e.ts'], /previousPostgresqlBinaries/)
  assert.match(shell['e2e/app.spec.ts'], /an update that brings a new major version of PostgreSQL upgrades the data behind the splash/)
  assert.match(shell['README.md'], /^### When an update brings a new major version of PostgreSQL$/m)
  // And backup and restore, the shell's the same as on SQLite, its e2e test expecting pg_dump's archive
  assert.ok('src/main/backup.ts' in shell && 'src/main/backup.test.ts' in shell)
  assert.match(shell['src/main/menu.ts'], /Back up…/)
  assert.match(shell['README.md'], /^## Backing up and restoring$/m)
  assert.match(shell['e2e/app.spec.ts'], /File ▸ Back up… saves the data/)
  assert.match(shell['e2e/app.spec.ts'], /extension: "dump", magic: "PGDMP"/)
  // And none of SQLite's native access
  for (const [path, text] of Object.entries(shell)) {
    assert.doesNotMatch(text, /sqlite|native-access|app\.db/i, path)
    assert.doesNotMatch(text, /<\/?(postgres|backup)>/, path)
    assert.doesNotMatch(text, /\n\n\n/, path)
  }
})

test("a quit's waits nest: Spring's graceful phase, then PostgreSQL's fast and immediate shutdowns, end before the shell kills the group", () => {
  // Given the backend's graceful phase, its PostgreSQL's shutdown waits and the exit's wait for the contexts, and the shell's grace
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const seconds = (text, name) => Number(text.match(new RegExp(`${name}: Duration = Duration\\.ofSeconds\\((\\d+)\\)`))[1])
  const graceful = Number(read('../kotlin-spring/container/skrymer-ai-defaults.properties').match(/timeout-per-shutdown-phase=(\d+)s/)[1])
  const server = read('../kotlin-spring/embedded-postgres/EmbeddedPostgres.kt')
  const stop = seconds(server, 'FAST_SHUTDOWN') + seconds(server, 'IMMEDIATE_SHUTDOWN')
  const contextClose = seconds(read('../kotlin-spring/embedded-postgres/Clusters.kt'), 'CONTEXT_CLOSE')
  const grace = Number(read('create/src/main/backend.ts').match(/SHUTDOWN_GRACE_MS = ([\d_]+)/)[1].replaceAll('_', '')) / 1000

  // When each way the backend stops is added up, with a margin for the rest of the JVM's exit
  const margin = 5
  const [closing, exiting] = [graceful + stop, contextClose + stop]

  // Then the exit waits out Spring's phase, and both ways end, PostgreSQL's log written, before the shell's SIGKILL
  assert.ok(contextClose > graceful, `the exit waits ${contextClose}s, Spring's phase ${graceful}s`)
  assert.ok(closing + margin <= grace, `a close takes up to ${closing}s, the shell waits ${grace}s`)
  assert.ok(exiting + margin <= grace, `an exit takes up to ${exiting}s, the shell waits ${grace}s`)
})

test('a port out of the range is refused from an answers file', () => {
  // Given answers naming port 8080

  // When they are read
  const read = () => desktop({ port: '8080' })

  // Then they are refused, saying the range
  assert.throws(read, /from 23000 to 23999/)
})

test('setup plans the starters of an app recorded on a port from 47000 to 47999, and before the dev port was asked, on the ports it has', async () => {
  // Given the recorded answers of an app on port 47123, as an earlier release's wizard left them
  const recorded = { name: 'shop', stacks: ['desktop'], group: 'dev.skrymer', port: '47123', mcp: 'yes', database: 'sqlite', github: 'no', release: 'v0.10.5' }

  // When this release's starters are worked out for them, as setup does to name the ones a release changed
  const starters = await releaseStarters(join(import.meta.dirname, '..', 'core'), recorded)

  // Then they aren't refused, and the app keeps the backend's port and Vite's own
  assert.match(starters.get('desktop/src/main/port.ts'), /BACKEND_PORT = 47123$/m)
  for (const path of ['desktop/src/main/port.ts', 'frontend/dev-port.ts']) assert.match(starters.get(path), /DEV_PORT = 5173$/m)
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

test('undici, which the backup and restore use, is installed on either database', () => {
  // Given the package.json each database's plan writes for the shell
  const written = (database) => pack.create.steps({ name: 'shop', port: '47123', database }).find(({ write }) => write === 'package.json').content()
  const [sqlite, postgres] = ['sqlite', 'embedded-postgres'].map((database) => JSON.parse(written(database)).devDependencies)

  // When undici is looked for

  // Then both apps have it at the pinned version
  assert.equal(sqlite.undici, pack.create.pins.npm.undici)
  assert.equal(postgres.undici, pack.create.pins.npm.undici)
})

test('the starter files the ranges cover match the versions installed', () => {
  // Given the ranges the pack's starter files target, and the versions the wizard installs

  // When each range's major is set beside the installed one
  const majors = Object.entries(pack.versions).map(([name, range]) => [range.replace(/^\^/, ''), pack.create.pins.npm[name].split('.')[0]])

  // Then they agree
  for (const [range, installed] of majors) assert.equal(range, installed)
})

test('the shell\'s e2e tests take their folders, the app and its data from fixtures, and the launch leaves the data folder to its caller', () => {
  // Given a desktop app as the wizard plans it
  const steps = planned(desktop())

  // When its e2e support, spec and launch are read
  const shell = shellOf(steps)
  const [support, spec, launch] = ['e2e/support/app.ts', 'e2e/app.spec.ts', 'scripts/launch.ts'].map((file) => shell[file] ?? '')

  // Then the support file extends Playwright's test with the fixtures, and launches the app with Electron's user data in the test's folder
  assert.match(support, /base\.extend</)
  for (const fixture of ['dirs', 'running', 'launch', 'app', 'seed']) assert.match(support, new RegExp(`^\\s*${fixture}:\\s*async\\s*\\(`, 'm'), fixture)
  assert.match(support, /args:\s*\[\s*`--user-data-dir=\$\{dirs\.userDataDir\}`/)
  // And the launch's teardown quits each app still running, killing the group of one whose close fails or hangs, and forgets an app whose process exits
  assert.match(support, /for\s*\(\s*const app of [^\n]*\brunning\b[^\n]*\)\s*await quit\(app\)/)
  assert.match(support, /async function quit\([^]*?app\.close\(\)[^]*?catch\s*\{\s*killGroup\(app\.process\(\)\.pid\)/)
  assert.match(support, /function killGroup\([^]*?process\.kill\(-pid, "SIGKILL"\)/)
  assert.match(support, /app\.process\(\)\.once\("exit", \(\) => running\.delete\(app\)\)/)
  // And the folders go only once nothing runs on them: their processes' groups killed and waited for, then removed with retries
  assert.match(support, /await use\(dirsIn\(root\)\)\s*await release\(root\)/)
  assert.match(support, /export async function release\([^]*?process\.kill\([^]*?\.toEqual\(\[\]\)[^]*?rmSync\(root,[^)]*maxRetries/)
  // And seed posts from the main window of the newest app still running, and fails on any status but 2xx, with no credential
  assert.match(support, /\[\.\.\.running\]\.at\(-1\)[^]*?mainWindow\(app\)[^]*?fetch\(path/)
  assert.match(support, /if\s*\(\s*!response\.ok\s*\)\s*throw/)
  assert.doesNotMatch(support, /Authorization|ipcRenderer|ipcMain|copyFileSync/)
  // And the spec's tests take their fixtures from it, never Playwright's own test, with no folders of their own and no try/finally
  assert.match(spec, /import \{[^}]*\btest\b[^}]*\} from "\.\/support\/app\.ts"/)
  assert.doesNotMatch(spec, /^import \{[^}]*\b(?:test|expect)\b[^}]*\} from "@playwright\/test"/m)
  assert.doesNotMatch(spec, /function folders\(|mkdtempSync|\bfinally\b/)
  // And the launch says its caller owns the data folder, and names none itself
  assert.match(launch, /the caller owns the data folder/i)
  assert.doesNotMatch(launch, /DESKTOP_DATA_DIR/)
})

test('the shell\'s shared e2e test asserts only what every app keeps, with MCP or without, and the starter example\'s own spec, which goes with it, asserts its greeting', () => {
  // Given desktop apps serving MCP and serving none, as the wizard plans them
  const [withMcp, withoutMcp] = ['yes', 'no'].map((mcp) => shellFiles(desktop({ mcp })))

  // When their shared e2e tests and the starter example's are read
  const shared = [withMcp, withoutMcp].map((shell) => shell['e2e/app.spec.ts'] ?? '')
  const [starter, starterWithoutMcp] = [withMcp, withoutMcp].map((shell) => shell['e2e/greeting.spec.ts'] ?? '')

  // Then neither shared test names the starter screen, its example endpoint or the example's MCP tool, so an app that replaced them takes it as it is
  for (const text of shared) assert.doesNotMatch(text, /Hello, world!|Project ready!|greet/i)
  // And each still checks the SPA renders into its root, the backend answers through /api, and the CSP holds; with MCP, that an agent with the key lists the tools
  for (const text of shared) {
    assert.match(text, /await expect\(page\.locator\("#root"\)\)\.not\.toBeEmpty\(\)/)
    assert.match(text, /expect\(answer\.status\)\.toBe\("UP"\)/)
    assert.match(text, /expect\(violations\)\.toEqual\(\[\]\)/)
  }
  assert.match(shared[0], /expect\(Array\.isArray\(listed\.answer\.result\.tools\)\)\.toBe\(true\)/)
  // And the starter example's spec takes the fixtures from the support file, asserts the heading and the greeting, and with MCP the example's tool answering as its endpoint does, in one launch
  for (const text of [starter, starterWithoutMcp]) {
    assert.match(text, /import \{[^}]*\btest\b[^}]*\} from "\.\/support\/app\.ts"/)
    assert.match(text, /getByRole\("heading", \{ name: "Project ready!" \}\)/)
    assert.match(text, /getByRole\("status"\)\.filter\(\{ hasText: "Hello, world!" \}\)/)
    assert.equal(text.match(/^test\(/gm)?.length, 1)
  }
  assert.match(starter, /name: "greet", arguments: \{ name: "Ada" \}/)
  assert.match(starter, /backendUrl\("\/api\/greetings\?name=Ada"\)/)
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

test('the shell\'s workspace denies the one build script its tooling has, electron-winstaller\'s, which only picks a 7-Zip for Windows installers', () => {
  // Given the steps that write the shell, and its starter test of the installed packages' scripts
  const steps = pack.create.steps({ name: 'shop', port: '47123' })
  const workspace = steps.find(({ write }) => write === 'pnpm-workspace.yaml').content()
  const written = steps.map(({ write }) => write)

  // When the workspace's build policy is read
  const policy = /^allowBuilds:\n((?: {2}.+\n)*)/m.exec(workspace)?.[1]

  // Then it denies electron-winstaller alone, and the shell's own test fails should an upgrade bring another
  assert.equal(policy, '  electron-winstaller: false\n')
  assert.ok(written.includes('scripts/electron.test.ts'))
})

test('the shell packages with electron-builder 26, pinned, and its scripts package the app and measure its start', () => {
  // Given the shell's package.json and the pack's ranges
  const pkg = JSON.parse(packageJson('shop'))

  // When electron-builder's pin and the packaging scripts are read
  const pin = pkg.devDependencies['electron-builder']

  // Then it is a 26 release, checked against the range, and the scripts run the packaging and the measurement
  assert.match(pin, /^26\.\d+\.\d+$/)
  assert.equal(pack.versions['electron-builder'], '^26')
  assert.equal(pkg.scripts.package, 'node scripts/package.ts')
  assert.equal(pkg.scripts.startup, 'node scripts/startup.ts')
})

test('the CI job caches the Electron and electron-builder downloads packaging needs, keyed on the root\'s lockfile', () => {
  // Given the shell in desktop/, and at the project's top

  // When its CI steps are worked out for each
  const [nested, top] = ['desktop', ''].map((root) => pack.ci(root, () => null, { gradleRetries: GRADLE_RETRIES }).find(({ uses }) => uses === 'actions/cache'))

  // Then each caches both downloads, keyed on its own lockfile
  assert.equal(nested.with.path, '~/.cache/electron\n~/.cache/electron-builder')
  assert.equal(nested.with.key, "electron-${{ runner.os }}-${{ hashFiles('desktop/pnpm-lock.yaml') }}")
  assert.equal(top.with.key, "electron-${{ runner.os }}-${{ hashFiles('pnpm-lock.yaml') }}")
})

test('the CI job and the release leave the retries out when an older core hands no step', () => {
  // Given a core from before the step, which calls the pack with the root and its reader alone

  // When the CI job's and the release's steps are read
  const [ci, release] = [pack.ci('desktop', () => null), pack.release('desktop', () => null).steps]

  // Then each goes from setup-gradle straight to its next step, with no empty step between
  assert.deepEqual(ci.slice(0, 2).map(({ uses }) => uses), ['gradle/actions/setup-gradle', 'actions/cache'])
  assert.deepEqual(release.slice(1), [{ run: ['pnpm', 'package'] }])
})

test('the shell releases its AppImage and deb, packaged on Ubuntu 24.04 with no cache, its version read from package.json', () => {
  // Given the shell in desktop/, and a package.json at version 1.2.3
  const release = pack.release('desktop', () => null, { gradleRetries: GRADLE_RETRIES })
  const dir = tempDir('desktop-version-')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '1.2.3', type: 'module' }))

  // When the release's version command runs in it
  const [command, ...args] = release.version
  const printed = spawnSync(command, args, { cwd: dir, encoding: 'utf8' }).stdout.trim()

  // Then it prints 1.2.3, Gradle reads no cache and waits out a rate limit, pnpm package builds the installers, and both are the artifacts
  assert.equal(printed, '1.2.3')
  assert.equal(release.runsOn, 'ubuntu-24.04')
  assert.deepEqual(release.steps, [{ uses: 'gradle/actions/setup-gradle', with: { 'cache-disabled': true } }, GRADLE_RETRIES, { run: ['pnpm', 'package'] }])
  assert.deepEqual(release.artifacts, ['dist/*.AppImage', 'dist/*.deb'])
})

test('the CI job builds the installers from the app the e2e tests drove, then smokes them, before keeping a failed run\'s report', () => {
  // Given the shell in desktop/

  // When its steps after the check are worked out
  const after = pack.ciAfter('desktop', () => null)

  // Then the installers are built from the packed app, smoked, and the report is kept on failure
  assert.deepEqual(after.slice(0, 2), [{ run: ['pnpm', 'package', '--prepackaged'] }, { run: ['pnpm', 'smoke'] }])
  assert.equal(after.at(-1).uses, 'actions/upload-artifact')
})

test('the shell\'s package.json carries what a deb needs: a description, and an author with an email and a homepage', () => {
  // Given an author as git names one, and none

  // When the package.json is written with each
  const [named, unnamed] = [{ name: 'Ada', email: 'ada@example.com' }, {}].map((author) => JSON.parse(packageJson('shop', author)))

  // Then each has a description, an author with an email, the given one or a placeholder saying to set it, and a homepage, and smoke is a script
  assert.equal(named.description, 'shop, a desktop app')
  assert.deepEqual(named.author, { name: 'Ada', email: 'ada@example.com' })
  assert.deepEqual(unnamed.author, { name: 'shop', email: 'set-your-email@example.com' })
  assert.match(named.homepage, /^https:\/\//)
  assert.equal(named.scripts.smoke, 'node scripts/smoke.ts')
})

/** The scaffold's own files setup's desktop checks read, as the wizard writes them for port 47123. */
const SHELL = {
  'desktop/package.json': '{}',
  'desktop/electron.vite.config.ts': '',
  'desktop/src/main/port.ts': portModule(47123),
  'desktop/src/main/security.ts': readFileSync(new URL('./create/src/main/security.ts', import.meta.url), 'utf8'),
  'desktop/src/main/index.ts': readFileSync(new URL('./create/src/main/index.ts', import.meta.url), 'utf8'),
  'desktop/scripts/launch.ts': readFileSync(new URL('./create/scripts/launch.ts', import.meta.url), 'utf8'),
  'frontend/package.json': JSON.stringify({ dependencies: { 'get-nonce': '1.0.1', react: '^19.0.0' } }),
  'frontend/vite.config.ts': 'export default defineConfig({\n  server: { proxy: { "/api/": "http://127.0.0.1:47123" } },\n})\n',
  'frontend/src/main.tsx': 'import { applyStyleNonce } from "./style-nonce.ts"\nimport App from "./App.tsx"\n\napplyStyleNonce()\n\ncreateRoot(document.getElementById("root")!).render(<App />)\n',
  'backend/build.gradle.kts': 'plugins {\n    id("org.springframework.boot") version "4.0.0"\n}\n',
  'backend/src/main/resources/application.properties': 'spring.application.name=shop\nserver.address=127.0.0.1\nserver.port=47123\nmanagement.endpoints.web.base-path=/api/actuator\n',
}

/** The files setup's desktop checks speak of. */
const CHECKED = /^(?:desktop\/|frontend\/vite\.config\.ts$|frontend\/src\/main\.tsx$|backend\/src\/main\/resources\/application\.properties$)/

/** The desktop steps by hand setup's plan names for a desktop app of [files], each "path: todo", and whether check fails on each. */
function desktopDrift(files) {
  const repo = tempDir('desktop-drift-')
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true })
    writeFileSync(join(repo, path), content)
  }
  const setup = (...args) => spawnSync('node', [join(import.meta.dirname, '..', 'core', 'scripts', 'setup.mjs'), ...args], { cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: pathWith(['kotlin-lsp', 'typescript-language-server', 'mise']) } })
  const planned = setup('plan', '--json')
  assert.equal(planned.status, 0, planned.stderr)
  const hand = JSON.parse(planned.stdout).hand.filter(({ path }) => CHECKED.test(path)).map(({ path, todo }) => `${path}: ${todo}`)
  const checked = setup('check').stdout.split('\n')
  return { hand, checked, reported: hand.every((step) => checked.includes(`- ${step}`)) }
}

/** What setup plans for the lint presets of a desktop app of [files]: the copies it writes, by path, and its steps by hand on the presets, their configs and the Prettier ignores. */
function presetPlan(files) {
  const repo = tempDir('desktop-presets-')
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true })
    writeFileSync(join(repo, path), content)
  }
  const planned = spawnSync('node', [join(import.meta.dirname, '..', 'core', 'scripts', 'setup.mjs'), 'plan', '--json'], { cwd: repo, encoding: 'utf8' })
  assert.equal(planned.status, 0, planned.stderr)
  const { hand, changes: writes } = JSON.parse(planned.stdout)
  const isPreset = (path) => /^(?:desktop|frontend)\/eslint\/(?:shell|desktop)-rules\.mjs$/.test(path)
  return {
    copies: Object.fromEntries(writes.filter(({ path }) => isPreset(path)).map(({ path, after }) => [path, after])),
    hand: hand.filter(({ path, todo }) => isPreset(path) || (/^(?:desktop|frontend)\/(?:eslint\.config\.js|\.prettierignore)$/.test(path) && /(?:shell|desktop)-rules/.test(todo))),
  }
}

/** The installed desktop pack's create/ folder, which setup's step names by its absolute path. */
const CREATE = fileURLToPath(new URL('./create/', import.meta.url))

const LAUNCH_TODO =
  "add the launch contract the desktop verify engine starts the app through (skrymer-ai ADR 0041): run as `node scripts/launch.ts [--packaged]`, it prints as JSON the commands that build the app, and the executable, arguments and environment Playwright's Electron launch takes, and the URLs of the main and failure windows. " +
  `From the folder this step's path starts at, the one holding the shell's package.json, copy the installed desktop pack's starter in: \`cp '${CREATE}scripts/launch.ts' 'scripts/launch.ts'\`. ` +
  'It imports SHUTDOWN_GRACE_MS from src/main/backend.ts; appUnderTest, buildFor and packageName from scripts/packaged.ts; and sandboxArgs, thisMachine and Machine from scripts/sandbox.ts; and builds the app through scripts/build-all.ts and scripts/package.ts.'

/** The shell files launch.ts imports or runs, and those they import in turn, as the wizard writes them. */
const LAUNCHED = Object.fromEntries(['src/main/backend.ts', 'scripts/packaged.ts', 'scripts/sandbox.ts', 'scripts/build-all.ts', 'scripts/package.ts', 'scripts/installers.ts', 'scripts/run.ts', 'src/main/token.ts'].map((path) => [`desktop/${path}`, readFileSync(join(CREATE, path), 'utf8')]))

test('a shell without the launch contract is a step by hand naming the exact copy and what it imports, and check reports it', () => {
  // Given a desktop app whose shell has no scripts/launch.ts but every file and export the starter imports
  const { 'desktop/scripts/launch.ts': _, ...files } = { ...SHELL, ...LAUNCHED }

  // When setup plans and checks it
  const { hand, reported } = desktopDrift(files)

  // Then the step gives the copy from the installed pack and the exports it imports, says the shell has each, and check reports it
  assert.deepEqual(hand, [`desktop/scripts/launch.ts: ${LAUNCH_TODO} This shell has each, so the copy fits as it is.`])
  assert.ok(reported)
})

test('the launch contract step names each file and export the shell lacks for the copy to run', () => {
  // Given a shell without scripts/launch.ts, scripts/sandbox.ts or the scripts/run.ts its build reaches, whose backend.ts lacks the grace it imports
  const { 'desktop/scripts/launch.ts': _, 'desktop/scripts/sandbox.ts': __, 'desktop/scripts/run.ts': ___, ...files } = { ...SHELL, ...LAUNCHED, 'desktop/src/main/backend.ts': 'export const spawnBackend = () => {}\n' }

  // When setup plans it
  const { hand } = desktopDrift(files)

  // Then the step says what the shell lacks, and where the pack's own copy of each is
  assert.deepEqual(hand, [
    `desktop/scripts/launch.ts: ${LAUNCH_TODO} This shell lacks SHUTDOWN_GRACE_MS in src/main/backend.ts, scripts/sandbox.ts and scripts/run.ts: take each from the pack's starter under ${CREATE}, or point the copy at the shell's own.`,
  ])
})

test('the launch contract step follows the shell\'s own imports for the files it keeps, and the starter\'s only for those it takes', () => {
  // Given a shell without scripts/launch.ts whose own backend.ts needs no token module, and whose own packaged.ts imports a module it lacks
  const { 'desktop/scripts/launch.ts': _, 'desktop/src/main/token.ts': __, ...files } = {
    ...SHELL,
    ...LAUNCHED,
    'desktop/src/main/backend.ts': 'export const SHUTDOWN_GRACE_MS = 5000\n',
    'desktop/scripts/packaged.ts': `import { appDir } from "./paths.ts"\n${LAUNCHED['desktop/scripts/packaged.ts']}`,
  }

  // When setup plans it
  const { hand } = desktopDrift(files)

  // Then only the module the shell's own file imports is missing, never the starter's token module the shell's backend doesn't use
  assert.deepEqual(hand, [
    `desktop/scripts/launch.ts: ${LAUNCH_TODO} This shell lacks scripts/paths.ts: take each from the pack's starter under ${CREATE}, or point the copy at the shell's own.`,
  ])
})

test('a web-e2e verify block on a desktop app does nothing beside the desktop one, and check reports it', () => {
  // Given a desktop app whose project config gives its SPA's web-e2e stack a verify block of its own
  const config = "export default { stacks: { desktop: { roots: ['desktop'] }, react: { roots: ['frontend'] }, 'web-e2e': { roots: ['frontend'], verify: { targets: { desktop: [1440, 900] } } } } }\n"
  const files = { ...SHELL, 'frontend/playwright.config.ts': 'export default {}\n', '.claude/skrymer-ai.config.mjs': config }

  // When setup checks it
  const { checked } = desktopDrift(files)

  // Then check names the block as superseded by the desktop walk, to remove
  assert.ok(
    checked.includes("- .claude/skrymer-ai.config.mjs: stacks.web-e2e.verify does nothing: the desktop stack's verify supersedes the web-e2e walk of frontend (skrymer-ai ADR 0041). Remove the block; the web-e2e stack keeps its Playwright check."),
    checked.join('\n')
  )
})

test('a desktop app as the wizard writes it has no desktop drift', () => {
  // Given the shell, the SPA and the backend agreeing on port 47123, hardened and on the loopback address

  // When setup plans it
  const { hand } = desktopDrift(SHELL)

  // Then it names no desktop step by hand
  assert.deepEqual(hand, [])
})

test('a port the SPA\'s proxy or the backend disagrees on with the shell is a step by hand, and check reports it', () => {
  // Given the SPA proxying to 47124 and the backend on 47125, while the shell says 47123
  const files = {
    ...SHELL,
    'frontend/vite.config.ts': SHELL['frontend/vite.config.ts'].replace('47123', '47124'),
    'backend/src/main/resources/application.properties': SHELL['backend/src/main/resources/application.properties'].replace('server.port=47123', 'server.port=47125'),
  }

  // When setup plans and checks it
  const { hand, reported } = desktopDrift(files)

  // Then each disagreement is named on its file, with the shell's port to set, and check reports both
  assert.deepEqual(hand, [
    "frontend/vite.config.ts: proxies /api to port 47124, but the shell runs the backend on 47123 (desktop/src/main/port.ts): set the proxy's target to http://127.0.0.1:47123. A port changes in all three places at once.",
    'backend/src/main/resources/application.properties: sets server.port=47125, but the shell runs the backend on 47123 (desktop/src/main/port.ts): set server.port=47123. A port changes in all three places at once.',
  ])
  assert.ok(reported)
})

test('a backend no longer bound to the loopback address, or with its actuator moved off /api, is a step by hand', () => {
  // Given a backend that dropped server.address, its actuator's base path and its port
  const files = { ...SHELL, 'backend/src/main/resources/application.properties': 'spring.application.name=shop\n' }

  // When setup plans it
  const { hand, reported } = desktopDrift(files)

  // Then each missing setting is named, saying why the shell needs it
  assert.deepEqual(hand, [
    'backend/src/main/resources/application.properties: sets no server.port, but the shell runs the backend on 47123 (desktop/src/main/port.ts): set server.port=47123. A port changes in all three places at once.',
    'backend/src/main/resources/application.properties: add server.address=127.0.0.1: a desktop app\'s backend listens on the loopback address only, so nothing else on the network reaches its API.',
    'backend/src/main/resources/application.properties: add management.endpoints.web.base-path=/api/actuator: the shell waits on health at /api/actuator/health, so without it the app never leaves its splash.',
  ])
  assert.ok(reported)
})

test('the backend\'s settings written in Spring\'s other forms, or as a placeholder defaulting to them, are not drift', () => {
  // Given application.properties with spaces or a colon around the separator, a comment line, and the port as ${PORT:47123}
  const forms = [
    'server.address = 127.0.0.1\nserver.port = 47123\nmanagement.endpoints.web.base-path = /api/actuator\n',
    '# the shell owns these\nserver.address: 127.0.0.1\nserver.port:47123\n  ! moved under /api\nmanagement.endpoints.web.base-path /api/actuator\n',
    'server.address=127.0.0.1\nserver.port=${PORT:47123}\nmanagement.endpoints.web.base-path=/api/actuator\n',
  ]

  // When setup plans each
  const hands = forms.map((properties) => desktopDrift({ ...SHELL, 'backend/src/main/resources/application.properties': properties }).hand)

  // Then none names a desktop step by hand
  assert.deepEqual(hands, [[], [], []])
})

test('a port Spring would not read as the shell\'s, in any form, is a step by hand naming what it reads', () => {
  // Given the port spaced but different, a placeholder defaulting elsewhere, one with no default, and one with text after it, which Spring keeps as part of the value
  const forms = ['server.port = 47125', 'server.port=${PORT:47125}', 'server.port=${PORT}', 'server.port=47123 # the shell\'s port']

  // When setup plans each
  const hands = forms.map((port) => desktopDrift({ ...SHELL, 'backend/src/main/resources/application.properties': SHELL['backend/src/main/resources/application.properties'].replace('server.port=47123', port) }).hand)

  // Then each names what the backend reads, with the shell's port to set
  const step = (reads) => [`backend/src/main/resources/application.properties: sets server.port=${reads}, but the shell runs the backend on 47123 (desktop/src/main/port.ts): set server.port=47123. A port changes in all three places at once.`]
  assert.deepEqual(hands, [step('47125'), step('${PORT:47125}'), step('${PORT}'), step("47123 # the shell's port")])
})

test('a window\'s hardening weakened, or the CSP letting the renderer call elsewhere, is a step by hand', () => {
  // Given the hardening flags turned off in security.ts, a CSP connecting anywhere, and Node integration turned on in index.ts
  const files = {
    ...SHELL,
    'desktop/src/main/security.ts': SHELL['desktop/src/main/security.ts'].replace('sandbox: true', 'sandbox: false').replace('webSecurity: true', 'webSecurity: false').replace(/connect-src 'self';( img-src 'self' data:; object-src)/, "connect-src *;$1"),
    'desktop/src/main/index.ts': SHELL['desktop/src/main/index.ts'].replace('webPreferences: webPreferences({', 'webPreferences: { nodeIntegration: true, ...webPreferences({'),
  }

  // When setup plans it
  const { hand, reported } = desktopDrift(files)

  // Then each file is named once, saying what it lacks and what it weakens, with the checklist to follow
  assert.deepEqual(hand, [
    "desktop/src/main/security.ts: weakens the windows' hardening: it lacks sandbox: true, webSecurity: true and connect-src 'self' in the CSP, and sets sandbox: false and webSecurity: false. Restore it: the renderer reaches Electron only through the preload, and the backend only through /api (https://www.electronjs.org/docs/latest/tutorial/security).",
    "desktop/src/main/index.ts: weakens the windows' hardening: it sets nodeIntegration: true. Restore it: the renderer reaches Electron only through the preload, and the backend only through /api (https://www.electronjs.org/docs/latest/tutorial/security).",
  ])
  assert.ok(reported)
})

test('an unsafe source anywhere in the main process but dev\'s policy is a step by hand naming the fix, and dev\'s inline allowances are not', () => {
  // Given 'unsafe-inline' in the built app's script sources and 'unsafe-eval' in its page's style sources, and 'unsafe-inline' added to the page's policy where index.ts serves it, dev's policy as scaffolded
  const files = {
    ...SHELL,
    'desktop/src/main/security.ts': SHELL['desktop/src/main/security.ts']
      .replace("connect-src 'self'; img-src", "connect-src 'self'; script-src 'self' 'unsafe-inline'; img-src")
      .replace("style-src 'self' 'nonce-${nonce}'", "style-src 'self' 'unsafe-eval' 'nonce-${nonce}'"),
    'desktop/src/main/index.ts': SHELL['desktop/src/main/index.ts'].replace('spaCsp(nonce),', 'spaCsp(nonce) + " \'unsafe-inline\'",'),
  }

  // When setup plans it, and the shell as scaffolded
  const [weakened, scaffolded] = [desktopDrift(files), desktopDrift(SHELL)]

  // Then each file is named for its unsafe sources, with the fix at the source, and the scaffolded shell, dev's 'unsafe-inline' and all, for none
  const step = (path, sources) => `desktop/src/main/${path}: allows ${sources} outside dev's policy, which lets any injected style or script through the built app's Content Security Policy. Remove it: a style the policy blocks is fixed at its source, a library's taking the page's nonce from get-nonce and the app's own going through the style prop (skrymer-ai ADR 0053).`
  assert.deepEqual(weakened.hand, [step('security.ts', "'unsafe-inline' and 'unsafe-eval'"), step('index.ts', "'unsafe-inline'")])
  assert.ok(weakened.reported)
  assert.deepEqual(scaffolded.hand, [])
})

test('a frontend that never hands the page\'s style nonce to get-nonce, or lacks get-nonce, is a step by hand naming the fix', () => {
  // Given main.tsx rendering without applying the nonce, one whose call is only commented out, and one applying it with get-nonce missing from package.json
  const main = 'import App from "./App.tsx"\n\ncreateRoot(document.getElementById("root")!).render(<App />)\n'
  const cases = [
    { 'frontend/src/main.tsx': main },
    { 'frontend/src/main.tsx': `// TODO applyStyleNonce()\n/* setNonce(x) */\n${main}` },
    { 'frontend/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }) },
  ]

  // When setup plans each
  const drifts = cases.map((files) => desktopDrift({ ...SHELL, ...files }))

  // Then main.tsx is named each time, with what breaks and how to apply the nonce, and the last says get-nonce is missing
  for (const { hand, reported } of drifts) {
    assert.equal(hand.length, 1)
    assert.match(hand[0], /^frontend\/src\/main\.tsx: never hands the page's style nonce to get-nonce/)
    assert.match(hand[0], new RegExp(`pnpm add --save-exact ${GET_NONCE.replaceAll('.', '\\.')}`))
    assert.match(hand[0], /applyStyleNonce\(\) before createRoot/)
    assert.match(hand[0], /ADR 0053/)
    assert.ok(reported)
  }
  assert.match(drifts[2].hand[0], /: the frontend lacks get-nonce in its dependencies,/)
  assert.doesNotMatch(drifts[0].hand[0], /lacks get-nonce/)
})

test('a desktop app\'s frontend is built to hand the page\'s style nonce to get-nonce, at the react pack\'s pin', () => {
  // Given the desktop stack's use of the react pack
  const react = pack.create.uses.find(({ pack: name }) => name === 'react')

  // When the answers it builds the frontend with are worked out
  const answers = react.with({ port: '47123' })

  // Then they ask for the style nonce, and the step by hand names the get-nonce the react pack installs
  assert.equal(answers.styleNonce, true)
  assert.equal(GET_NONCE, `get-nonce@${reactPack.create.pins.npm['get-nonce']}`)
})

test('the wizard spreads the SPA preset last in the frontend\'s ESLint config, once, and keeps its copy out of Prettier', () => {
  // Given the ESLint config the react pack leaves in the frontend, and the plan's steps for it
  const steps = planned(desktop()).filter(({ root }) => root === 'frontend')
  const config = 'import js from "@eslint/js"\nimport {\n  defineConfig,\n} from "eslint/config"\n\nexport default defineConfig([\n  { files: ["**/*.ts"] },\n])\n'

  // When the preset is wired in, twice
  const wired = withSpaRules(config)

  // Then it is imported after the other imports and spread last, once, its copy ignored, and both are steps of the plan
  assert.equal(wired, config.replace('"eslint/config"\n', '"eslint/config"\nimport { spaRules } from "./eslint/desktop-rules.mjs"\n').replace('},\n])', '},\n  ...spaRules(),\n])'))
  assert.equal(withSpaRules(wired), wired)
  assert.equal(withSpaRulesFormatIgnored(withSpaRulesFormatIgnored('dist\n')), 'dist\neslint/desktop-rules.mjs\n')
  for (const change of [withSpaRules, withSpaRulesFormatIgnored]) assert.ok(steps.some((step) => step.change === change))
  // And a config it can't place the spread in is refused, naming the edit
  assert.throws(() => withSpaRules('module.exports = []\n'), /spaRules/)
})

test('the react pack still names Stryker’s copies to ignore in a SPA whose ESLint config takes the shell’s preset', () => {
  // Given a SPA linting its whole root, with the shell's lint preset wired in and no ignore of Stryker's temp dir
  const files = {
    'package.json': JSON.stringify({ scripts: { lint: 'eslint .' } }),
    'stryker.config.json': '{ "testRunner": "vitest" }',
    'eslint.config.js': withSpaRules('import { defineConfig, globalIgnores } from "eslint/config"\nexport default defineConfig([\n  globalIgnores(["dist"]),\n  {\n    files: ["src/**"],\n  },\n])\n'),
  }

  // When the react pack reads the root's steps
  const steps = reactPack.hand({ read: (path) => files[path] ?? null, files: Object.keys(files), check: [], mutation: reactPack.mutation })

  // Then it names the ignore, as it does without that preset
  assert.ok(steps.some(({ path, todo }) => path === 'eslint.config.js' && todo.includes("add '.stryker-tmp' to its globalIgnores")), JSON.stringify(steps))
})

test('setup copies both lint presets into a desktop app that lints, and asks for the edits that spread them', () => {
  // Given the app wired as the wizard wires it, one spreading neither on Prettier, one importing the shell's from elsewhere, and one without ESLint
  const starterConfig = readFileSync(join(CREATE, 'eslint.config.js'), 'utf8')
  const spaConfig = 'export default defineConfig([\n  { files: ["**/*.ts"] },\n])\n'
  const wired = { ...SHELL, 'desktop/eslint.config.js': starterConfig, 'frontend/eslint.config.js': withSpaRules(spaConfig) }
  const bare = {
    ...wired,
    'desktop/package.json': '{ "devDependencies": { "prettier": "3.10.2" } }',
    'desktop/eslint.config.js': 'export default [] // ...shellRules()\n',
    'frontend/eslint.config.js': spaConfig,
  }
  const elsewhere = { ...wired, 'desktop/eslint.config.js': starterConfig.replace('./eslint/shell-rules.mjs', './lint/mine.mjs') }

  // When setup plans each
  const [asWizard, unwired, moved, without] = [wired, bare, elsewhere, SHELL].map(presetPlan)

  // Then a linting app gets both copies as the pack ships them, and one without ESLint gets none
  const shipped = Object.fromEntries(PRESETS.map(({ dir, path, from }) => [join('desktop', dir, path), readFileSync(join(import.meta.dirname, from), 'utf8')]))
  for (const { copies } of [asWizard, unwired, moved]) assert.deepEqual(copies, shipped)
  assert.deepEqual([without.copies, without.hand], [{}, []])
  // And only what each lacks is asked for: the spreads and the Prettier ignore, or the import from the copy
  assert.deepEqual(asWizard.hand, [])
  assert.deepEqual(unwired.hand.map(({ path }) => path).sort(), ['desktop/.prettierignore', 'desktop/eslint.config.js', 'frontend/eslint.config.js'])
  assert.match(unwired.hand.find(({ path }) => path === 'frontend/eslint.config.js').todo, /import \{ spaRules \} from "\.\/eslint\/desktop-rules\.mjs"/)
  assert.deepEqual(moved.hand.map(({ path }) => path), ['desktop/eslint.config.js'])
  assert.match(moved.hand[0].todo, /another file/)
})

test('a preset wired between globs, or ignored through a glob above it, is no step by hand', () => {
  // Given a shell in apps/shell spreading its preset between two file globs, its copy ignored by a pattern in apps/
  const files = {
    'package.json': '{ "devDependencies": { "prettier": "3.10.2" } }',
    'apps/.prettierignore': '# kept as setup writes them\nshell/eslint/*.mjs\n',
    'apps/shell/eslint.config.js': 'import { shellRules } from "./eslint/shell-rules.mjs"\nexport default [{ files: ["**/*.{ts,js}"] }, ...shellRules(), { files: ["scripts/**/*.ts"], rules: {} }]\n',
  }
  const read = (path) => files[posix.join('apps/shell', path)] ?? null

  // When its steps on the presets are read, and again once nothing ignores the copy
  const stepsOf = () => pack.hand({ read, root: 'apps/shell', reformats: reformatsIn(read, 'apps/shell') }).filter(({ todo }) => todo.includes('shell-rules'))
  const wired = stepsOf()
  delete files['apps/.prettierignore']

  // Then there is none, until the copy is Prettier's to rewrite
  assert.deepEqual(wired, [])
  assert.deepEqual(stepsOf().map(({ path }) => path), ['.prettierignore'])
})

test('a shell at the top of its repository gets its own preset, and nothing is written outside the project', () => {
  // Given a shell at a repository's top, beside an unrelated frontend folder that lints
  const top = tempDir('desktop-top-')
  const files = { 'app/package.json': '{}', 'app/electron.vite.config.ts': '', 'app/eslint.config.js': 'export default []\n', 'frontend/eslint.config.js': 'export default []\n' }
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(top, path)), { recursive: true })
    writeFileSync(join(top, path), content)
  }

  // When setup plans it
  const planned = spawnSync('node', [join(import.meta.dirname, '..', 'core', 'scripts', 'setup.mjs'), 'plan', '--json'], { cwd: join(top, 'app'), encoding: 'utf8' })
  const { changes, hand } = JSON.parse(planned.stdout)

  // Then the shell's preset is planned, and no change or preset step names the folder beside the project
  assert.ok(changes.some(({ path }) => path === 'eslint/shell-rules.mjs'))
  assert.deepEqual(changes.filter(({ path }) => path.startsWith('..')), [])
  assert.deepEqual(hand.filter(({ todo }) => todo.includes('desktop-rules')), [])
})

test('a preset copy left after its ESLint config went is named for deleting', () => {
  // Given a shell with the copy and no ESLint config
  const files = { ...SHELL, 'desktop/eslint/shell-rules.mjs': '// the preset\n' }

  // When setup plans it
  const { hand, copies } = presetPlan(files)

  // Then it is named by hand, and not written
  assert.deepEqual(copies, {})
  assert.match(hand.find(({ path }) => path === 'desktop/eslint/shell-rules.mjs').todo, /no flat ESLint config[^]*delete it/)
})

test('every starter file under create/ is written into the shell', () => {
  // Given the files under create/
  const root = join(import.meta.dirname, 'create')
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))

  // When the shell's steps are listed
  const written = pack.create.steps({ name: 'shop', port: '47123', mcp: 'yes', database: 'sqlite' }).filter(({ write }) => write).map(({ name }) => name)

  // Then each file has a step writing it, under its own name or, for a dotfile, the dotted one
  for (const file of files) assert.ok(written.includes(`Write ${file}`) || written.includes(`Write .${file}`), file)
})

test('the shell\'s homepage is the GitHub repository the wizard creates, under the login it already looked up, without asking gh again', () => {
  // Given gh standing in to leave a mark when called, and the login the wizard looked up
  const dir = tempDir('desktop-gh-')
  writeFileSync(join(dir, 'gh'), `#!/bin/sh\ntouch ${join(dir, 'called')}\necho octo\n`, { mode: 0o755 })
  const path = process.env.PATH
  process.env.PATH = `${dir}:${path}`

  // When the wizard plans a desktop app with a private repository, and one with none, and writes each package.json
  const homepage = (github) => {
    const write = plan(tempDir('desktop-home-'), desktop({ github }), installed, '', java25, { login: 'ada' }).find(({ name, root }) => name === 'Write package.json' && root === 'desktop')
    return JSON.parse(write.content()).homepage
  }
  let pages
  try {
    pages = [homepage('private'), homepage('no')]
  } finally {
    process.env.PATH = path
  }

  // Then the repository's homepage is under the login given, the local app's a placeholder, and gh was never run
  assert.deepEqual(pages, ['https://github.com/ada/shop', 'https://example.com/shop'])
  assert.equal(readdirSync(dir).includes('called'), false)
})

test('the shell\'s CI job has 45 minutes, as it packages the app, builds both installers and drives the e2e tests three times', () => {
  // Given the desktop pack, whose job took about 8 minutes on GitHub's runner

  // When its check job's minutes are read
  const minutes = pack.ciTimeoutMinutes

  // Then it has 45, five times what it took
  assert.equal(minutes, 45)
})

test('the desktop app\'s UI generates its API client from the OpenAPI document its backend writes, once the backend has written it', () => {
  // Given a desktop app
  const steps = planned(desktop())

  // When its UI's Hey API config and its settled steps are read
  const names = steps.map(({ name }) => name)
  const config = steps.find(({ name }) => name === 'frontend: Write openapi-ts.config.ts')

  // Then the config reads the document beside the UI's folder, and the backend writes it before the UI generates from it
  assert.equal(BACKEND_DOCUMENT, `../backend/${OPENAPI_DOCUMENT}`)
  assert.match(config.content(), /input: "\.\.\/backend\/openapi\.json"/)
  assert.ok(names.indexOf('backend: Write the OpenAPI document the controllers describe') < names.indexOf('frontend: Generate the API client from the OpenAPI document'), names.join('\n'))
  assert.ok(names.indexOf('frontend: Generate the API client from the OpenAPI document') < names.indexOf('Stage the project'), names.join('\n'))
})

test('the walk drives the window at the size the starter opens it at, which its minimum width allows', () => {
  // Given the starter's opening size and minimum width
  const windows = readFileSync(new URL('./create/src/main/windows.ts', import.meta.url), 'utf8')
  const [, width, height] = windows.match(/OPENING_SIZE = \{ width: (\d+), height: (\d+) \}/).map(Number)
  const minimum = Number(windows.match(/MIN_WIDTH = (\d+)/)[1])

  // When the pack's target is read
  const { targets } = pack.verify

  // Then it is that size, no narrower than the window can be made
  assert.deepEqual(targets, { window: [width, height] })
  assert.ok(width >= minimum, `${width} is under the minimum, ${minimum}`)
})

test('the walk-through needs xvfb-run only on Linux with no display, and always a launch contract', () => {
  // Given the fragment's readiness checks
  const [xvfb, launch] = imported.ready

  // When xvfb-run's check is asked on a headless Linux box, a Linux desktop, a Wayland session and a Mac
  const applies = [
    xvfb.when({ platform: 'linux', env: {} }),
    xvfb.when({ platform: 'linux', env: { DISPLAY: ':0' } }),
    xvfb.when({ platform: 'linux', env: { WAYLAND_DISPLAY: 'wayland-0' } }),
    xvfb.when({ platform: 'darwin', env: {} }),
  ]

  // Then only the headless Linux box needs it, and the launch contract runs for verify everywhere
  assert.deepEqual(applies, [true, false, false, false])
  assert.deepEqual([xvfb.gate, launch.gate, launch.command, launch.args, launch.when], ['verify', 'verify', 'node', ['scripts/launch.ts'], undefined])
})

/** The files the desktop evals write by hand rather than as the wizard does: a trimmed package.json, and READMEs with the eval's own wording. */
const HAND_WRITTEN = ['desktop/package.json', 'desktop/README.md']

/** The evals whose scaffolds are a few stand-in files of their own, for the verify engine, the sign-off's preflight or a choice of test runs, and no copy of the app the wizard writes. */
const STAND_INS = ['desktop-dev-leaves-the-installers-tests-to-ci', 'feature-sign-off-stops-without-xvfb', 'verify-explore-kills-the-backend', 'verify-explore-renders-the-tester-brief', 'verify-holds-an-import-in-the-app', 'verify-records-every-ac-in-the-app', 'verify-seeds-the-other-rows-in-one-eval']

/** The answers every desktop eval's app is written for, beside its MCP and database: its backend's package, com.initech.desk, follows from them. */
const EVAL_APP = { name: 'desk', group: 'com.initech' }

/** The folder the evals' backend code sits in, under src/main/kotlin or src/test/kotlin: the package the wizard derives from EVAL_APP. */
const EVAL_PACKAGE_DIR = `${EVAL_APP.group}.${EVAL_APP.name}`.replaceAll('.', '/')

/** The roots the evals copy from the wizard's plan: the shell, and the backend the kotlin-spring pack writes. */
const COPIED_ROOTS = ['desktop', 'backend']

/**
 * The files Spring Initializr writes that the plan edits, as it writes them for the app [name]: its
 * properties naming the app, as start.spring.io's properties format does. The plan's edits replay on
 * them, so the copies are compared whole. Its build has no such fixed form, so it is not compared.
 */
const INITIALIZR = { 'backend/src/main/resources/application.properties': (name) => `spring.application.name=${name}\n` }

/** The wizard's plans by their answers, each made once. */
const plansMade = new Map()

/**
 * The app the wizard writes for each MCP and database answer, the app [name] in [group] on [port], its dev server on [devPort]:
 * `files`, every file its plan writes under the copied roots, by its path from the project's root,
 * as the plan's later steps leave it, parts applied, Initializr's properties among them; and
 * `scaffolded`, the other files it only edits, which a scaffolder it runs writes first (Initializr's
 * build), so no plan holds them.
 */
function wizardPlans({ name, group, port, devPort = '24321' }) {
  const key = JSON.stringify({ name, group, port, devPort })
  if (!plansMade.has(key)) {
    plansMade.set(key, ['yes', 'no'].flatMap((mcp) => ['sqlite', 'embedded-postgres'].map((database) => {
      const files = new Map(Object.entries(INITIALIZR).map(([file, written]) => [file, written(name)]))
      const scaffolded = new Set()
      for (const { root, write, edit, content, change } of planned(desktop({ name, group, port, devPort, mcp, database }))) {
        if (!COPIED_ROOTS.includes(root)) continue
        if (write) files.set(`${root}/${write}`, content())
        else if (edit && files.has(`${root}/${edit}`)) files.set(`${root}/${edit}`, change(files.get(`${root}/${edit}`)))
        else if (edit) scaffolded.add(`${root}/${edit}`)
      }
      return { answers: `MCP ${mcp} on ${database}`, files, scaffolded }
    })))
  }
  return plansMade.get(key)
}

/**
 * The version of the versioned Flyway migration at [file], as Flyway compares it: its parts split at
 * dots or underscores, leading and trailing zeros dropped, so V01 and V1.0 are V1
 * (https://documentation.red-gate.com/fd/migrations-271585107.html); undefined for any other file,
 * a repeatable migration (R__) included.
 */
function migrationVersion(file) {
  const version = /^backend\/src\/main\/resources\/db\/migration\/V(\d+(?:[._]\d+)*)__[^/]+\.sql$/.exec(file)?.[1]
  if (version === undefined) return undefined
  const parts = version.split(/[._]/).map(Number)
  while (parts.length > 1 && parts.at(-1) === 0) parts.pop()
  return parts.join('.')
}

/** Whether [file] is a repeatable Flyway migration, which has no version and runs whenever it changes. */
const repeatable = (file) => /^backend\/src\/main\/resources\/db\/migration\/R__[^/]+\.sql$/.test(file)

/** The feature package of the backend source at [file]: the first package under the app's, if it is a source there. */
const featureOf = (file) => new RegExp(`^backend/src/(?:main|test)/kotlin/${EVAL_PACKAGE_DIR}/([^/]+)/`).exec(file)?.[1]

/**
 * Whether [file], which no plan writes, is the eval's own work beside the app the wizard wrote,
 * whose feature packages and migration versions are [wizard]'s: a source in a feature package the
 * wizard writes nothing in, a migration at a version none of its migrations has, or a repeatable
 * migration. A file in a package of the wizard's, under another app's package, or anywhere else is
 * a copy that drifted, or one the wizard no longer writes.
 */
function ownWork(file, wizard) {
  const feature = featureOf(file)
  if (feature) return !wizard.features.has(feature)
  const version = migrationVersion(file)
  return (version !== undefined && !wizard.versions.has(version)) || repeatable(file)
}

/** The shell's hand-written package.json, whose productName must be the app's, as packageJson writes it. */
const PACKAGE_JSON = 'desktop/package.json'

/** The paths in the copied roots that [text] writes other than by a heredoc: a redirect or a tee into one. */
const writtenOtherwise = (text) =>
  [...text.matchAll(/^(?!cat\s+>).*?(?:>>?|\btee(?:\s+-a)?)\s*(["']?)((?:desktop|backend)\/[^\s"']+)\1/gm)].map(([, , file]) => file)

/**
 * Why the desktop eval scaffold [text] isn't a copy of the app the wizard writes for one of its
 * answers, every file of the shell and the backend, each heredoc closing on its own line; nothing
 * when it is. Beside the copies, its backend may hold the eval's own features and migrations, and
 * Initializr's build, which the plan edits from no fixed form; its hand-written package.json names
 * the app as the wizard does. A file written into the copied roots other than by a heredoc can't be
 * compared, so it is refused.
 */
function scaffoldDrift(text) {
  const openers = [...text.matchAll(/^cat\s+>\s*["']?(?:desktop|backend)\//gm)].length
  const copies = [...text.matchAll(/^cat\s+>\s*(["']?)((?:desktop|backend)\/[^\s"']+)\1\s*<<-?\s*(["']?)(\w+)\3[ \t]*\n([^]*?)^\4\n/gm)]
    .map(([, , file, , , body]) => ({ file, body }))
  const problems = copies.length === openers ? [] : [`${openers} heredocs open, but ${copies.length} close on a line of their own`]
  const outside = text.replace(/^cat\s+>[^\n]*<<-?\s*(["']?)(\w+)\1[ \t]*\n[^]*?^\2\n/gm, '')
  for (const file of writtenOtherwise(outside)) problems.push(`${file} is written other than by a heredoc, so no copy of it can be compared`)
  const plans = wizardPlans({ ...EVAL_APP, port: /BACKEND_PORT = (\d+)/.exec(text)?.[1] ?? '47321' })
  const wizards = new Set(plans.flatMap(({ files }) => [...files.keys()]))
  const wizard = {
    features: new Set([...wizards].map(featureOf).filter(Boolean)),
    versions: new Set([...wizards].map(migrationVersion).filter((version) => version !== undefined)),
  }
  const scaffolded = new Set(plans.flatMap(({ scaffolded }) => [...scaffolded]))
  const compared = copies.filter(({ file }) => wizards.has(file) && !HAND_WRITTEN.includes(file))
  for (const { file } of copies) if (!wizards.has(file) && !HAND_WRITTEN.includes(file) && !scaffolded.has(file) && !ownWork(file, wizard)) problems.push(`${file} is no file the wizard writes`)
  for (const { body } of copies.filter(({ file }) => file === PACKAGE_JSON)) {
    const name = /"productName":\s*"([^"]*)"/.exec(body)?.[1]
    if (name !== undefined && name !== EVAL_APP.name) problems.push(`${PACKAGE_JSON} names the app ${name}, but the wizard names it ${EVAL_APP.name}, whose package is ${EVAL_APP.group}.${EVAL_APP.name}`)
  }
  const [closest] = plans
    .map(({ answers, files }) => ({ answers, differ: compared.filter(({ file, body }) => !files.has(file) || files.get(file) !== body).map(({ file }) => file) }))
    .sort((a, b) => a.differ.length - b.differ.length)
  if (closest.differ.length > 0) problems.push(`no answers write every copy; the closest, ${closest.answers}, differs in ${closest.differ.join(', ')}`)
  return problems
}

test('the desktop evals embed the app the wizard writes word for word, for one of its answers', () => {
  // Given the desktop evals' scaffolds, each a copy of the app the wizard writes
  const evals = join(import.meta.dirname, 'evals')
  const named = readdirSync(evals).filter((name) => existsSync(join(evals, name, 'scaffold.sh')))
  const scaffolds = named
    .filter((name) => !STAND_INS.includes(name))
    .map((name) => ({ name, text: readFileSync(join(evals, name, 'scaffold.sh'), 'utf8') }))

  // When each is checked against the files the wizard writes for each answer
  const drift = scaffolds.map(({ name, text }) => ({ name, problems: scaffoldDrift(text) }))

  // Then every one is a copy of the app for one answer, there are enough to have checked something, and every stand-in named is still there
  assert.ok(scaffolds.length >= 10, `only ${scaffolds.length} scaffolds`)
  assert.deepEqual(drift.filter(({ problems }) => problems.length > 0), [])
  assert.deepEqual(STAND_INS.filter((name) => !named.includes(name)), [])
})

test('the eval copies\' check reads any quoting of a heredoc, counts one it can\'t close, and wants one answer for the whole scaffold', () => {
  // Given the wizard's files for SQLite and for PostgreSQL, and scaffolds made of them: heredocs quoted otherwise, one glued to its terminator, and one mixing the databases
  const plans = wizardPlans({ ...EVAL_APP, port: '47321' })
  const [sqlite, postgres] = ['MCP yes on sqlite', 'MCP yes on embedded-postgres'].map((answers) => {
    const { files } = plans.find((plan) => plan.answers === answers)
    return { get: (file) => files.get(`desktop/${file}`) }
  })
  const heredoc = (file, body, opener = `cat > desktop/${file} <<'SCAFFOLD_EOF'`) => `${opener}\n${body}SCAFFOLD_EOF\n`
  const token = sqlite.get('src/main/token.ts')
  const quoted = heredoc('src/main/token.ts', token, 'cat > "desktop/src/main/token.ts" << SCAFFOLD_EOF') + heredoc('src/main/sender.ts', sqlite.get('src/main/sender.ts'), 'cat >desktop/src/main/sender.ts <<"SCAFFOLD_EOF"')
  const quotedWrong = heredoc('src/main/token.ts', `${token}// edited\n`, 'cat > "desktop/src/main/token.ts" << SCAFFOLD_EOF')
  const glued = `cat > desktop/src/main/token.ts <<'SCAFFOLD_EOF'\n${token}// last line SCAFFOLD_EOF\n${heredoc('src/main/sender.ts', sqlite.get('src/main/sender.ts'))}`
  const mixed = heredoc('src/main/backend.ts', sqlite.get('src/main/backend.ts')) + heredoc('src/main/index.ts', postgres.get('src/main/index.ts'))
  const consistent = heredoc('src/main/backend.ts', postgres.get('src/main/backend.ts')) + heredoc('src/main/index.ts', postgres.get('src/main/index.ts'))

  // When each is checked
  const [quotedDrift, quotedWrongDrift, gluedDrift, mixedDrift, consistentDrift] = [quoted, quotedWrong, glued, mixed, consistent].map(scaffoldDrift)

  // Then the quoted copies are compared, and found right or wrong; the glued one is counted unclosed; the mix is refused, and one database throughout passes
  assert.deepEqual(quotedDrift, [])
  assert.match(quotedWrongDrift.join('\n'), /differs in desktop\/src\/main\/token\.ts/)
  assert.match(gluedDrift.join('\n'), /2 heredocs open, but 1 close/)
  assert.match(mixedDrift.join('\n'), /no answers write every copy/)
  assert.deepEqual(consistentDrift, [])
})

test('the eval copies\' check compares the backend\'s files as the plan leaves them, Initializr\'s properties included, and takes the eval\'s own features and migrations', () => {
  // Given the backend the wizard plans for the evals' app, MCP on SQLite, and scaffolds of it: one as the plan leaves it, its properties edited from Initializr's, beside the eval's own feature and migrations and Initializr's build; one with a file as first written, before a later step for MCP edits it, beside files MCP alone brings; one with files the wizard doesn't write in its folders, under another package or at its migration's version; one whose properties name another app
  const steps = planned(desktop({ ...EVAL_APP, port: '47321', mcp: 'yes', database: 'sqlite' })).filter(({ root }) => root === 'backend')
  const security = 'src/main/kotlin/com/initech/desk/localapi/LocalApiSecurity.kt'
  const firstWritten = steps.find(({ write }) => write === security).content()
  const edited = steps.filter(({ edit }) => edit === security).reduce((text, { change }) => change(text), firstWritten)
  const heredoc = (file, body) => `cat > backend/${file} <<'SCAFFOLD_EOF'\n${body}SCAFFOLD_EOF\n`
  const propertiesFile = 'src/main/resources/application.properties'
  const properties = (name) => heredoc(propertiesFile, steps.filter(({ edit }) => edit === propertiesFile).reduce((text, { change }) => change(text), `spring.application.name=${name}\n`))
  const own = heredoc('src/main/kotlin/com/initech/desk/orders/api/OrderController.kt', 'package com.initech.desk.orders.api\n') + heredoc('src/main/resources/db/migration/V2__orders.sql', 'create table orders (id integer);\n') + heredoc('src/main/resources/db/migration/V2_1__order_lines.sql', 'create table lines (id integer);\n') + heredoc('src/main/resources/db/migration/R__order_totals.sql', 'create view totals as select 1;\n') + heredoc('build.gradle.kts', 'plugins {}\n')
  const asPlanned = heredoc(security, edited) + own + properties('desk')
  const mcpOnly = ['src/main/kotlin/com/initech/desk/greeting/api/GreetingTools.kt', 'src/main/kotlin/com/initech/desk/localapi/McpTransport.kt'].map((file) => heredoc(file, steps.find(({ write }) => write === file).content())).join('')
  const beforeTheEdit = heredoc(security, firstWritten) + mcpOnly + properties('desk')
  const strays = heredoc('src/main/kotlin/com/initech/desk/localapi/Stale.kt', 'package com.initech.desk.localapi\n') + heredoc('src/main/kotlin/com/initech/localapi/Caller.kt', 'package com.initech.localapi\n') + heredoc('src/main/resources/db/migration/V1__stale.sql', 'select 1;\n') + heredoc('src/main/resources/db/migration/V01__padded.sql', 'select 1;\n') + heredoc('src/main/resources/db/migration/V1.0__dotted.sql', 'select 1;\n')
  const otherName = heredoc(security, edited) + properties('initech')

  // When each is checked
  const [asPlannedDrift, beforeTheEditDrift, straysDrift, otherNameDrift] = [asPlanned, beforeTheEdit, strays, otherName].map(scaffoldDrift)

  // Then the copy as the plan leaves it passes with the eval's own files, a Flyway version of its own and a repeatable migration among them, and Initializr's build; the file as first written differs; each stray is no file the wizard writes, a version Flyway reads as the wizard's V1 included; and properties naming another app differ
  assert.deepEqual(asPlannedDrift, [])
  assert.match(beforeTheEditDrift.join('\n'), new RegExp(`differs in backend/${security}`))
  for (const stray of ['localapi/Stale.kt', 'com/initech/localapi/Caller.kt', 'V1__stale.sql', 'V01__padded.sql', 'V1.0__dotted.sql']) assert.match(straysDrift.join('\n'), new RegExp(`${stray} is no file the wizard writes`), stray)
  assert.match(otherNameDrift.join('\n'), new RegExp(`differs in backend/${propertiesFile}`))
})

test('the eval copies\' check refuses a shell named for another app, and a file written into a copied root other than by a heredoc', () => {
  // Given a scaffold whose hand-written package.json names another app, and one writing a backend file with printf
  const packageJsonNaming = (name) => `cat > desktop/package.json <<'SCAFFOLD_EOF'\n{ "name": "${name}-desktop", "productName": "${name}" }\nSCAFFOLD_EOF\n`
  const printed = "printf 'package com.initech.desk.localapi\\n' > backend/src/main/kotlin/com/initech/desk/localapi/Caller.kt\n"

  // When each is checked, beside a package.json naming the evals' app
  const [otherShell, ownShell, printedDrift] = [packageJsonNaming('initech'), packageJsonNaming('desk'), printed].map(scaffoldDrift)

  // Then the other app's shell is refused and the evals' passes, and the printed file is named as one the check can't compare
  assert.match(otherShell.join('\n'), /desktop\/package\.json names the app initech, but the wizard names it desk/)
  assert.deepEqual(ownShell, [])
  assert.match(printedDrift.join('\n'), /backend\/src\/main\/kotlin\/com\/initech\/desk\/localapi\/Caller\.kt is written other than by a heredoc/)
})

/** The skills the fragment's file rules require for [path] under a desktop root at desktop/, anchored there as the config anchors them. */
const skillsFor = (path) => [...new Set(imported.skills.files.filter((rule) => !rule.beside && new RegExp(`^desktop/(?:${rule.path.source})`).test(`desktop/${path}`)).flatMap((rule) => rule.skills))].sort()

/** The skills the fragment's rules beside the kotlin-spring stack require for [path] under its root, the scaffold's backend/ beside desktop/. */
const backendSkillsFor = (path) =>
  [...new Set(imported.skills.files.filter((rule) => rule.beside?.pack === 'kotlin-spring' && rule.beside.root === '../backend' && new RegExp(`^backend/(?:${rule.path.source})`).test(`backend/${path}`)).flatMap((rule) => rule.skills))].sort()

/** Whether a prompt rule asking for [skill] fires on [words]. */
const asks = (skill, words) => imported.skills.prompts.some((rule) => rule.skills.includes(skill) && rule.pattern.test(words))

test('a shell file requires only the desktop skills whose rules govern it', () => {
  // Given the shell's files: plain and mixed main-process and preload code, packaging scripts, an e2e spec and its fixtures, and the files given to the local API or the data alone
  const dev = 'desktop:desktop-dev'
  const api = 'desktop:desktop-local-api'
  const data = 'desktop:desktop-data'
  const e2e = 'desktop:desktop-e2e'
  const files = {
    'src/main/windows.ts': [dev],
    'src/main/log.ts': [dev],
    'src/main/index.ts': [dev],
    'src/main/menu.ts': [dev],
    'src/main/protocol.test.ts': [dev],
    'src/main/settings.ts': [dev],
    'src/preload/desktop.ts': [dev],
    'src/preload/index.ts': [dev],
    'scripts/runtime.ts': [dev],
    'e2e/notes.spec.ts': ['core:tdd', e2e],
    'e2e/support/app.ts': [e2e],
    'src/main/apikey.ts': [dev, api],
    'src/main/token.test.ts': [dev, api],
    'src/preload/apikey-page.ts': [dev, api],
    'e2e/support/mcp.ts': [e2e, api],
    'scripts/aot.ts': [data, dev],
    'scripts/bundle.ts': [data, dev],
    'scripts/e2e.ts': [data, dev],
    'src/main/backup.ts': [data, dev, api],
    'src/main/backend.ts': [data, dev, api],
    'scripts/startup.ts': [data, dev, api],
  }

  // When the rules are read for each
  const required = Object.fromEntries(Object.keys(files).map((path) => [path, skillsFor(path)]))

  // Then each requires exactly its skills, the mixed files the shell's playbook alone, and the root's config and README none
  assert.deepEqual(required, files)
  assert.deepEqual(skillsFor('electron.vite.config.ts'), [])
  assert.deepEqual(skillsFor('README.md'), [])
})

test('the backend beside the shell requires the local API’s skill for its guards and tools, and the data’s for its database, backups and build', () => {
  // Given the scaffold's backend files: the guards, an MCP tool and its test, the database, backup and restore, the restore test's migration, the build, and plain code
  const api = 'desktop:desktop-local-api'
  const data = 'desktop:desktop-data'
  const pkg = 'src/main/kotlin/com/initech/desk'
  const tests = 'src/test/kotlin/com/initech/desk'
  const files = {
    [`${pkg}/localapi/LocalApiSecurity.kt`]: [api],
    [`${pkg}/localapi/McpTransport.kt`]: [api],
    [`${tests}/localapi/LocalCaller.kt`]: [api],
    [`${pkg}/greeting/api/GreetingTools.kt`]: [api],
    [`${tests}/greeting/api/GreetingToolsTest.kt`]: [api],
    [`${pkg}/database/EmbeddedPostgres.kt`]: [data],
    [`${pkg}/backup/Backups.kt`]: [data],
    [`${tests}/backup/BackupRestoreTest.kt`]: [data],
    [`${pkg}/SqliteDataDirectory.kt`]: [data],
    'src/test/resources/backup-test/migration/V9999__backup_test.sql': [data],
    'build.gradle.kts': [data],
    [`${pkg}/greeting/api/GreetingController.kt`]: [],
    [`${pkg}/shared/DateTools.kt`]: [],
    [`${pkg}/orders/domain/Order.kt`]: [],
  }

  // When the rules beside the backend are read for each
  const required = Object.fromEntries(Object.keys(files).map((path) => [path, backendSkillsFor(path)]))

  // Then each requires exactly its skills, and the controller, a Tools class outside an api package and the domain none
  assert.deepEqual(required, files)
})

test('a prompt about the local API asks for desktop-local-api, and one about a dialog, an issue number, design tokens or a Claude Code MCP server does not', () => {
  // Given prompts about a script, CLI or cron job calling the backend (dotted names and all), an MCP tool or a tool for Claude, refused requests and the shell's or UI token, and near misses
  // When the prompt rules are matched
  // Then only the local API's fire
  assert.ok(asks('desktop:desktop-local-api', 'let a script call the API with an API key'))
  assert.ok(asks('desktop:desktop-local-api', 'Let a cron script on the same PC call the backend endpoint'))
  assert.ok(asks('desktop:desktop-local-api', 'Add an endpoint a CLI can call'))
  assert.ok(asks('desktop:desktop-local-api', 'The support team wants a Python script on the same PC to list the orders. How should the script call the backend?'))
  assert.ok(asks('desktop:desktop-local-api', 'add an MCP tool that lists the orders'))
  assert.ok(asks('desktop:desktop-local-api', 'my controller test gets a 421'))
  assert.ok(asks('desktop:desktop-local-api', 'OrderControllerTest gets 403 Forbidden'))
  assert.ok(asks('desktop:desktop-local-api', 'the request returns 401 Unauthorized'))
  assert.ok(asks('desktop:desktop-local-api', 'should Vite add the shell token?'))
  assert.ok(asks('desktop:desktop-local-api', 'A shell script runs `curl http://127.0.0.1:47321/api/orders/count`. Add that endpoint to the backend, answering from `Orders.count()`, and make sure the cron script can call it.'))
  assert.ok(asks('desktop:desktop-local-api', 'Give Claude Code a tool that lists the orders, with a test'))
  assert.ok(asks('desktop:desktop-local-api', 'add a tool for Claude that lists the orders'))
  assert.ok(asks('desktop:desktop-local-api', 'Expose the orders over MCP'))
  assert.ok(asks('desktop:desktop-local-api', 'it expects 200 but gets `421 Misdirected Request`'))
  assert.ok(asks('desktop:desktop-local-api', 'my controller tests get 401s'))
  assert.ok(asks('desktop:desktop-local-api', 'Rotate the UI token on every launch'))
  assert.ok(!asks('desktop:desktop-local-api', 'add a native dialog to choose the export folder'))
  assert.ok(!asks('desktop:desktop-local-api', 'Pick up issue #421'))
  assert.ok(!asks('desktop:desktop-local-api', 'Implement issue 421: add a tray icon with a Quit item'))
  assert.ok(!asks('desktop:desktop-local-api', 'Add the spacing UI tokens to the theme for the notes page'))
  assert.ok(!asks('desktop:desktop-local-api', 'Add the playwright MCP server to my Claude Code setup'))
  assert.ok(!asks('desktop:desktop-local-api', 'Add a script that builds the backend jar'))
  assert.ok(asks('desktop:desktop-local-api', 'Rotate the UI tokens on every launch'))
  assert.ok(!asks('desktop:desktop-local-api', 'Set up the GitHub MCP for Claude Code'))
  assert.ok(!asks('desktop:desktop-local-api', 'Add the playwright entry to .mcp.json so Claude can use it'))
  assert.ok(!asks('desktop:desktop-local-api', 'Install the sentry MCP and use its tools'))
  assert.ok(!asks('desktop:desktop-local-api', 'Add the Bash tool to Claude’s allowed tools in settings.json'))
  assert.ok(!asks('desktop:desktop-local-api', 'Add a UI token for the accent colour'))
  assert.ok(asks('desktop:desktop-local-api', 'Expose notes over MCP so Claude Code can call it'))
  assert.ok(asks('desktop:desktop-local-api', 'Add a tool that Claude Code can call through MCP'))
  assert.ok(asks('desktop:desktop-local-api', 'Claude Code can’t see the new tools over MCP'))
  assert.ok(asks('desktop:desktop-local-api', 'Add the search tool to our MCP'))
  assert.ok(!asks('desktop:desktop-local-api', 'Use the chrome-devtools MCP to inspect the network tab and its tools'))
  assert.ok(!asks('desktop:desktop-local-api', 'Use the github mcp to open a PR, then run the tool'))
  assert.ok(!asks('desktop:desktop-local-api', 'Use the playwright MCP tools to screenshot the page'))
  assert.ok(!asks('desktop:desktop-local-api', 'Rename the UI tokens in our design system'))
  assert.ok(!asks('desktop:desktop-local-api', 'Move the UI tokens into tokens.css with the colors'))
  assert.ok(!asks('desktop:desktop-local-api', 'Update the UI tokens file for spacing'))
  assert.ok(!asks('desktop:desktop-local-api', 'The ui tokens and colour palette should match Figma'))
  assert.ok(!asks('desktop:desktop-local-api', 'Add the gh tool to Claude Code permissions'))
  assert.ok(!asks('desktop:desktop-local-api', 'Explain which tools to Claude Code are allowed'))
  assert.ok(asks('desktop:desktop-local-api', 'Add a notes tool to MCP'))
  assert.ok(asks('desktop:desktop-local-api', 'Add a tool that Claude can call through MCP'))
  assert.ok(asks('desktop:desktop-local-api', 'Claude can’t see the new tools over MCP'))
  assert.ok(asks('desktop:desktop-local-api', 'Add a tool to Claude Desktop that searches notes'))
  assert.ok(asks('desktop:desktop-local-api', 'Add a tool to Claude that lists notes'))
  assert.ok(asks('desktop:desktop-local-api', 'Pass the UI token through to the theme provider'))
  assert.ok(asks('desktop:desktop-local-api', 'The UI token rotates when the theme changes'))
})

test('a prompt about backups, restores, export and import or the embedded PostgreSQL asks for desktop-data, and one restoring a window or note or coming back up does not', () => {
  // Given prompts about a backup, a restore and what follows it, an export or import through a file, pg_dump and the PostgreSQL version, and ones using "restore", "import" or "back up" of no data
  // When the prompt rules are matched
  // Then the data ones fire, and the others don't
  assert.ok(asks('desktop:desktop-data', 'back up the data every night'))
  assert.ok(asks('desktop:desktop-data', 'Back up the Acme notes before the cleanup job runs'))
  assert.ok(asks('desktop:desktop-data', 'add a backup to the support endpoint'))
  assert.ok(asks('desktop:desktop-data', 'restore the database from yesterday'))
  assert.ok(asks('desktop:desktop-data', 'run pg_dump before the migration'))
  assert.ok(asks('desktop:desktop-data', 'bump PostgreSQL to 19'))
  assert.ok(asks('desktop:desktop-data', 'restore from the backup'))
  assert.ok(asks('desktop:desktop-data', 'Cache the exchange rates in the backend and reload after a restore'))
  assert.ok(asks('desktop:desktop-data', 'Export the notes to a file the user can import later'))
  assert.ok(asks('desktop:desktop-data', 'Import notes from a file'))
  assert.ok(!asks('desktop:desktop-data', 'restore the window to its last size'))
  assert.ok(!asks('desktop:desktop-data', 'Restore the window size and position from the saved settings data on launch'))
  assert.ok(!asks('desktop:desktop-data', 'Restore the last opened note from the data folder'))
  assert.ok(!asks('desktop:desktop-data', 'import the date helper from the utils module'))
  assert.ok(!asks('desktop:desktop-data', 'Scroll the notes list back up to the top when a filter changes'))
  assert.ok(!asks('desktop:desktop-data', 'Make sure the backend comes back up after a crash; add an e2e test'))
  assert.ok(!asks('desktop:desktop-data', 'Import the constants from a shared file'))
  assert.ok(!asks('desktop:desktop-data', 'Export the types to a separate file'))
  assert.ok(!asks('desktop:desktop-data', 'Export the Button component from a new file and add a Vitest test'))
  assert.ok(!asks('desktop:desktop-data', 'Save the window bounds after each restore from minimised'))
  assert.ok(!asks('desktop:desktop-data', 'Refocus the search box after a restore of the minimised window'))
  assert.ok(!asks('desktop:desktop-data', 'Restore the data table column widths'))
  assert.ok(!asks('desktop:desktop-data', 'Restore the deleted data-grid component'))
  assert.ok(!asks('desktop:desktop-data', 'Export the types to a new file'))
  assert.ok(!asks('desktop:desktop-data', 'Move and export the Zod schemas into a new file'))
  assert.ok(!asks('desktop:desktop-data', 'Export the props type from a different file'))
  assert.ok(!asks('desktop:desktop-data', 'Import the styles from a new file'))
  assert.ok(!asks('desktop:desktop-data', 'Re-export the test fixtures from a single file'))
  assert.ok(!asks('desktop:desktop-data', 'Import the icons from a new file'))
  assert.ok(!asks('desktop:desktop-data', 'The window flickers after a restore'))
  assert.ok(!asks('desktop:desktop-data', 'Electron loses the window bounds after a restore'))
  assert.ok(!asks('desktop:desktop-data', 'After the restore the window should keep its size'))
  assert.ok(asks('desktop:desktop-data', 'Export the notes to a file and add a test'))
  assert.ok(asks('desktop:desktop-data', 'Import notes from a JSON file and show them in a new component'))
  
  
  assert.ok(asks('desktop:desktop-data', 'Restore the database tables from the dump'))
  assert.ok(asks('desktop:desktop-data', 'Restore the dropped database columns'))
})

test('a prompt rule takes no more than a moment on a long pasted build log', () => {
  // Given 380KB Gradle and pnpm failure logs, all dotted names and no sentence end, one with the desktop in it and one with e2e and Playwright but no desktop word, each as lines and as one line
  const lines = (line) => Array.from({ length: 3000 }, (_, i) => line(i))
  const logs = [
    lines((i) => `> Task :backend:test at com.initech.orders.api.OrderControllerTest.lists(OrderControllerTest.kt:${i}) desktop scripts/e2e.ts exited`),
    lines((i) => `> Task :web:e2e at com.initech.orders.api.OrderControllerTest.lists(OrderControllerTest.kt:${i}) playwright e2e failed`),
  ].flatMap((log) => [log.join('\n'), log.join(' ')])

  // When every prompt rule is matched against each
  const started = performance.now()
  for (const log of logs) for (const rule of imported.skills.prompts) rule.pattern.test(log)

  // Then they finish well inside the hook's budget
  assert.ok(performance.now() - started < 500, `${Math.round(performance.now() - started)}ms`)
})

test('a prompt about a desktop e2e test or seeding one asks for desktop-e2e, and a bare e2e, the OS, an Electron bump or a seed of no e2e test does not', () => {
  // Given prompts about a Playwright test of a window, a menu flow and an e2e test's seeded rows, and near misses web-e2e, the backend's tests or the shell's playbook answers
  // When the prompt rules are matched
  // Then the desktop test ones fire, and the others don't
  assert.ok(asks('desktop:desktop-e2e', 'write a Playwright test of the notes window'))
  assert.ok(asks('desktop:desktop-e2e', 'prove the File menu’s export end to end'))
  assert.ok(asks('desktop:desktop-e2e', 'the test needs three notes seeded before the window opens'))
  assert.ok(asks('desktop:desktop-e2e', 'seed two notes for the e2e test'))
  assert.ok(!asks('desktop:desktop-e2e', 'prove the export flow end to end'))
  assert.ok(!asks('desktop:desktop-e2e', 'Bump electron to 39 and fix the failing e2e test'))
  assert.ok(!asks('desktop:desktop-e2e', 'Add the playwright MCP server to my Claude Code setup'))
  assert.ok(!asks('desktop:desktop-e2e', 'add sample notes to the dev seed'))
  assert.ok(!asks('desktop:desktop-e2e', 'Seed the repository test with three notes before it runs'))
  assert.ok(!asks('desktop:desktop-e2e', 'Add test data seeding to the backend integration tests'))
  assert.ok(!asks('desktop:desktop-e2e', 'The e2e test fails on Windows'))
  assert.ok(!asks('desktop:desktop-e2e', 'Fix the e2e test that fails on the Windows runner'))
  assert.ok(!asks('desktop:desktop-e2e', 'The e2e test fails on a Windows runner'))
  assert.ok(!asks('desktop:desktop-e2e', 'Playwright fails on the Windows build'))
  assert.ok(!asks('desktop:desktop-e2e', 'Seed the dev database so the main window shows sample notes on first launch'))
  assert.ok(!asks('desktop:desktop-e2e', 'Add sample notes to the dev seed so the notes window is not empty'))
  assert.ok(asks('desktop:desktop-e2e', 'the e2e test closes the child windows before the next spec'))
  assert.ok(!asks('desktop:desktop-e2e', 'Fix the Windows e2e failures'))
  assert.ok(!asks('desktop:desktop-e2e', 'Make the Windows Playwright tests pass'))
  assert.ok(!asks('desktop:desktop-e2e', 'The e2e tests fail in the Windows container'))
  assert.ok(!asks('desktop:desktop-e2e', 'The e2e run on GitHub fails for the Windows matrix entry'))
  assert.ok(asks('desktop:desktop-e2e', 'The e2e test opens new windows'))
  assert.ok(!asks('desktop:desktop-e2e', 'Run the Playwright e2e tests on both Windows and Linux in CI'))
  assert.ok(!asks('desktop:desktop-e2e', 'Run the e2e suite on multiple Windows versions'))
  assert.ok(!asks('desktop:desktop-e2e', 'Make the e2e tests pass on other Windows machines'))
  assert.ok(!asks('desktop:desktop-e2e', 'Fix e2e on its Windows build'))
  assert.ok(!asks('desktop:desktop-e2e', 'e2e on all Windows runners'))
})

test('what sends a small change of the shell through the full sign-off is in the starter, and plain shell code is not', () => {
  // Given the starter's files
  const files = Object.keys(shellFiles(desktop()))

  // When the risky globs and lines are held against them
  const { files: globs, lines } = imported.risky
  const unmatched = globs.flatMap((glob) => glob.replace(/\{([^}]*)\}.*/, '').length === glob.length ? [glob] : /\{([^}]*)\}/.exec(glob)[1].split(',').map((name) => glob.replace(/\{[^}]*\}/, name))).filter((glob) => !files.some((file) => matchesGlob(file, glob)))

  // Then each names a file there is, and a setting of the window's is risky where a menu label isn't
  assert.deepEqual(unmatched, [])
  assert.match('    webPreferences: { sandbox: true },', lines)
  assert.match("  ipcMain.handle('save', save)", lines)
  assert.doesNotMatch("    label: 'Open the log',", lines)
  assert.ok(!globs.some((glob) => matchesGlob('src/main/menu.ts', glob)))
})

/**
 * The names of the tests the source [text], as Prettier formats it, declares, as a runner names them: the titles of the blocks
 * a test is indented in and its own, joined by " > ", a filled-in part given a value.
 */
function testNames(text) {
  const names = []
  const blocks = []
  for (const [, indent, callee, title] of text.matchAll(/^( *)(test|it|describe|with[A-Z]\w*|\]\))(?:.*\S)?\(\n?\s*(?=["`])("(?:[^"\\\n]|\\.)*"|`[^`]*`),/gm)) {
    while (blocks.length && blocks.at(-1).indent >= indent.length) blocks.pop()
    const name = [...blocks.map((block) => block.name), title.slice(1, -1).replace(/\$\{[^}]*\}|%[sdi]|\$\w+/g, '7').replace(/\\(["`])/g, '$1')]
    if (callee === 'describe') blocks.push({ indent: indent.length, name: name.at(-1) })
    else names.push(name.join(' > '))
  }
  return names
}

test('each test a scaffolded desktop app starts with is found by its name in the one runner that has it', async () => {
  // Given the app the wizard writes for each database, on disk, with a spec added whose test's name ends as the launch script's written line does, in n
  for (const database of ['sqlite', 'embedded-postgres']) {
    const starters = await releaseStarters(join(import.meta.dirname, '../core'), { name: 'shop', stacks: ['desktop'], group: 'dev.skrymer', database, port: '23321', devPort: '24321', mcp: 'yes' })
    const files = new Map([...starters, ['desktop/e2e/icon.spec.ts', 'test("each window carries the app\'s icon", async ({ app }) => {})\n']])
    const dir = tempDir('desktop-runners-')
    const written = new Map([...files, ['.claude/skrymer-ai.config.mjs', `export default { stacks: { react: { roots: ['frontend'] }, 'web-e2e': { roots: ['frontend'] }, 'kotlin-spring': { roots: ['backend'] }, desktop: { roots: ['desktop'] } } }\n`]])
    for (const [path, content] of written) {
      mkdirSync(join(dir, dirname(path)), { recursive: true })
      writeFileSync(join(dir, path), content)
    }
    const { config, errors } = await loadConfig(dir, join(import.meta.dirname, '../core'))
    assert.equal(errors, undefined)
    const tests = [...files].filter(([path]) => /\.(?:test|spec)\.tsx?$/.test(path)).flatMap(([path, text]) => testNames(text).map((name) => ({ path, name })))

    // When the runner of each of its TypeScript tests is looked for, the mutation being the root's own
    const found = tests.map(({ path, name }) => {
      const { runner, shared } = runnerFor(config, dir, [...files.keys()], { test: name, file: `${path.split('/')[0]}/src/main.ts` })
      return { path, name, by: shared ? shared.map(({ label, path }) => `${label} (${path})`).join(' and ') : `${runner.root}:${runner.label}` }
    })

    // Then the end-to-end ones are Playwright's and the others Vitest's, each in its own root, and every kind was among them
    const expected = ({ path }) => (path.startsWith('desktop/e2e/') ? 'desktop:electron' : path.startsWith('frontend/e2e/') ? 'frontend:playwright' : `${path.split('/')[0]}:test`)
    assert.deepEqual(found.filter((each) => each.by !== expected(each)), [])
    assert.deepEqual([...new Set(found.map(({ by }) => by))].sort(), ['desktop:electron', 'desktop:test', 'frontend:playwright', 'frontend:test'])
    assert.ok(found.length > 200, `only ${found.length} tests read`)
  }
})

/** A desktop project whose e2e spec a stand-in pnpm runs as `pnpm test:e2e` does, failing on the port of the developer's own open app; [runners] are the project's own, if any. */
function e2eProject(runners) {
  const dir = tempDir('desktop-red-proof-')
  const files = {
    '.claude/skrymer-ai.config.mjs': `export default { stacks: { desktop: { roots: ['desktop']${runners ? `, testRunners: ${JSON.stringify(runners)}` : ''} } } }\n`,
    'desktop/package.json': '{ "name": "shop" }\n',
    'desktop/src/main/port.ts': portModule(23321, 24321),
    'desktop/src/main/size.ts': 'export const WIDTH = 1280\n',
    'desktop/e2e/size.spec.ts': 'test("the window opens 1280 wide", async ({ app }) => {})\n',
  }
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, dirname(path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=a', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'app']]) assert.equal(spawnSync('git', args, { cwd: dir }).status, 0)
  const bin = tempDir('desktop-pnpm-')
  const pnpm = `#!/usr/bin/env node
const { readFileSync, readdirSync, writeFileSync } = require('node:fs')
const args = process.argv.slice(2)
if (args[0] !== 'test:e2e' || !args.includes('--retries=0') || !args.includes('--reporter=list,junit')) process.exit(9)
const wanted = new RegExp(args[args.indexOf('-g') + 1])
const named = readdirSync('e2e').flatMap((file) => [...readFileSync('e2e/' + file, 'utf8').matchAll(/test\\("([^"]+)"/g)].map(([, title]) => ({ file, title }))).filter(({ file, title }) => wanted.test(' ' + file + ' ' + title))
if (!named.length) { console.log('Error: No tests found'); process.exit(1) }
const port = process.env.DESKTOP_BACKEND_PORT ?? /BACKEND_PORT = (\\d+)/.exec(readFileSync('src/main/port.ts', 'utf8'))[1]
const failed = port === '23321' || !readFileSync('src/main/size.ts', 'utf8').includes('1280')
writeFileSync(process.env.PLAYWRIGHT_JUNIT_OUTPUT_FILE, '<testsuites>' + named.map(({ file, title }) => '<testsuite name="' + file + '"><testcase name="' + title + '" classname="' + file + '">' + (failed ? '<failure/>' : '') + '</testcase></testsuite>').join('') + '</testsuites>')
process.exit(failed ? 1 : 0)
`
  writeFileSync(join(bin, 'pnpm'), pnpm, { mode: 0o755 })
  return (test) => {
    const { DESKTOP_BACKEND_PORT, ...env } = process.env
    const proof = ['AC-1', '--file', 'desktop/src/main/size.ts', '--find', '1280', '--replace', '900', '--test', test]
    const { status, stdout } = spawnSync('node', [join(import.meta.dirname, '../core/scripts/red-proof.mjs'), ...proof], { cwd: dir, encoding: 'utf8', env: { ...env, PATH: `${bin}:${env.PATH}` } })
    return { status, stdout, log: readFileSync(join(dir, '.git/skrymer-ai/red/AC-1.log'), 'utf8') }
  }
}

test("red-proof proves a desktop end-to-end test with no project config, beside the developer's open app, and says how one is named", () => {
  // Given a desktop project with a spec, and its own app open on its port
  const prove = e2eProject()

  // When the spec's test is proved, and one no spec has
  const [proved, unknown] = [prove('the window opens 1280 wide'), prove('electron: the window opens 800 wide')]

  // Then the first passes without the mutation and fails with it, and the second is no test of the runner, whose form is given
  assert.deepEqual([proved.status, proved.stdout.split('\n')[0]], [0, 'red: "the window opens 1280 wide" fails against the mutant.'])
  assert.equal(unknown.status, 1)
  assert.match(unknown.stdout, /the runner found no test by that name\. The electron runner names a test as the names of its enclosing describe blocks and the test's own name, joined by " > "/)
})

test("a desktop project's own runner for its e2e specs, under any name, is the one that proves their tests", () => {
  // Given a project that declared its runner before the pack had one
  const { files, testName, test: command, env } = imported.testRunners.electron
  const prove = e2eProject({ shell: { test: command, testName, files, env: { ...env, DESKTOP_BACKEND_PORT: '22001' } } })

  // When a spec's test is proved by its bare name
  const { status, log } = prove('the window opens 1280 wide')

  // Then it is proved by the project's runner, on its port
  assert.equal(status, 0)
  assert.match(log, /^\$ DESKTOP_BACKEND_PORT=22001 /m)
})

test("the port a proof runs the app's backend on is none the wizard gives an app, nor one Linux takes for a connection", () => {
  // Given the port the pack's end-to-end runner sets
  const port = Number(imported.testRunners.electron.env.DESKTOP_BACKEND_PORT)

  // When it is held against the ranges an app's ports come from, the earlier one included
  const refused = [portProblem(String(port), { recorded: true }) !== undefined, port < DEV_PORTS.from || port > DEV_PORTS.to]

  // Then it is in none of them, and below 32768
  assert.deepEqual(refused, [true, true])
  assert.ok(port > 1024 && port < 32768)
})

test("the end-to-end test that launches the app on a bare environment keeps the port a proof sets", () => {
  // Given the variables that test lets through, and the runner's
  const spec = readFileSync(join(import.meta.dirname, 'create/e2e/app.spec.ts'), 'utf8')

  // When the list it launches with is read
  const passed = [...(/const DISPLAY_ENV = \[([^\]]*)\]/.exec(spec)?.[1] ?? '').matchAll(/"(\w+)"/g)].map(([, name]) => name)

  // Then the port is on it, or the app would start on the one the developer's own open app holds
  assert.ok(passed.includes('DESKTOP_BACKEND_PORT') && 'DESKTOP_BACKEND_PORT' in imported.testRunners.electron.env, passed.join(', '))
})
