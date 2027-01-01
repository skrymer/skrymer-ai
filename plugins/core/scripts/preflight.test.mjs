import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig, mergeConfig } from './config.mjs'
import { readEvents } from './events.mjs'
import { git, gitProject, runScript, writeFiles } from './git-fixture.mjs'
import { runChecks, signOffChecks, statesWarning } from './preflight.mjs'
import { pathWith } from './server-stubs.mjs'
import { tempDir } from './temp-dir.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'preflight.mjs')
const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const configOf = (body) => `import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig(${body})\n`

/** A launch contract that prints a launch, as the desktop pack's starter does, without Electron installed. */
const LAUNCH = 'console.log(JSON.stringify({ build: [], executablePath: "electron", args: ["."], env: {}, mainUrl: "app://app/" }))\n'

/** A desktop project on a feature branch, its config [config], with the launch contract in its shell. */
const desktopProject = (config = `{ stacks: { desktop: { roots: ['desktop'] } }, tracker: { kind: 'local' } }`) =>
  gitProject({ '.claude/skrymer-ai.config.mjs': configOf(config), 'desktop/scripts/launch.ts': LAUNCH, 'desktop/package.json': '{ "name": "acme-desk", "private": true }\n' }, { 'desktop/src/main.ts': 'export {}\n' })

/** The environment of a Linux box with no display, outside CI, whose PATH holds only node, git, sh and each of [commands]. */
const headless = (commands = []) => ({ PATH: pathWith(commands, { isolated: true }), DISPLAY: '', WAYLAND_DISPLAY: '', CI: '' })

test('a sign-off selecting the desktop verify on a Linux box with no display and no xvfb-run stops, naming the install', { skip: process.platform !== 'linux' }, () => {
  // Given a desktop project, and a machine with no display and no xvfb-run
  const project = desktopProject()

  // When the sign-off's preflight runs
  const { status, stdout } = runScript(SCRIPT, project, ['--sign-off'], headless())

  // Then it stops, naming xvfb-run, what it is needed for and its install, and says no agent was spawned
  assert.equal(status, 1)
  assert.match(stdout, /- desktop \(desktop\), verify: xvfb-run is not on the PATH, so the walk-through has no display to run the app in: install xvfb, which gives xvfb-run \(sudo apt install xvfb\)\./)
  assert.match(stdout, /^STOP: /m)
})

test('the same sign-off is ready once xvfb-run is on the PATH', { skip: process.platform !== 'linux' }, () => {
  // Given the desktop project, and xvfb-run on the PATH
  const project = desktopProject()

  // When the preflight runs
  const { status, stdout } = runScript(SCRIPT, project, ['--sign-off'], headless(['xvfb-run']))

  // Then every check passes
  assert.equal(stdout, 'preflight: ready for the sign-off (gates: code-review, verify; 4 checks).\n')
  assert.equal(status, 0)
})

