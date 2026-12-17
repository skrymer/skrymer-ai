import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, readFileSync, rmSync, utimesSync } from 'node:fs'
import { GIT_ENV, git, writeFiles } from '../../core/scripts/git-fixture.mjs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { tempDir } from '../../core/scripts/temp-dir.mjs'

const SCRIPTS = dirname(fileURLToPath(import.meta.url))
const CORE = join(SCRIPTS, '..', '..', 'core')
const BRIEFS = join('skills', 'feature-sign-off', 'briefs')

/** Runs the entrypoint at [script] in a fresh directory with [args]. */
function verify(script, ...args) {
  const run = spawnSync('node', [script, ...args], { cwd: tempDir('verify-cwd-'), encoding: 'utf8' })
  return { status: run.status, out: run.stdout + run.stderr }
}

/**
 * A plugin cache: `<marketplace>/web-e2e/<pack>/` holding this pack's scripts, and core at each
 * of [cores], oldest first, as `<marketplace>/core/<version>/`.
 */
function cache(pack, cores) {
  const marketplace = tempDir('verify-cache-')
  cpSync(SCRIPTS, join(marketplace, 'web-e2e', pack, 'scripts'), { recursive: true })
  mkdirSync(join(marketplace, 'core'))
  cores.forEach((version, i) => {
    cpSync(join(CORE, 'scripts'), join(marketplace, 'core', version, 'scripts'), { recursive: true })
    cpSync(join(CORE, BRIEFS), join(marketplace, 'core', version, BRIEFS), { recursive: true })
    const when = new Date(Date.now() - (cores.length - i) * 60_000)
    utimesSync(join(marketplace, 'core', version), when, when)
  })
  return join(marketplace, 'web-e2e', pack, 'scripts', 'verify.mjs')
}

test("in place, each command runs core's verify script of that name with its arguments", () => {
  // Given this repo, where core sits beside the pack
  const script = join(SCRIPTS, 'verify.mjs')

  // When the results script is asked for something it doesn't take
  const { status, out } = verify(script, 'result', 'nonsense')

  // Then core's own script answered, outside a git repo, with its exit status
  assert.equal(status, 1)
  assert.match(out, /^STOP: git rev-parse|^STOP: the project has no skrymer-ai config/m)
})

test('the browser command runs the pack’s own browser script', () => {
  // Given this repo
  const script = join(SCRIPTS, 'verify.mjs')

  // When the browser is asked for something it doesn't take
  const { out } = verify(script, 'browser', 'nonsense')

  // Then the browser script's usage answers
  assert.match(out, /usage: verify-browser\.mjs open/)
})

test("in the plugin cache, it runs core's scripts at the pack's version", () => {
  // Given a cache holding core at the pack's version and, without a stack script, at a newer one
  const script = cache('abc123', ['abc123', 'def456'])
  rmSync(join(dirname(script), '..', '..', '..', 'core', 'def456', 'scripts', 'verify-stack.mjs'))

  // When the stack script is run with no command
  const { out } = verify(script, 'stack')

  // Then core answered, from the matching version
  assert.match(out, /usage: verify-stack\.mjs up/)
})

test('in the plugin cache, a core at the pack\'s version that lacks a module the pack uses is passed over', () => {
  // Given a cache whose core at the pack's version is a stale copy without the playwright-cli module, and a newer one with it
  const script = cache('abc123', ['abc123', 'def456'])
  rmSync(join(dirname(script), '..', '..', '..', 'core', 'abc123', 'scripts', 'playwright-cli.mjs'))

  // When the browser script, which drives through that module, is run outside a project
  const { out } = verify(script, 'browser', 'layout', 'desktop')

  // Then the newer core answered, rather than the module going missing
  assert.doesNotMatch(out, /ERR_MODULE_NOT_FOUND|Cannot find module/)
  assert.match(out, /^STOP: /m)
})

test('in the plugin cache, a core at the pack\'s version without the break-it tester\'s brief template is passed over', () => {
  // Given a cache whose core at the pack's version predates the tester's template, and a newer one with it
  const script = cache('abc123', ['abc123', 'def456'])
  rmSync(join(dirname(script), '..', '..', '..', 'core', 'abc123', BRIEFS, 'break-it-tester.txt'))

  // When the tester's brief is rendered with no slots
  const { out } = verify(script, 'brief', 'break-it-tester')

  // Then the newer core answered, asking for the slots, rather than finding no template
  assert.doesNotMatch(out, /no brief template/)
  assert.match(out, /^STOP: the break-it-tester brief needs every slot filled/m)
})

test('in the plugin cache without core at its version, it runs the newest core installed', () => {
  // Given a cache holding two cores at other versions, the older one without a stack script
  const script = cache('abc123', ['old111', 'new222'])
  rmSync(join(dirname(script), '..', '..', '..', 'core', 'old111', 'scripts', 'verify-stack.mjs'))

  // When the stack script is run with no command
  const { out } = verify(script, 'stack')

  // Then the newer core answered
  assert.match(out, /usage: verify-stack\.mjs up/)
})

test('with no core installed it stops and says so', () => {
  // Given a cache holding the pack alone
  const script = cache('abc123', [])

  // When the results script is run
  const { status, out } = verify(script, 'result', 'check', '8')

  // Then it stops, naming what is missing
  assert.equal(status, 1)
  assert.match(out, /^STOP: core is not installed beside web-e2e/m)
})

test('an unknown command stops with the usage', () => {
  // Given this repo
  const script = join(SCRIPTS, 'verify.mjs')

  // When it is run with a command it has not got
  const { status, out } = verify(script, 'deploy')

  // Then it names the commands it has
  assert.equal(status, 1)
  assert.match(out, /^STOP: usage: verify\.mjs stack\|api\|result\|browser\|brief <arguments…>/m)
})

test("the brief command runs core's brief renderer, which the break-it tester's brief comes from", () => {
  // Given this repo
  const script = join(SCRIPTS, 'verify.mjs')

  // When the brief command is run without an agent
  const { status, out } = verify(script, 'brief')

  // Then core's renderer answers with its usage and exit status
  assert.equal(status, 1)
  assert.match(out, /^STOP: usage: brief\.mjs <agent>/m)
})

test('result stamps the walk as the web-e2e pack\'s, so it records at the web-e2e targets alone', () => {
  // Given a web app beside a desktop shell, in a git repo
  const dir = tempDir('verify-walk-')
  writeFiles(dir, { '.claude/skrymer-ai.config.mjs': "export default { stacks: { desktop: { roots: ['desktop'] }, 'web-e2e': { roots: ['admin-web'] } } }\n", 'desktop/electron.vite.config.ts': '', 'admin-web/index.html': '' })
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'base')

  // When the entrypoint stamps head for issue 4
  const run = spawnSync('node', [join(SCRIPTS, 'verify.mjs'), 'result', 'head', '4'], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } })

  // Then the head names the web-e2e walk alone
  assert.equal(run.status, 0, run.stdout + run.stderr)
  assert.equal(readFileSync(join(dir, '.git', 'skrymer-ai', 'verify', '4', 'walks'), 'utf8'), 'web-e2e\n')
})
