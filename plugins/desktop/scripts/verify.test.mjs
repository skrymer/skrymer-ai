import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { GIT_ENV, git, writeFiles } from '../../core/scripts/git-fixture.mjs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../../core/scripts/temp-dir.mjs'
import { coreDir, coreScript } from './core.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'verify.mjs')

/** Runs the entrypoint in a fresh directory with [args]. */
function verify(...args) {
  const run = spawnSync('node', [SCRIPT, ...args], { cwd: tempDir('desktop-verify-cwd-'), encoding: 'utf8' })
  return { status: run.status, out: run.stdout + run.stderr }
}

test("result runs core's results script, which answers outside a project", () => {
  // Given this repo, where core sits beside the pack
  // When the results script is asked for something
  const { status, out } = verify('result', 'nonsense')

  // Then core's own script answered, with its exit status
  assert.equal(status, 1)
  assert.match(out, /^STOP: git rev-parse|^STOP: the project has no skrymer-ai config/m)
})

test("app runs the pack's own app script", () => {
  // Given this repo
  // When the app script is asked for something it doesn't take
  const { out } = verify('app')

  // Then the app script's usage answers
  assert.match(out, /usage: verify-app\.mjs open|STOP: git rev-parse/)
})

test('anything else names the commands it takes', () => {
  // Given this repo
  // When the entrypoint is asked for a stack, which a desktop app doesn't have
  const { status, out } = verify('stack', 'up')

  // Then it stops, naming result, app and brief
  assert.equal(status, 1)
  assert.match(out, /^STOP: usage: verify\.mjs result\|app\|brief/m)
})

test("the brief command runs core's brief renderer, which the break-it tester's brief comes from", () => {
  // Given this repo
  // When the brief command is run without an agent
  const { status, out } = verify('brief')

  // Then core's renderer answers with its usage and exit status
  assert.equal(status, 1)
  assert.match(out, /^STOP: usage: brief\.mjs <agent>/m)
})

test('result stamps the walk as the desktop pack\'s, so it records at the desktop targets', () => {
  // Given a desktop project in a git repo, with a separate web app beside it
  const dir = tempDir('desktop-verify-walk-')
  writeFiles(dir, { '.claude/skrymer-ai.config.mjs': "export default { stacks: { desktop: { roots: ['desktop'] }, 'web-e2e': { roots: ['admin-web'] } } }\n", 'desktop/electron.vite.config.ts': '', 'admin-web/index.html': '' })
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'base')

  // When the entrypoint stamps head for issue 4
  const run = spawnSync('node', [SCRIPT, 'result', 'head', '4'], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } })

  // Then the head names the desktop walk
  assert.equal(run.status, 0, run.stdout + run.stderr)
  assert.equal(readFileSync(join(dir, '.git', 'skrymer-ai', 'verify', '4', 'walks'), 'utf8'), 'desktop\n')
})

test('the core locator is the same file in every pack with a verify, as it cannot live in core', () => {
  // Given the desktop and web-e2e packs' locators
  const here = join(dirname(SCRIPT), 'core.mjs')
  const webE2e = join(dirname(SCRIPT), '..', '..', 'web-e2e', 'scripts', 'core.mjs')

  // When they are compared
  // Then they are byte for byte the same
  assert.equal(readFileSync(here, 'utf8'), readFileSync(webE2e, 'utf8'))
})

/** A core in the plugin cache under [cache] at [version], with each module the locator asks for, whose verify-common is [verifyCommon]. */
function cachedCore(cache, version, verifyCommon) {
  const modules = ['playwright-cli.mjs', 'layout-check.js', 'verify-result.mjs', 'verify-stack.mjs', 'verify-api.mjs', 'brief.mjs', 'events.mjs', 'session-ledger.mjs']
  writeFiles(join(cache, 'core', version), {
    ...Object.fromEntries(modules.map((module) => [join('scripts', module), ''])),
    'scripts/verify-common.mjs': verifyCommon,
    'skills/feature-sign-off/briefs/break-it-tester.txt': '',
  })
  return join(cache, 'core', version)
}

/** A verify-common that has every export the pack calls, less [lacking]. */
const verifyCommonWithout = (lacking) => ['startTimeOf', 'writeFileAtomic', 'removeAtomicTemps', 'groupLives'].filter((name) => name !== lacking).map((name) => `export function ${name}() {}\n`).join('')

for (const lacking of ['writeFileAtomic', 'removeAtomicTemps', 'groupLives']) {
  test(`the core locator passes over a cached core whose verify-common lacks ${lacking}, and alone it says to update core`, () => {
    // Given a pack in the plugin cache and a core at its version from before the export
    const cache = tempDir('desktop-core-cache-')
    writeFiles(cache, { 'desktop/1.2.0/.keep': '' })
    cachedCore(cache, '1.2.0', verifyCommonWithout(lacking))
    const pack = join(cache, 'desktop', '1.2.0')

    // When the pack asks for a core script, and looks for core once an older-numbered one that has every export is there too
    assert.throws(() => coreScript('verify-common.mjs', pack), /core 1\.2\.0 is installed but older than desktop needs: update the core plugin/)
    const current = cachedCore(cache, '1.1.0', verifyCommonWithout(null))

    // Then it stopped the first time, and takes the core that has every export it calls the second
    assert.equal(coreDir(pack), current)
  })
}

test('the core locator takes a core whose verify-common exports what the pack calls from an export list', () => {
  // Given a pack in the plugin cache and a core at its version that exports through an export list
  const cache = tempDir('desktop-core-list-')
  writeFiles(cache, { 'desktop/1.2.0/.keep': '' })
  const core = cachedCore(cache, '1.2.0', 'function writeFileAtomic() {}\nconst removeAtomicTemps = () => {}\nfunction groupLives() {}\nexport {\n  groupLives,\n  writeFileAtomic,\n  removeAtomicTemps as removeAtomicTemps,\n}\n')

  // When the pack looks for core
  // Then it takes it
  assert.equal(coreDir(join(cache, 'desktop', '1.2.0')), core)
})

test('a pack beside only a core older than it needs says to update core, not to install it', () => {
  // Given a pack in the plugin cache and only a core at 1.1.0, from before writeFileAtomic
  const cache = tempDir('desktop-core-stale-')
  writeFiles(cache, { 'desktop/1.2.0/.keep': '' })
  cachedCore(cache, '1.1.0', 'export function startTimeOf() {}\n')

  // When the pack asks for a core script
  // Then it stops, naming the installed core's version and the fix
  assert.throws(() => coreScript('verify-common.mjs', join(cache, 'desktop', '1.2.0')), /core 1\.1\.0 is installed but older than desktop needs: update the core plugin/)
})