test('a shell whose launch contract fails stops the sign-off, naming the contract', { skip: process.platform !== 'linux' }, () => {
  // Given a desktop project whose launch contract throws
  const project = desktopProject()
  writeFiles(project, { 'desktop/scripts/launch.ts': 'throw new Error("no electron")\n' })

  // When the preflight runs with xvfb-run there
  const { status, stdout } = runScript(SCRIPT, project, ['--sign-off'], headless(['xvfb-run']))

  // Then it stops on the launch contract alone
  assert.equal(status, 1)
  assert.match(stdout, /- desktop \(desktop\), verify: `node scripts\/launch\.ts` failed, so verify can't start the app/)
  assert.doesNotMatch(stdout, /xvfb-run/)
})

test('a repo with no origin and no base given stops the sign-off, naming both ways to give the briefs a base', () => {
  // Given a project whose repo has no origin
  const project = desktopProject()
  git(project, 'remote', 'remove', 'origin')

  // When the preflight runs
  const { status, stdout } = runScript(SCRIPT, project, ['--sign-off'], headless(['xvfb-run']))

  // Then it names the missing base and the fixes
  assert.equal(status, 1)
  assert.match(stdout, /- core, briefs: no base to diff the change against \(.*\): add the remote and run git remote set-head origin -a, or pass --base <ref>\./)
})

test('a base given by name stands in for origin', () => {
  // Given a project with no origin, and its main branch named as the base
  const project = desktopProject()
  git(project, 'remote', 'remove', 'origin')

  // When the preflight runs with --base main
  const { status, stdout } = runScript(SCRIPT, project, ['--sign-off', '--base', 'main'], headless(['xvfb-run']))

  // Then the base is ready
  assert.equal(status, 0, stdout)
})

test('a base that names no commit stops the sign-off', () => {
  // Given a project, and a base that doesn't exist
  const project = desktopProject()

  // When the preflight runs with it
  const { status, stdout } = runScript(SCRIPT, project, ['--sign-off', '--base', 'nowhere'], headless(['xvfb-run']))

  // Then the base is named as unknown
  assert.equal(status, 1)
  assert.match(stdout, /- core, briefs: --base nowhere names no commit: pass a branch, tag or commit that exists\./)
})

test('a merge stopped halfway stops the sign-off, naming the files to resolve', () => {
  // Given a feature branch whose merge of main stopped on a conflict
  const project = desktopProject()
  git(project, 'add', '-A')
  git(project, 'commit', '-qm', 'feature')
  writeFiles(project, { 'desktop/package.json': '{ "name": "acme-feature" }\n' })
  git(project, 'commit', '-qam', 'rename on the feature')
  git(project, 'switch', '-q', 'main')
  writeFiles(project, { 'desktop/package.json': '{ "name": "acme-main" }\n' })
  git(project, 'commit', '-qam', 'rename on main')
  git(project, 'switch', '-q', 'feature')
  try {
    git(project, 'merge', '-q', 'main')
  } catch {}

  // When the preflight runs on a desk, and in CI
  const runs = [{}, { CI: 'true' }].map((env) => runScript(SCRIPT, project, ['--sign-off'], { ...headless(['xvfb-run']), ...env }))

  // Then each names the tree as not committable, as CI forgives a detached HEAD alone
  for (const { status, stdout } of runs) {
    assert.equal(status, 1)
    assert.match(stdout, /- core, tree: a merge is in progress, with desktop\/package\.json unmerged: resolve it and commit, or abort it, before signing off\./)
  }
})

test('uncommitted work is no reason to stop: the sign-off commits it', () => {
  // Given the desktop project with its change uncommitted
  const project = desktopProject()

  // When the preflight runs
  const { status } = runScript(SCRIPT, project, ['--sign-off'], headless(['xvfb-run']))

  // Then the tree is ready
  assert.equal(status, 0)
})

test('a GitHub-tracked change with an issue needs gh signed in; one without an issue does not', () => {
  // Given a desktop project tracked on GitHub, and a machine with no gh
  const project = desktopProject(`{ stacks: { desktop: { roots: ['desktop'] } } }`)

  // When the preflight runs for issue 12, then for no issue
  const withIssue = runScript(SCRIPT, project, ['--sign-off', '--issue', '12'], headless(['xvfb-run']))
  const without = runScript(SCRIPT, project, ['--sign-off'], headless(['xvfb-run']))

  // Then only the run with an issue names gh
  assert.equal(withIssue.status, 1)
  assert.match(withIssue.stdout, /- core, tracker: gh is not on the PATH, so the acceptance ledger and verify can't read issue #12: install the GitHub CLI \(https:\/\/cli\.github\.com\), then sign in with gh auth login\./)
  assert.equal(without.status, 0)
})

test('a project with no config stops the preflight, naming setup', () => {
  // Given a repo with no skrymer-ai config
  const project = gitProject({ 'README.md': 'acme\n' })

  // When the preflight runs
  const { status, stdout } = runScript(SCRIPT, project, ['--sign-off'])

  // Then it stops and names setup
  assert.equal(status, 1)
  assert.equal(stdout, 'STOP: the project has no skrymer-ai config. /core:setup writes one.\n')
})

/** A project with a react root, its Playwright e2e beside it, and a Spring backend on Testcontainers, its sign-off selecting [gates]. */
async function fullStackConfig(gates) {
  const project = tempDir('preflight-union-')
  writeFiles(project, {
    'web/package.json': '{ "name": "acme-web", "dependencies": { "react": "^19.0.0" } }\n',
    'api/build.gradle.kts': 'dependencies { testImplementation("org.testcontainers:postgresql") }\n',
  })
  const projectConfig = { stacks: { react: { roots: ['web'] }, 'web-e2e': { roots: ['web'], verify: { dev: { run: ['pnpm', 'dev'], ready: /Local:\s+(http\S+)/, port: 5174 } } }, 'kotlin-spring': { roots: ['api'] } }, signOff: { gates }, tracker: { kind: 'local' } }
  const { config, errors } = await mergeConfig(project, PLUGIN_ROOT, projectConfig)
  assert.equal(errors, undefined)
  return { config, project }
}

/** Each pack check in [checks] as `label: command args`, the core checks left out. */
const packChecks = (checks) => checks.filter(({ label }) => !label.startsWith('core')).map(({ label, command, args }) => `${label}: ${[command, ...args.map((arg) => (arg.includes('/') ? arg.split('/').at(-1) : arg))].join(' ')}`)

test('the sign-off’s pack checks are the union over the gates it selected, plus every build step’s', async () => {
  // Given a project whose sign-off selects simplify alone, so verify runs as the fixed gate and mutation doesn't
  const { config, project } = await fullStackConfig(['simplify'])

  // When the sign-off's checks are listed
  const checks = signOffChecks(config, project)

  // Then the backend's build step needs Docker, the web verify needs its browser, and Stryker isn't asked for
  assert.deepEqual(packChecks(checks), [
    'web-e2e (web), verify: node ready.mjs',
    'kotlin-spring (api), check: node docker-ready.mjs',
  ])
})

test('selecting mutation adds the Stryker check of the react root', async () => {
  // Given the same project with mutation selected
  const { config, project } = await fullStackConfig(['mutation'])

  // When the sign-off's checks are listed
  const checks = signOffChecks(config, project)

  // Then the react root's Stryker check joins, through the root's package manager
  assert.deepEqual(packChecks(checks), [
    'react (web), mutation: pnpm exec stryker --version',
    'web-e2e (web), verify: node ready.mjs',
    'kotlin-spring (api), check: node docker-ready.mjs',
  ])
})

test('the core checks come first: the base, the tree, jscpd where a pack has a duplication scan, and each verify dev port', async () => {
  // Given the project with a react root, whose pack scans for duplication
  const { config, project } = await fullStackConfig(['simplify'])

  // When the sign-off's checks are listed
  const checks = signOffChecks(config, project)

  // Then the core checks lead
  assert.deepEqual(
    checks.filter(({ label }) => label.startsWith('core')).map(({ label }) => label),
    ['core, briefs', 'core, tree', 'core, duplication', 'core (web), verify']
  )
})

test('a check that runs past its timeout is named as too slow, not as failed', async () => {
  // Given a check whose command sleeps past its 200 ms limit
  const bin = tempDir('preflight-slow-')
  writeFileSync(join(bin, 'slow'), '#!/bin/sh\nsleep 5\n')
  chmodSync(join(bin, 'slow'), 0o755)
  const check = { label: 'acme (.), check', command: join(bin, 'slow'), args: ['--ready'], cwd: bin, why: 'the tests wait on it', install: 'start it', timeout: 200 }

  // When the checks run
  const started = Date.now()
  const problems = await runChecks([check])

  // Then the check is named as too slow, and the run ends near its limit
  assert.deepEqual(problems, [`acme (.), check: \`slow --ready\` took longer than 0.2 s, so the tests wait on it: start it.`])
  assert.ok(Date.now() - started < 3000)
})

test('a duplication scan with jscpd neither cached nor downloadable is named; one SKRYMER_AI_JSCPD runs is checked instead', async () => {
  // Given the project with a react root, and an override command for jscpd that fails
  const { config, project } = await fullStackConfig(['simplify'])
  const before = process.env.SKRYMER_AI_JSCPD
  process.env.SKRYMER_AI_JSCPD = 'false'
  try {
    // When the core duplication check runs
    const problems = await runChecks(signOffChecks(config, project).filter(({ label }) => label === 'core, duplication'))

    // Then it names the override that failed
    assert.deepEqual(problems, ["core, duplication: `false --version` failed, so the duplication gate lets through, unscanned, every test the sign-off's fixes write: fix SKRYMER_AI_JSCPD, or unset it to run the pinned jscpd@5.4.0 through npx."])
  } finally {
    if (before === undefined) delete process.env.SKRYMER_AI_JSCPD
    else process.env.SKRYMER_AI_JSCPD = before
  }
})

test('without --sign-off the preflight reports what every session needs and never fails', () => {
  // Given a desktop project on a machine without its language server
  const project = desktopProject()

  // When the preflight runs by hand
  const { status, stdout } = runScript(SCRIPT, project, [], headless())

  // Then it names the language server and xvfb-run, and exits 0
  assert.equal(status, 0)
  assert.match(stdout, /typescript-language-server is not on the PATH, so the typescript-lsp plugin does nothing/)
  assert.match(stdout, /xvfb-run is not on the PATH, so the walk-through has no display to run the app in/)
})

test('a timed-out check is killed with everything it started, and the checks run side by side', async () => {
  // Given two checks that each start a grandchild which sleeps past their 500 ms limit, recording its pid
  const bin = tempDir('preflight-group-')
  writeFileSync(join(bin, 'slow'), '#!/bin/sh\nsleep 30 &\necho $! > "$1"\nwait\n')
  chmodSync(join(bin, 'slow'), 0o755)
  const checks = ['a', 'b'].map((name) => ({ label: `acme (${name}), check`, command: join(bin, 'slow'), args: [join(bin, `${name}.pid`)], cwd: bin, why: 'w', install: 'i', timeout: 500 }))

  // When the checks run
  const started = Date.now()
  const problems = await runChecks(checks)
  const elapsed = Date.now() - started

  // Then both are named as too slow, in their order, within about one limit, and neither grandchild lives on
  assert.deepEqual(problems.map((line) => line.split(':')[0]), ['acme (a), check', 'acme (b), check'])
  assert.ok(elapsed < 900, `took ${elapsed} ms`)
  for (const name of ['a', 'b']) {
    const pid = Number(readFileSync(join(bin, `${name}.pid`), 'utf8'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
  }
})

test('a pack check at a root the branch left untouched is skipped, as its build and its mutation sweep are', async () => {
  // Given a react frontend and a Spring backend on Testcontainers, on a branch that changes only the frontend
  const files = {
    '.claude/skrymer-ai.config.mjs': configOf(`{ stacks: { react: { roots: ['web'] }, 'kotlin-spring': { roots: ['api'] } }, signOff: { gates: ['mutation'] }, tracker: { kind: 'local' } }`),
    'web/package.json': '{ "name": "acme-web", "dependencies": { "react": "^19.0.0" } }\n',
    'web/src/app.ts': 'export const a = 1\n',
    'api/build.gradle.kts': 'dependencies { testImplementation("org.testcontainers:postgresql") }\n',
    'api/src/main/kotlin/App.kt': 'class App\n',
  }
  const webOnly = gitProject(files, { 'web/src/app.ts': 'export const a = 2\n' })
  const apiOnly = gitProject(files, { 'api/src/main/kotlin/App.kt': 'class App2\n' })

  // When the sign-off's checks are listed for each
  const listed = await Promise.all([webOnly, apiOnly].map(async (project) => packChecks(signOffChecks((await loadConfig(project, PLUGIN_ROOT)).config, project))))

  // Then the frontend change asks for Stryker and not Docker, and the backend change for Docker and not Stryker
  assert.deepEqual(listed, [['react (web), mutation: pnpm exec stryker --version'], ['kotlin-spring (api), check: node docker-ready.mjs']])
})

test('a pack check whose when or args throws is named as the pack’s fault, and the rest still run', async () => {
  // Given a pack whose one check throws in its when, and whose other gives args that aren't words
  const project = tempDir('preflight-broken-')
  const plugins = tempDir('preflight-broken-plugins-')
  writeFiles(plugins, {
    'core/skrymer-ai.pack.mjs': 'export default {}\n',
    'acme/skrymer-ai.pack.mjs': `export default { ready: [
      { gate: 'check', command: 'docker', why: 'w', install: 'i', when: ({ read }) => read('missing').includes('x') },
      { gate: 'check', command: 'node', args: () => [3], why: 'w', install: 'i' },
      { gate: 'check', command: 'node', args: ['--version'], why: 'w', install: 'i' },
    ] }\n`,
  })
  const { config, errors } = await mergeConfig(project, join(plugins, 'core'), { stacks: { acme: { roots: ['.'], check: [['node', '--version']] } }, tracker: { kind: 'local' } })
  assert.equal(errors, undefined)

  // When the sign-off's pack checks run
  const problems = await runChecks(signOffChecks(config, project).filter(({ label }) => label.startsWith('acme')))

  // Then each broken check is named as the pack's, and the sound one passes
  assert.equal(problems.length, 2)
  assert.match(problems[0], /^acme \(\.\), check: the acme pack's ready check for docker couldn't be worked out \(.+\): fix the pack's ready entry\.$/)
  assert.match(problems[1], /^acme \(\.\), check: the acme pack's ready check for node couldn't be worked out \(its args gave \[3\], not a list of words\): fix the pack's ready entry\.$/)
})

test('a verify dev port something already listens on stops the sign-off, naming what holds it', async () => {
  // Given the project with its web verify on a port a server here holds
  const server = createServer().listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  const { port } = server.address()
  const project = tempDir('preflight-port-')
  writeFiles(project, { 'web/package.json': '{ "name": "acme-web", "private": true }\n' })
  const { config } = await mergeConfig(project, PLUGIN_ROOT, { stacks: { 'web-e2e': { roots: ['web'], verify: { dev: { run: ['pnpm', 'dev'], ready: /Local:\s+(http\S+)/, port } } } }, tracker: { kind: 'local' } })

  try {
    // When the port check runs, while held and once free
    const portCheck = signOffChecks(config, project).filter(({ label }) => label === 'core (web), verify')
    const held = await runChecks(portCheck)
    await new Promise((resolve) => server.close(resolve))
    const free = await runChecks(portCheck)

    // Then it names the port and its holder while held, and nothing once free
    assert.match(held[0], new RegExp(`^core \\(web\\), verify: port ${port} is already held by pid ${process.pid}\\b.*: stop that server, or set the stack's verify\\.dev\\.port to a free one\\.$`))
    assert.deepEqual(free, [])
  } finally {
    server.close()
  }
})

test('Stryker is asked for only when the branch changes source the mutation sweep would mutate', async () => {
  // Given a react root on a branch that changes only a test, a stylesheet, the package.json and CI, and one that changes source too
  const files = {
    '.claude/skrymer-ai.config.mjs': configOf(`{ stacks: { react: { roots: ['web'] } }, signOff: { gates: ['mutation'] }, tracker: { kind: 'local' } }`),
    'web/package.json': '{ "name": "acme-web", "dependencies": { "react": "^19.0.0" } }\n',
    'web/src/app.ts': 'export const a = 1\n',
    'web/src/app.test.ts': 'test("a", () => {})\n',
    'web/src/app.css': 'a {}\n',
    '.github/workflows/ci.yml': 'on: push\n',
  }
  const noSource = { 'web/src/app.test.ts': 'test("b", () => {})\n', 'web/src/app.css': 'b {}\n', 'web/package.json': '{ "name": "acme-web", "version": "1.0.1", "dependencies": { "react": "^19.0.0" } }\n', '.github/workflows/ci.yml': 'on: pull_request\n' }
  const [elsewhere, mutated] = [gitProject(files, noSource), gitProject(files, { ...noSource, 'web/src/app.ts': 'export const a = 2\n' })]

  // When the sign-off's checks are listed for each
  const listed = await Promise.all([elsewhere, mutated].map(async (project) => packChecks(signOffChecks((await loadConfig(project, PLUGIN_ROOT)).config, project)).filter((label) => label.includes('mutation'))))

  // Then only the branch with source to mutate asks for Stryker
  assert.deepEqual(listed, [[], ['react (web), mutation: pnpm exec stryker --version']])
})

test('gh is asked about the tracker’s host: GH_HOST, else origin’s host, else github.com', async () => {
  // Given a GitHub-tracked project whose origin is on a GitHub Enterprise host, one whose origin is a local path, and GH_HOST set
  const files = { '.claude/skrymer-ai.config.mjs': configOf(`{ stacks: { desktop: { roots: ['desktop'] } } }`), 'desktop/package.json': '{ "name": "acme-desk" }\n' }
  const enterprise = gitProject(files)
  git(enterprise, 'remote', 'set-url', 'origin', 'git@ghe.acme.test:acme/desk.git')
  const local = gitProject(files)

  // When the tracker check is listed for each
  const hostOf = async (project, env = {}) => signOffChecks((await loadConfig(project, PLUGIN_ROOT)).config, project, { issues: ['12'], env }).find(({ label }) => label === 'core, tracker').args
  const hosts = [await hostOf(enterprise), await hostOf(local), await hostOf(local, { GH_HOST: 'gh.example.test' })]

  // Then each asks gh about that host
  assert.deepEqual(hosts, [
    ['auth', 'status', '--hostname', 'ghe.acme.test'],
    ['auth', 'status', '--hostname', 'github.com'],
    ['auth', 'status', '--hostname', 'gh.example.test'],
  ])
})

test('the preflight never fetches: an origin that hangs costs it nothing', async () => {
  // Given a react project whose origin, once fetched, would hang for 20 seconds
  const project = gitProject(
    { '.claude/skrymer-ai.config.mjs': configOf(`{ stacks: { react: { roots: ['web'] } }, signOff: { gates: ['mutation'] }, tracker: { kind: 'local' } }`), 'web/package.json': '{ "name": "acme-web" }\n', 'web/src/app.ts': 'export const a = 1\n' },
    { 'web/src/app.ts': 'export const a = 2\n' }
  )
  git(project, 'remote', 'set-url', 'origin', 'ssh://origin.invalid/acme.git')
  git(project, 'config', 'core.sshCommand', "sh -c 'sleep 20' sh")
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // When the sign-off's checks are listed
  const started = Date.now()
  const checks = signOffChecks(config, project)

  // Then it answers at once, from the refs it has
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`)
  assert.deepEqual(packChecks(checks), ['react (web), mutation: pnpm exec stryker --version'])
})

test('in CI a detached HEAD is no reason to stop, as a CI checkout is one; elsewhere it is', { skip: process.platform !== 'linux' }, () => {
  // Given the desktop project checked out at its commit, detached, as CI checks out a pull request
  const project = desktopProject()
  git(project, 'add', '-A')
  git(project, 'commit', '-qm', 'change')
  git(project, 'checkout', '-q', '--detach')

  // When the preflight runs on a desk, in CI by its CI variable, and with --ci
  const desk = runScript(SCRIPT, project, ['--sign-off'], { ...headless(['xvfb-run']), CI: '' })
  const ci = runScript(SCRIPT, project, ['--sign-off'], { ...headless(['xvfb-run']), CI: 'true' })
  const flagged = runScript(SCRIPT, project, ['--sign-off', '--ci'], { ...headless(['xvfb-run']), CI: '' })

  // Then only the desk run stops, on the detached HEAD
  assert.equal(desk.status, 1)
  assert.match(desk.stdout, /- core, tree: HEAD is detached/)
  assert.deepEqual([ci.status, flagged.status], [0, 0])
})

test('the sign-off’s preflight logs its outcome and the checks that weren’t ready to the issue’s event log, never their lines', { skip: process.platform !== 'linux' }, () => {
  // Given a desktop project on the branch of issue 12, on a Linux box with no display
  const project = desktopProject()
  git(project, 'switch', '-qc', '12-window-title')

  // When the preflight runs without xvfb-run, then with it
  runScript(SCRIPT, project, ['--sign-off'], headless())
  runScript(SCRIPT, project, ['--sign-off'], headless(['xvfb-run']))

  // Then the log holds a stop naming the xvfb check by its label, then a ready with nothing lacking, each with how many checks ran
  const events = readEvents(join(project, '.git', 'skrymer-ai', 'events', '12.jsonl'))
  assert.deepEqual(
    events.map(({ type, by, mode, outcome, lacking, checks }) => [type, by, mode, outcome, lacking, checks]),
    [
      ['preflight', 'preflight', 'sign-off', 'stop', ['desktop (desktop), verify'], 4],
      ['preflight', 'preflight', 'sign-off', 'ready', [], 4],
    ]
  )
  assert.ok(events.every(({ ms }) => Number.isInteger(ms)))
  assert.doesNotMatch(JSON.stringify(events), /xvfb|apt install/)
})

const ISSUE = '# Orders\n\n## Acceptance criteria\n\n- [ ] The orders are listed\n'

/** The states warning for [issue] in a project on a [kind] tracker that holds an issue file with [text]. */
const statesIn = (text, { kind = 'local', issue = 'issue.md' } = {}) => {
  const dir = tempDir('preflight-states-')
  writeFiles(dir, { 'issue.md': text, 'docs/other.md': 'x\n' })
  return statesWarning({ tracker: { kind } }, dir, issue)
}

test('an issue whose States line is missing, empty or left as the template wrote it is warned of, naming the issue and the reference', () => {
  // Given an issue with no line, one with an empty line, one with the template's, and one that only speaks of states
  const texts = [ISSUE, `${ISSUE}\n**States:**\n\nMore.\n`, `${ISSUE}\n**States:** \n`, `${ISSUE}\n**States:** <the states the criteria settle>\n`, `${ISSUE}\n**States:** TBD\n`, `${ISSUE}\n**States:** todo\n`, `${ISSUE}\n**States:** TBC\n`, `${ISSUE}\n**States:** To be decided.\n`, `${ISSUE}\n**States:** pending\n`, `${ISSUE}\n**States:** ?\n`, `${ISSUE}\n**States:** -\n`, `${ISSUE}\n**States:**\n\n## Blocked by\n\n- none\n`, `${ISSUE}\nThe United States: a market.\n`]
  for (const text of texts) {
    // When the preflight reads it
    const warning = statesIn(text)

    // Then it is warned of
    assert.match(warning ?? '', /^the issue "issue\.md" has no filled-in \*\*States:\*\* line.*reference\/states\.md\)/, text)
  }
})

test('an issue whose States line is filled in, in any Markdown an issue writes it in, is not warned of', () => {
  // Given the line in each form, and one saying there are none
  for (const line of ['**States:** loading, empty.', '**States**: loading', '__States:__ loading', 'States: loading', 'states: loading', '- **States:** empty.', '- [x] **States:** empty.', '- [X] **States:** empty.', '- [ ] **States:** empty.', '* **States:** empty.', '+ **States:** empty.', '\t**States:** empty.', '**States:**\tempty.', '**States__: empty', '**States:**\n- loading', '**States:**\n\n* loading', '> **States:** empty.', '  **States:** empty.', '**States:** none, no screen, endpoint or job changes.', '**States:** `loading`', '**States:** "none, no screen, endpoint or job changes."', '**States:** *none*', '**States:** **loading**, empty', '**States:** (none) nothing shows', '**States:** [loading](x)', '**States:** ✅ loading', '**States:**\n\n- **Loading:** a skeleton', '**States:**\n- [ ] Loading: a skeleton', '**States:**\n1. Loading', '**States:**\nloading, empty', '**States:** pending, refused', '1. **States:** loading', '**States:** loading; an unconfirmed order shows a badge.']) {
    // When the preflight reads the issue
    const warning = statesIn(`${ISSUE}\n${line}\r\n`)

    // Then nothing is warned of
    assert.equal(warning, null, line)
  }
})

test('an issue that can’t be read is said to be unchecked, and never breaks the preflight', () => {
  // Given a local tracker, and issues named by a number, a folder, an empty string and a file that isn't there
  for (const [issue, name] of [['12', 'issue #12'], ['docs', 'the issue "docs"'], ['', 'the issue ""'], ['gone.md', 'the issue "gone.md"']]) {
    // When the preflight reads each
    const warning = statesIn(ISSUE, { issue })

    // Then it says so, naming it
    assert.ok(warning.startsWith(`${name} could not be read, so whether it settles its states was not checked.`), warning)
  }
})

test('an issue whose path can’t be looked up or read is said to be unchecked too', { skip: process.getuid?.() === 0 }, () => {
  // Given a title passed for a number, a link to itself, a file nobody may read, and one in a folder nobody may search
  const dir = tempDir('preflight-states-')
  writeFiles(dir, { 'locked.md': ISSUE, 'closed/issue.md': ISSUE })
  symlinkSync('loop.md', join(dir, 'loop.md'))
  chmodSync(join(dir, 'locked.md'), 0o000)
  chmodSync(join(dir, 'closed'), 0o000)
  try {
    for (const issue of ['a'.repeat(300), 'loop.md', 'locked.md', 'closed/issue.md']) {
      // When the preflight reads each
      const warning = statesWarning({ tracker: { kind: 'local' } }, dir, issue)

      // Then it says so rather than breaking
      assert.match(warning, /could not be read, so whether it settles its states was not checked\. Pass a GitHub issue's number, or the path/)
    }
  } finally {
    chmodSync(join(dir, 'closed'), 0o700)
  }
})

test('states that were only proposed are warned of, however the line words it', () => {
  // Given an issue whose States line says nobody confirmed its proposals
  for (const line of ['loading, empty. Proposed, not yet confirmed.', 'loading, empty. proposed, NOT confirmed yet', 'loading. Proposed, not\nyet confirmed.', 'loading (unconfirmed)', '\n\n- Loading: a skeleton\n- Empty: none\n\nProposed, not yet confirmed.']) {
    // When the preflight reads it
    const warning = statesIn(`${ISSUE}\n**States:** ${line}\n`)

    // Then the user is asked to check them at review, and told how to clear the warning
    assert.match(warning ?? '', /^the issue "issue\.md" has states that were proposed and that nobody confirmed.*take "not yet confirmed" off its \*\*States:\*\* line/, line)
  }
})

test('states the user confirmed are not warned of, though the issue says elsewhere that something is not confirmed', () => {
  // Given a later comment whose line stands in for a proposed one, and an issue that has the words in another paragraph
  const proposed = `${ISSUE}\n**States:** loading. Proposed, not yet confirmed.\n`
  for (const text of [`${proposed}\n**States:** loading, empty.\n`, `${ISSUE}\nThe price is not yet confirmed.\n\n**States:** loading.\n\nThe name is unconfirmed.\n`]) {
    // When the preflight reads it
    // Then nothing is warned of
    assert.equal(statesIn(text), null, text)
  }
})

test('the last States line stands, filled in or not, and a sentence that begins with the word is none beside it', () => {
  // Given a settled line reopened by a comment, and proposals followed by a comment that only starts with the word
  const reopened = `${ISSUE}\n**States:** loading.\n\n**States:** TBD\n`
  const remark = `${ISSUE}\n**States:** loading. Proposed, not yet confirmed.\nstates: I agree we should think about these\n`

  // When the preflight reads each
  // Then the first is unsettled and the second still unconfirmed
  assert.match(statesIn(reopened) ?? '', /has no filled-in/)
  assert.match(statesIn(remark) ?? '', /nobody confirmed/)
})

test('each issue a change delivers is checked, once, and a change with none is not warned of', () => {
  // Given a change that delivers two issues with no line, one of them named twice
  const file = githubPreflight(`echo 'The orders'`, '12', 'README.md', '#12')

  // When the preflight runs for them
  // Then each is warned of once
  assert.equal(file.status, 0, file.out)
  assert.deepEqual([...file.stdout.matchAll(/^warning: (issue #12|the issue "README\.md")/gm)].map(([, name]) => name), ['issue #12', 'the issue "README.md"'])
})

test('an issue with megabytes of comments is still read', () => {
  // Given a gh that prints 2 MB, then the line
  // When the preflight runs
  const { status, stdout } = githubPreflight(`head -c 2000000 /dev/zero | tr '\\0' x; printf '\\n**States:** empty.\\n'`)

  // Then the line is found
  assert.equal(status, 0, stdout)
  assert.doesNotMatch(stdout, /warning/)
})

test('a line of a hundred thousand signs is read at once', () => {
  // Given an issue whose lines hold only Markdown signs
  const text = `${'*'.repeat(100_000)}\n`.repeat(20)

  // When the preflight reads it
  const started = Date.now()
  statesIn(text)

  // Then it takes no time to speak of
  assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`)
})

test('a local tracker’s number is never asked of gh', () => {
  // Given a gh on the PATH that would answer, and a local tracker
  const path = pathWith(['gh'], { isolated: true })
  writeFileSync(join(path, 'gh'), `#!/bin/sh\necho '**States:** empty.'\n`)
  chmodSync(join(path, 'gh'), 0o755)
  const before = process.env.PATH
  process.env.PATH = path
  try {
    // When the preflight reads issue 12
    // Then it is said to be unchecked
    assert.match(statesIn(ISSUE, { issue: '12' }), /could not be read/)
  } finally {
    process.env.PATH = before
  }
})

/** The sign-off's preflight for [issue] in a GitHub-tracked project, with a gh that is signed in and runs [view] for `gh issue view`. */
function githubPreflight(view, ...issues) {
  const project = gitProject({ '.claude/skrymer-ai.config.mjs': configOf(`{ signOff: { gates: ['code-review'] } }`), 'README.md': 'The orders\n', 'issue.md': 'The orders\n\n**States:** empty.\n', 12: 'The orders\n\n**States:** empty.\n', '12.d/x': 'x\n' }, { 'a.md': 'a\n' })
  const path = pathWith(['gh'], { isolated: true })
  writeFileSync(join(path, 'gh'), `#!/bin/sh\ncase "$*" in\n  'issue view 12 --json body,comments --jq [.body, .comments[].body] | join("\n\n")') ${view} ;;\n  'issue view 12 --json body --jq .body') echo 'The orders' ;;\n  "auth status "*) echo asked >> "${join(path, 'auth')}" ;;\n  *) exit 9 ;;\nesac\n`)
  chmodSync(join(path, 'gh'), 0o755)
  return { ...runScript(SCRIPT, project, ['--sign-off', ...(issues.length ? issues : ['12']).flatMap((issue) => ['--issue', issue])], { PATH: path, CI: '' }), askedAuth: existsSync(join(path, 'auth')) }
}

test('the warning follows a ready preflight, reads the issue and its comments from GitHub, and never stops the sign-off', () => {
  // Given a gh that prints an issue with no States line, then one with it in a comment, then one that fails
  // When the preflight runs for each
  const [unsettled, settled, failed] = [`echo 'The orders'`, `printf 'The orders\\n**States:** empty.\\n'`, 'exit 1'].map((view) => githubPreflight(view))

  // Then all are ready, the first is warned of, the second isn't, and the third is said to be unchecked
  assert.deepEqual([unsettled.status, settled.status, failed.status], [0, 0, 0], unsettled.out + settled.out + failed.out)
  assert.match(unsettled.stdout, /^preflight: ready[^\n]*\nwarning: issue #12 has no filled-in/)
  assert.doesNotMatch(settled.stdout, /warning/)
  assert.match(failed.stdout, /^preflight: ready[^\n]*\nwarning: issue #12 could not be read/)
})

test('a sign-off with no issue on GitHub is warned when gh can’t publish its decisions, and still runs', () => {
  // Given a project on GitHub, one on a local tracker, and a gh that isn't signed in
  const [github, local] = ['github', 'local'].map((kind) => {
    const dir = gitProject({ '.claude/skrymer-ai.config.mjs': configOf(`{ tracker: { kind: '${kind}' }, signOff: { gates: ['code-review'] } }`) }, { 'a.md': 'a\n' })
    const path = pathWith(['gh'], { isolated: true })
    writeFileSync(join(path, 'gh'), '#!/bin/sh\nexit 1\n')
    chmodSync(join(path, 'gh'), 0o755)
    return runScript(SCRIPT, dir, ['--sign-off'], { PATH: path, CI: '' })
  })

  // When each preflight runs
  // Then both are ready, and only the first is warned
  assert.deepEqual([github.status, local.status], [0, 0], github.out + local.out)
  assert.match(github.stdout, /^preflight: ready[^\n]*\nwarning: core, tracker: `gh auth status \S+ \S+` failed, so the sign-off can't publish a decision it takes[^\n]*sets tracker\.kind to "local"\.\n$/)
  assert.doesNotMatch(local.stdout, /warning/)
})

test('a number is GitHub’s issue though a file has that name, and `#12` is 12', () => {
  // Given a GitHub-tracked project with a file named 12 that has the line, and an issue #12 without it
  for (const issue of ['12', '#12']) {
    // When the preflight runs for it
    const { status, stdout, askedAuth } = githubPreflight(`echo 'The orders'`, issue)

    // Then the issue is read, not the file
    assert.deepEqual([status, askedAuth], [0, true], stdout)
    assert.match(stdout, /warning: issue #12 has no filled-in/)
  }
})

test('an issue kept as a file is read from it on any tracker, never through gh; a folder of that name is no issue', () => {
  // Given a GitHub-tracked project whose issue file has the line, and a folder
  // When the preflight runs for the file, then for the folder
  const [file, folder] = ['issue.md', '12.d'].map((issue) => githubPreflight('exit 1', issue))

  // Then the file is read, gh asked only whether it is signed in, to publish decisions, and the folder is asked of gh and said to be unchecked
  assert.deepEqual([file.status, file.askedAuth, folder.status, folder.askedAuth], [0, true, 0, true], file.out + folder.out)
  assert.doesNotMatch(file.stdout, /warning/)
  assert.match(folder.stdout, /warning: the issue "12\.d" could not be read/)
})

test('a small change is asked only for what its short sign-off runs, unless the full one is asked for', () => {
  // Given a change of one line in a React app without Stryker
  const dir = gitProject(
    { '.claude/skrymer-ai.config.mjs': `export default { stacks: { react: { roots: ['web'], check: [['true']] } }, signOff: { gates: ['code-review', 'mutation'] }, tracker: { kind: 'local' } }\n`, 'web/package.json': '{ "name": "acme-web", "dependencies": { "react": "^19.0.0" } }\n', 'web/src/app.ts': 'export const a = 1\n' },
    { 'web/src/app.ts': 'export const a = 2\n' }
  )
  const preflight = (...args) => runScript(SCRIPT, dir, ['--sign-off', ...args]).out

  // When the preflight runs for each
  const [small, full] = [preflight(), preflight('--full')]

  // Then only the full one asks for the engine
  assert.match(small, /\(gates: code-review[;)]/)
  assert.doesNotMatch(small, /mutation/)
  assert.match(full, /react \(web\), mutation: /)
})

/** A web project on a feature branch that changed [lines] lines, its issue holding [criteria]. */
const markedProject = (criteria, lines = 1) =>
  gitProject(
    { '.claude/skrymer-ai.config.mjs': configOf(`{ stacks: { react: { roots: ['web'] } }, signOff: { gates: ['simplify', 'code-review'] }, tracker: { kind: 'local' } }`), 'web/package.json': '{}\n', 'docs/issues/12-cart.md': `## Acceptance criteria\n\n${criteria}\n\n**States:** none.\n` },
    { 'web/src/cart.ts': 'export {}\n'.repeat(lines) }
  )
const signOffOf = (dir) => runScript(SCRIPT, dir, ['--sign-off', '--issue', 'docs/issues/12-cart.md'], { SKRYMER_AI_JSCPD: 'true', CI: '' }).stdout

test('a word close to a level in a mark’s place stops the preflight, naming the line and the two levels', () => {
  // Given an issue with a criterion marked critical, beside a link and a name in brackets
  const dir = markedProject('- [ ] [critical] A row is added once\n- [ ] [Settings] opens\n- [ ] [high](https://acme.test) links')

  // When the preflight runs
  const said = signOffOf(dir)

  // Then only that line is named, with what to write
  assert.match(said, /^- core, marks: the issue "docs\/issues\/12-cart\.md" marks a criterion with a word that is no level: "- \[ \] \[critical\] A row is added once"\. There are two, \[important\] and \[low\], and one with neither is normal\. If the word is the criterion's own, put another before it, or take its brackets away\.$/m)
  assert.equal(said.match(/core, marks/g).length, 1)
})

test('the preflight checks the gates the marks leave: a long change’s with only low criteria are a small one’s', () => {
  // Given a change of 200 lines with a low criterion, and with a normal one
  const [low, normal] = ['- [ ] [low] It is blue', '- [ ] It is blue'].map((criteria) => signOffOf(markedProject(criteria, 200)))

  // When each preflight has run
  // Then only the first leaves simplify out
  assert.match(low, /\(gates: code-review[;)]/)
  assert.match(normal, /\(gates: simplify, code-review[;)]/)
})
