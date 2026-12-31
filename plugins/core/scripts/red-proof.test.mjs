import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { git, gitProject, runScript } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'
import { isRecorded } from './red-log.mjs'
import { PNPM_MAJOR } from './toolchains.mjs'

/** Both ways on for a LEDGER row, whether its test's name or its mutation is wrong. */
const LEDGER_NEXT =
  "A LEDGER row is the ledger's error to correct. Before the second round is judged, that round's ledger corrects it: run it with the next --label, and prove its rows. Once that round has been judged, no ledger runs again: row it under Resolutions as a finding of this ledger, prove its test with red-proof.mjs <label>, by a name the runner takes and a mutation that applies, for that row's FIXED cell, and write MISSING → <that row's id> in the Ledger table."

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'red-proof.mjs')

const CART = 'export const total = (a, b) => a + b\n'

/** A project with a react root whose one-test command is Node's runner, holding a cart and its test. */
function project() {
  const dir = gitProject({
    '.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['node', '--test', '--test-reporter=junit', '--test-reporter-destination={report}', '--test-name-pattern', '{test}'] } } }\n",
    'web/cart.mjs': CART,
    'web/cart.test.mjs': "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { total } from './cart.mjs'\n\ntest('a cart adds two prices', () => assert.equal(total(1, 2), 3))\n",
  })
  return realpathSync(dir)
}

const log = (dir, label) => join(dir, '.git', 'skrymer-ai', 'red', `${label}.log`)

test('a test that fails against the mutant on a copy is recorded as the red, and the source is left alone', () => {
  // Given a cart whose sum a test pins
  const dir = project()

  // When the sum is mutated to a difference and the test is run against it
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-1', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'a cart adds two prices'])

  // Then the red is recorded with the FIXED cell that cites it, and the source is unchanged
  assert.equal(status, 0, stdout)
  assert.equal(stdout, `red: "a cart adds two prices" fails against the mutant.\nFIXED: a cart adds two prices — red ${log(dir, 'CR-1')}\n`)
  const recorded = readFileSync(log(dir, 'CR-1'), 'utf8')
  assert.match(recorded, new RegExp(`^HEAD: ${git(dir, 'rev-parse', 'HEAD')}\\n`))
  assert.match(recorded, /\nmutation: web\/cart\.mjs: "a \+ b" → "a - b"\n/)
  assert.match(recorded, /\n\$ node --test --test-reporter=junit --test-reporter-destination=\S+ --test-name-pattern a cart adds two prices\n/)
  assert.match(recorded, /\nexit: 1\nred: a cart adds two prices\n$/)
  assert.equal(isRecorded(log(dir, 'CR-1')), true)
  assert.equal(readFileSync(join(dir, 'web', 'cart.mjs'), 'utf8'), CART)
  assert.equal(git(dir, 'status', '--short'), '')
})

test('a test that still passes with the mutation applied is no red, and the run fails', () => {
  // Given a cart whose test doesn't reach a third argument
  const dir = project()

  // When a mutation the test can't see is applied
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-2', '--file', 'web/cart.mjs', '--find', '(a, b)', '--replace', '(a, b, c)', '--test', 'a cart adds two prices'])

  // Then it fails, saying the test doesn't pin the fix, and the log shows the pass
  assert.equal(status, 1)
  assert.equal(stdout, `STOP: "a cart adds two prices" passes with the mutation applied, so it doesn't pin the fix. Log: ${log(dir, 'CR-2')}\n`)
  assert.match(readFileSync(log(dir, 'CR-2'), 'utf8'), /\nexit: 0\n$/)
})

test('a mutation whose text is not in the file exactly once stops before anything runs', () => {
  // Given a cart
  const dir = project()

  // When the text to replace is absent
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-3', '--file', 'web/cart.mjs', '--find', 'a * b', '--replace', 'a / b', '--test', 'a cart adds two prices'])

  // Then it stops naming the problem, and records nothing
  assert.deepEqual([status, stdout], [1, 'STOP: "a * b" is in web/cart.mjs 0 times; a mutation replaces text that is there exactly once.\n'])
  assert.equal(existsSync(log(dir, 'CR-3')), false)
})

test('a test command that fails before the mutation is no red, as when the runner is not installed', () => {
  // Given a project whose one-test command is a runner that is not there
  const dir = realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['node', 'no-such-runner.mjs', '{test}'] } } }\n",
      'web/cart.mjs': CART,
    })
  )

  // When a mutation is proved against it
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-4', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'a cart adds two prices'])

  // Then it stops before the mutation, saying the test must pass first, and the log shows the failing run
  assert.equal(status, 1)
  assert.equal(stdout, `STOP: "a cart adds two prices" fails without the mutation, so its failure with it proves nothing. A dependency the branch added that the project hasn't installed fails it too. Log: ${log(dir, 'CR-4')}\n`)
  assert.doesNotMatch(readFileSync(log(dir, 'CR-4'), 'utf8'), /\nmutation: /)
})

test('{testPattern} stands for the name as a regex matching it exactly', () => {
  // Given a project whose runner takes a name pattern, and a test named with regex characters beside a longer one
  const dir = realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['node', '--test', '--test-name-pattern', '{testPattern}'] } } }\n",
      'web/cart.mjs': CART,
      'web/cart.test.mjs':
        "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { total } from './cart.mjs'\n\n" +
        "test('a cart totals (2 items)', () => assert.equal(total(1, 2), 3))\ntest('a cart totals (2 items) with tax', () => assert.ok(true))\n",
    })
  )

  // When the sum is mutated and that test is run against it
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-5', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'a cart totals (2 items)'])

  // Then the escaped, anchored pattern runs that test, which fails, and not the longer one
  assert.equal(status, 0, stdout)
  const recorded = readFileSync(log(dir, 'CR-5'), 'utf8')
  assert.match(recorded, /\$ node --test --test-name-pattern \^a cart totals \\\(2 items\\\)\$\n/)
  assert.doesNotMatch(recorded, /with tax/)
})

test('{testPattern} lets a " > " between a describe block and its test match a runner that joins them with a space', () => {
  // Given a runner that joins a describe block and its test with a space, as Node and older Vitest do
  const dir = realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['node', '--test', '--test-reporter=junit', '--test-reporter-destination={report}', '--test-name-pattern', '{testPattern}'] } } }\n",
      'web/cart.mjs': CART,
      'web/cart.test.mjs':
        "import { describe, test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { total } from './cart.mjs'\n\n" +
        "describe('a cart', () => { test('adds two prices', () => assert.equal(total(1, 2), 3)) })\n",
    })
  )

  // When the test is named as Vitest 5 names it, its describe block and the test joined by " > "
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-41', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'a cart > adds two prices'])

  // Then the pattern runs it, and its red is recorded
  assert.equal(status, 0, stdout)
  assert.match(stdout, /^FIXED: a cart > adds two prices — red /m)
})

test('a replacement holding $ patterns is written as given, not expanded', () => {
  // Given a cart whose test doesn't reach a defaulted third argument
  const dir = project()

  // When the mutation adds a default holding $', which String.replace would expand into the rest of the file
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-6', '--file', 'web/cart.mjs', '--find', '(a, b)', '--replace', `(a, b, c = "$'")`, '--test', 'a cart adds two prices'])

  // Then the copy compiles, the test passes against it, and the run says it doesn't pin the fix
  assert.equal(status, 1)
  assert.match(stdout, /passes with the mutation applied/)
})

test('a test name ending in $ keeps its end anchor, so a longer name is not run with it', () => {
  // Given a cart with a test named with a trailing $ beside a longer one the mutation breaks
  const dir = realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['node', '--test', '--test-name-pattern', '{testPattern}'] } } }\n",
      'web/cart.mjs': CART,
      'web/cart.test.mjs':
        "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { total } from './cart.mjs'\n\n" +
        "test('a cart costs $', () => assert.ok(true))\ntest('a cart costs $ in total', () => assert.equal(total(1, 2), 3))\n",
    })
  )

  // When the sum is mutated and the shorter name is proved against it
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-7', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'a cart costs $'])

  // Then only that test runs, it passes, and no red is recorded
  assert.equal(status, 1)
  assert.match(stdout, /passes with the mutation applied/)
})

test('a test command that cannot start says so, rather than that the test fails', () => {
  // Given a project whose one-test command names a program that isn't installed
  const dir = realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['acme-no-such-runner', '{test}'] } } }\n",
      'web/cart.mjs': CART,
    })
  )

  // When a mutation is proved against it
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-8', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'a cart adds two prices'])

  // Then it stops saying the command could not start
  assert.equal(status, 1)
  assert.match(stdout, /^STOP: the test command could not start \(spawnSync acme-no-such-runner ENOENT\)/)
})

test('a mutation that stops the module loading is no red: the named test never ran', () => {
  // Given a cart whose test reports to JUnit
  const dir = project()

  // When the mutation leaves the module unparseable
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-9', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a +', '--test', 'a cart adds two prices'])

  // Then it stops, saying the test never ran against the mutant
  assert.equal(status, 1, stdout)
  assert.match(stdout, /^STOP: "a cart adds two prices" never ran against the mutant: the run failed before it \(a compile error or a test file that didn't load\), so it proves nothing\./)
})

test('a test name that matches no test stops before the mutation', () => {
  // Given a cart whose test reports to JUnit
  const dir = project()

  // When the named test doesn't exist
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-10', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'a cart adds three prices'])

  // Then it stops, saying no such test ran
  assert.equal(status, 1, stdout)
  assert.match(stdout, /^STOP: "a cart adds three prices" didn't run without the mutation: no test by that name is in the report\./)
})

test('a run killed by a signal is no red, even without a report', () => {
  // Given a project whose test command kills itself once the cart holds the mutation
  const dir = realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['node', 'run.mjs', '{test}'] } } }\n",
      'web/cart.mjs': CART,
      'web/run.mjs': "import { readFileSync } from 'node:fs'\nif (readFileSync('cart.mjs', 'utf8').includes('a - b')) process.kill(process.pid, 'SIGKILL')\n",
    })
  )

  // When the mutation is proved
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-11', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'a cart adds two prices'])

  // Then it stops, naming the signal
  assert.equal(status, 1, stdout)
  assert.match(stdout, /^STOP: the run against the mutant was killed by SIGKILL, so it proves nothing\./)
})

test('a test inside a describe block, or with > in its name, is found by its full name', () => {
  // Given a cart whose tests sit in a describe block, one named with a >
  const dir = realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['node', '--test', '--test-reporter=junit', '--test-reporter-destination={report}', '--test-name-pattern', '{testPattern}'] } } }\n",
      'web/cart.mjs': CART,
      'web/cart.test.mjs': "import { describe, test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { total } from './cart.mjs'\n\ndescribe('cart', () => {\n  test('adds two prices', () => assert.equal(total(1, 2), 3))\n  test('2 > 1 adds up', () => assert.equal(total(2, 1), 3))\n})\n",
    })
  )

  // When each is proved by its full name
  const runs = ['cart adds two prices', 'cart 2 > 1 adds up'].map((name, i) => runScript(SCRIPT, dir, [`CR-1${2 + i}`, '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', name]))

  // Then both reds are recorded
  for (const { status, stdout } of runs) assert.equal(status, 0, stdout)
})

/** A project whose kotlin-spring test command, a stand-in, writes [xml] as a Gradle module's report, with or without the mutation. */
function gradleProject({ green, red }) {
  const runner = `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
const mutated = readFileSync('src/Cart.kt', 'utf8').includes('a - b')
mkdirSync('billing/build/test-results/test', { recursive: true })
writeFileSync('billing/build/test-results/test/TEST-CartTest.xml', mutated ? ${JSON.stringify(red)} : ${JSON.stringify(green)})
process.exit(mutated ? 1 : 0)
`
  return realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': "export default { stacks: { 'kotlin-spring': { roots: ['api'], test: ['node', 'gradle.mjs', '{test}'], testReports: 'build/test-results/test' } } }\n",
      'api/build.gradle.kts': '',
      'api/src/Cart.kt': 'fun total(a: Int, b: Int) = a + b\n',
      'api/gradle.mjs': runner,
    })
  )
}

const suite = (body) => `<?xml version="1.0"?><testsuite name="CartTest">${body}</testsuite>`

test('a Gradle report in a module, under a parameter list or a wildcard name, confirms the red', () => {
  // Given a module's report naming a parameterised case, passing and then failing
  const dir = gradleProject({
    green: suite('<testcase name="adds(int, int)[1]" classname="acme.CartTest"/>'),
    red: suite('<testcase name="adds(int, int)[1]" classname="acme.CartTest"><failure message="expected 3"/></testcase>'),
  })

  // When it is proved by its method, and by a wildcard
  const runs = ['CartTest.adds', '*CartTest'].map((name, i) => runScript(SCRIPT, dir, [`CR-2${i}`, '--file', 'api/src/Cart.kt', '--find', 'a + b', '--replace', 'a - b', '--test', name]))

  // Then both reds are recorded
  for (const { status, stdout } of runs) assert.equal(status, 0, stdout)
})

test('a runner that writes no report at all says so, rather than that the test has another name', () => {
  // Given a stack naming a reports folder its runner never writes to
  const dir = realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': "export default { stacks: { 'kotlin-spring': { roots: ['api'], test: ['node', '-e', '0', '{test}'], testReports: 'build/test-results/test' } } }\n",
      'api/build.gradle.kts': '',
      'api/src/Cart.kt': 'fun total(a: Int, b: Int) = a + b\n',
    })
  )

  // When a mutation is proved
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-30', '--file', 'api/src/Cart.kt', '--find', 'a + b', '--replace', 'a - b', '--test', 'CartTest'])

  // Then it stops, naming the missing report
  assert.equal(status, 1, stdout)
  assert.match(stdout, /^STOP: the runner wrote no JUnit report under build\/test-results\/test, so it can't say which tests ran\./)
})

test('in a project in a folder of its repo, the test runs in its stack root there', () => {
  // Given a repo whose project sits in apps/shop
  const dir = realpathSync(
    gitProject({
      'apps/shop/.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['node', '--test', '--test-reporter=junit', '--test-reporter-destination={report}', '--test-name-pattern', '{test}'] } } }\n",
      'apps/shop/web/cart.mjs': CART,
      'apps/shop/web/cart.test.mjs': "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { total } from './cart.mjs'\n\ntest('a cart adds two prices', () => assert.equal(total(1, 2), 3))\n",
    })
  )

  // When a mutation is proved from the project
  const { status, stdout } = runScript(SCRIPT, join(dir, 'apps', 'shop'), ['CR-31', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'a cart adds two prices'])

  // Then the red is recorded
  assert.equal(status, 0, stdout)
})

// Looked up on the PATH rather than run, so loading this file never starts pnpm.
const pnpm = (process.env.PATH ?? '').split(delimiter).some((dir) => dir && existsSync(join(dir, 'pnpm')))

test("CI's check job installs the pnpm major core installs, so the pnpm project below runs on it", () => {
  // Given this repo's CI workflow
  const ci = readFileSync(join(dirname(SCRIPT), '..', '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8')

  // When its pnpm setup is read
  const version = ci.match(/pnpm\/action-setup@\S+.*\n\s+with:\n\s+version: (\d+)/)?.[1]

  // Then it is core's major
  assert.equal(version, String(PNPM_MAJOR))
})

test("a pnpm project's real node_modules is left as it was, and still resolves once the copy is gone", { skip: !pnpm && !process.env.CI && 'pnpm is not installed' }, () => {
  // Given a pnpm project whose installed node_modules links a package its test imports, with a store of its own
  const dir = realpathSync(
    gitProject({
      '.gitignore': 'node_modules\n',
      '.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['pnpm', 'exec', 'node', '--test', '--test-reporter=junit', '--test-reporter-destination={report}', '--test-name-pattern', '{test}'] } } }\n",
      'web/package.json': '{ "name": "web", "private": true, "dependencies": { "prices": "file:./prices" } }\n',
      'web/prices/package.json': '{ "name": "prices", "version": "1.0.0", "main": "index.js" }\n',
      'web/prices/index.js': 'module.exports = { vat: 0 }\n',
      'web/cart.mjs': CART,
      'web/cart.test.mjs': "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport prices from 'prices'\nimport { total } from './cart.mjs'\n\ntest('a cart adds two prices', () => assert.equal(total(1, 2) + prices.vat, 3))\n",
    })
  )
  const env = { pnpm_config_store_dir: tempDir('pnpm-store-'), pnpm_config_cache_dir: tempDir('pnpm-cache-'), pnpm_config_state_dir: tempDir('pnpm-state-') }
  const install = spawnSync('pnpm', ['install', '--offline'], { cwd: join(dir, 'web'), env: { ...process.env, ...env }, encoding: 'utf8' })
  assert.equal(install.status, 0, install.stdout + install.stderr)
  const modules = join(dir, 'web', 'node_modules')
  const installed = statSync(join(modules, '.modules.yaml')).mtimeMs
  const link = readlinkSync(join(modules, 'prices'))

  // When a mutation is proved through pnpm, on the copy whose node_modules links the real one
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-32', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'a cart adds two prices'], env)

  // Then the red is recorded, nothing was installed into the real node_modules, and its package still resolves from the project
  assert.equal(status, 0, stdout)
  assert.equal(statSync(join(modules, '.modules.yaml')).mtimeMs, installed)
  assert.equal(readlinkSync(join(modules, 'prices')), link)
  assert.equal(existsSync(join(modules, 'prices', 'index.js')), true)
})

/** A subagent transcript in [dir]'s git dir whose hand-back, through SubagentHandback, is [report]; or none when [report] is null. */
function transcript(dir, report, name = 'agent-ledger') {
  const path = join(dir, '.git', `${name}.jsonl`)
  const line = (entry) => `${JSON.stringify(entry)}\n`
  const brief = line({ type: 'user', message: { role: 'user', content: 'Repo: …' } })
  const handback = report === null ? '' : line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'h', name: 'SubagentHandback', input: { message: report } }] } })
  writeFileSync(path, brief + handback)
  return path
}

/** An acceptance ledger's report: its [rows] as `[id, verdict]`, then each of [mutations] as a JSON block under "Mutations". */
const ledger = (rows, mutations) =>
  `## Ledger: #12\n\n| id | criterion | verdict | evidence |\n| --- | --- | --- | --- |\n${rows.map(([id, verdict]) => `| ${id} | "A criterion \\| with a pipe." | ${verdict} | web/cart.mjs:1 |`).join('\n')}\n\n` +
  `Behaviour no criterion asked for: none.\n\n## Mutations\n\n${mutations.map((mutation) => `\`\`\`json\n${JSON.stringify(mutation)}\n\`\`\``).join('\n\n')}\n`

test("each of the ledger's MET (test) rows is proved by its mutation, and a pinning test's red is the row's cell", () => {
  // Given a ledger whose one MET (test) row names the mutation that undoes the sum, beside a probe row
  const dir = project()
  const path = transcript(dir, ledger([['AC-1', 'MET (test: a cart adds two prices)'], ['AC-2', 'MET (probe: a cart of 0 and 0)']], [{ id: 'AC-1', file: 'web/cart.mjs', find: 'a + b', replace: 'a - b' }]))

  // When the ledger's rows are proved
  const { status, stdout } = runScript(SCRIPT, dir, ['--ledger', path])

  // Then the MET row's cell cites its red, the probe row is not run, and the source is unchanged
  assert.equal(status, 0, stdout)
  assert.equal(stdout, `AC-1: MET: a cart adds two prices — red ${log(dir, 'acceptance-ledger-AC-1')}\n`)
  assert.match(readFileSync(log(dir, 'acceptance-ledger-AC-1'), 'utf8'), /\nmutation: web\/cart\.mjs: "a \+ b" → "a - b"\n/)
  assert.equal(readFileSync(join(dir, 'web', 'cart.mjs'), 'utf8'), CART)
})

test('each half of a split criterion is run against its own mutation, so one half pinned does not prove the other', () => {
  // Given a criterion split in two rows, whose tests see one mutation and not the other
  const dir = project()
  const path = transcript(
    dir,
    ledger(
      [['AC-1.a', 'MET (test: a cart adds two prices)'], ['AC-1.b', 'MET (test: a cart adds two prices)']],
      [{ id: 'AC-1.a', file: 'web/cart.mjs', find: 'a + b', replace: 'a - b' }, { id: 'AC-1.b', file: 'web/cart.mjs', find: '(a, b)', replace: '(a, b, c)' }]
    )
  )

  // When the ledger's rows are proved
  const { status, stdout } = runScript(SCRIPT, dir, ['--ledger', path])

  // Then one half is MET and the other MISSING, each with a log of its own
  assert.equal(status, 1)
  assert.deepEqual(stdout.trimEnd().split('\n'), [
    `AC-1.a: MET: a cart adds two prices — red ${log(dir, 'acceptance-ledger-AC-1.a')}`,
    `AC-1.b: MISSING: "a cart adds two prices" passes with the mutation applied, so it doesn't pin the criterion. Log: ${log(dir, 'acceptance-ledger-AC-1.b')}`,
    'A MISSING row is a finding for fix-or-justify, never a MET.',
  ])
})

test("a split criterion that also has a row of its own is the ledger's to correct", () => {
  // Given a criterion with a row for the whole beside a row for one half
  const dir = project()
  const mutation = { file: 'web/cart.mjs', find: 'a + b', replace: 'a - b' }
  const path = transcript(dir, ledger([['AC-1', 'MET (test: a cart adds two prices)'], ['AC-1.a', 'MET (test: a cart adds two prices)']], [{ id: 'AC-1', ...mutation }, { id: 'AC-1.a', ...mutation }]))

  // When the ledger's rows are proved
  const { status, stdout } = runScript(SCRIPT, dir, ['--ledger', path])

  // Then the whole's row is a LEDGER line that says why
  assert.equal(status, 1)
  assert.match(stdout, /^AC-1: LEDGER: AC-1 has a row of its own beside the rows it is split in; a split criterion has only those, such as AC-1\.a and AC-1\.b\.$/m)
})

test('a MET (test) row whose test passes under its mutation is MISSING, and the run fails', () => {
  // Given a pinning row and a row whose test can't see its mutation
  const dir = project()
  const path = transcript(
    dir,
    ledger(
      [['AC-1', 'MET (test: a cart adds two prices)'], ['AC-2', 'MET (test: a cart adds two prices)']],
      [{ id: 'AC-1', file: 'web/cart.mjs', find: 'a + b', replace: 'a - b' }, { id: 'AC-2', file: 'web/cart.mjs', find: '(a, b)', replace: '(a, b, c)' }]
    )
  )

  // When the ledger's rows are proved
  const { status, stdout } = runScript(SCRIPT, dir, ['--ledger', path])

  // Then the pinning row is MET, the other MISSING with its log, and the run says where it goes
  assert.equal(status, 1)
  assert.deepEqual(stdout.trimEnd().split('\n'), [
    `AC-1: MET: a cart adds two prices — red ${log(dir, 'acceptance-ledger-AC-1')}`,
    `AC-2: MISSING: "a cart adds two prices" passes with the mutation applied, so it doesn't pin the criterion. Log: ${log(dir, 'acceptance-ledger-AC-2')}`,
    'A MISSING row is a finding for fix-or-justify, never a MET.',
  ])
})

test("a mutation that doesn't apply, a row with none, and a test that doesn't exist are the ledger's to correct, never a pass", () => {
  // Given rows whose mutation text is absent, which name no mutation, or whose test is no test
  const dir = project()
  const path = transcript(
    dir,
    ledger(
      [['AC-1', 'MET (test: a cart adds two prices)'], ['AC-2', 'MET (test: a cart adds two prices)'], ['AC-3', 'MET (test: a cart adds three prices)']],
      [{ id: 'AC-1', file: 'web/cart.mjs', find: 'a * b', replace: 'a / b' }, { id: 'AC-3', file: 'web/cart.mjs', find: 'a + b', replace: 'a - b' }]
    )
  )

  // When the ledger's rows are proved
  const { status, stdout } = runScript(SCRIPT, dir, ['--ledger', path])

  // Then each is the ledger's error, and the run says it goes back to the ledger
  assert.equal(status, 1)
  assert.deepEqual(stdout.trimEnd().split('\n'), [
    'AC-1: LEDGER: "a * b" is in web/cart.mjs 0 times; a mutation replaces text that is there exactly once.',
    'AC-2: LEDGER: the row names no mutation under the report\'s "Mutations" heading.',
    `AC-3: LEDGER: "a cart adds three prices" didn't run without the mutation: no test by that name is in the report. Log: ${log(dir, 'acceptance-ledger-AC-3')}`,
    LEDGER_NEXT,
  ])
})

const GRADLE_FORM = "the test class's fully qualified name, a dot, and the method's name: acme.CartTest.adds two prices"

/** A Gradle-like stack whose runner, like Gradle's `--tests`, fails the build when no test has the name it was given, and names its name form. */
function unknownNameProject() {
  const runner = `import { mkdirSync, writeFileSync } from 'node:fs'
if (process.argv[2] !== 'acme.CartTest.adds two prices') {
  console.error('Execution failed for task ":test".\\n> No tests found for given includes: [' + process.argv[2] + '](--tests filter)')
  process.exit(1)
}
mkdirSync('build/test-results/test', { recursive: true })
writeFileSync('build/test-results/test/TEST-CartTest.xml', '<testsuite name="acme.CartTest"><testcase name="adds two prices" classname="acme.CartTest"/></testsuite>')
`
  return realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': `export default { stacks: { 'kotlin-spring': { roots: ['api'], test: ['node', 'gradle.mjs', '{test}'], testReports: 'build/test-results/test', testName: { form: ${JSON.stringify(GRADLE_FORM)}, unknown: 'No tests found for given includes' } } } }\n`,
      'api/build.gradle.kts': '',
      'api/src/Cart.kt': 'fun total(a: Int, b: Int) = a + b\n',
      'api/gradle.mjs': runner,
    })
  )
}

test("a name the runner finds no test by is the ledger's to correct on a runner that fails for it, and says how the stack names a test", () => {
  // Given a ledger row naming its test by file and quoted title, on a runner that fails the run when no test has the name
  const dir = unknownNameProject()
  const path = transcript(dir, ledger([['AC-1', 'MET (test: CartTest.kt "adds two prices")']], [{ id: 'AC-1', file: 'api/src/Cart.kt', find: 'a + b', replace: 'a - b' }]))

  // When the ledger's rows are proved
  const { status, stdout } = runScript(SCRIPT, dir, ['--ledger', path])

  // Then the row is LEDGER, never STOP, and the line names the form the stack's runner takes
  assert.equal(status, 1)
  assert.deepEqual(stdout.trimEnd().split('\n'), [
    `AC-1: LEDGER: "CartTest.kt "adds two prices"" didn't run without the mutation: the runner found no test by that name. This stack names a test as ${GRADLE_FORM}. Log: ${log(dir, 'acceptance-ledger-AC-1')}`,
    LEDGER_NEXT,
  ])
})

test('a run that fails while its report holds the named test stops, though the runner found no test elsewhere', () => {
  // Given a Gradle-like build whose module holding the test runs it, while another module's filter matches nothing and fails
  const dir = unknownNameProject()
  writeFileSync(join(dir, 'api/gradle.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs'
mkdirSync('build/test-results/test', { recursive: true })
writeFileSync('build/test-results/test/TEST-CartTest.xml', '<testsuite name="acme.CartTest"><testcase name="adds two prices" classname="acme.CartTest"/></testsuite>')
console.error('Execution failed for task ":web:test".\\n> No tests found for given includes: [' + process.argv[2] + '](--tests filter)')
process.exit(1)
`)
  git(dir, 'commit', '-qam', 'Another module')

  // When a proof names the test as the runner takes it
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-42', '--file', 'api/src/Cart.kt', '--find', 'a + b', '--replace', 'a - b', '--test', 'acme.CartTest.adds two prices'])

  // Then it stops on the failing run, never blaming the name
  assert.equal(status, 1)
  assert.match(stdout, /^STOP: "acme\.CartTest\.adds two prices" fails without the mutation/)
})

/**
 * A Gradle-like stack whose filter selects one method, and whose report names each case only as JUnit
 * displays it, as Gradle 9.1's does for a @DisplayName or a parameterised test: [cases] the report's
 * testcases when the filter is [method], each failing once the mutation is in, unless [failing] says
 * which, and [redCases] those the mutant's report holds instead.
 */
function displayNameProject({ method = 'acme.CartTest.addsItem', cases = ['adds an item'], failing = cases, redCases = cases, classname = 'acme.CartTest', byClass = true } = {}) {
  const testcase = (name, mutated) => `<testcase name="${name}" classname="${classname}">${mutated && failing.includes(name) ? '<failure message="expected 3"/>' : ''}</testcase>`
  const runner = `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
if (process.argv[2] !== ${JSON.stringify(method)}) {
  console.error('Execution failed for task ":test".\\n> No tests found for given includes: [' + process.argv[2] + '](--tests filter)')
  process.exit(1)
}
const mutated = readFileSync('src/Cart.kt', 'utf8').includes('a - b')
mkdirSync('build/test-results/test', { recursive: true })
writeFileSync('build/test-results/test/TEST-${classname}.xml', '<testsuite name="${classname}">' + (mutated ? ${JSON.stringify(redCases.map((name) => testcase(name, true)).join(''))} : ${JSON.stringify(cases.map((name) => testcase(name, false)).join(''))}) + '</testsuite>')
process.exit(mutated && ${JSON.stringify(failing.length > 0)} ? 1 : 0)
`
  const testName = { form: GRADLE_FORM, unknown: 'No tests found for given includes', ...(byClass && { byClass: true }) }
  return realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': `export default { stacks: { 'kotlin-spring': { roots: ['api'], test: ['node', 'gradle.mjs', '{test}'], testReports: 'build/test-results/test', testName: ${JSON.stringify(testName)} } } }\n`,
      'api/build.gradle.kts': '',
      'api/src/Cart.kt': 'fun total(a: Int, b: Int) = a + b\n',
      'api/gradle.mjs': runner,
    })
  )
}

test("a test the report names by its display name is proved by its method, on a stack whose filter selects one method", () => {
  // Given a Gradle-like stack whose report names the test only by its @DisplayName
  const dir = displayNameProject()
  const path = transcript(dir, ledger([['AC-1', 'MET (test: acme.CartTest.addsItem)']], [{ id: 'AC-1', file: 'api/src/Cart.kt', find: 'a + b', replace: 'a - b' }]))

  // When the ledger's row, naming the test by class and method, is proved
  const { status, stdout } = runScript(SCRIPT, dir, ['--ledger', path])

  // Then its red is recorded
  assert.equal(status, 0, stdout)
  assert.equal(stdout, `AC-1: MET: acme.CartTest.addsItem — red ${log(dir, 'acceptance-ledger-AC-1')}\n`)
})

test('a display-named test that passes against the mutant is MISSING, not a name the ledger got wrong', () => {
  // Given the same stack, whose test stays green under the mutation
  const dir = displayNameProject({ failing: [] })
  const path = transcript(dir, ledger([['AC-1', 'MET (test: acme.CartTest.addsItem)']], [{ id: 'AC-1', file: 'api/src/Cart.kt', find: 'a + b', replace: 'a - b' }]))

  // When the ledger's row is proved
  const { status, stdout } = runScript(SCRIPT, dir, ['--ledger', path])

  // Then the row is MISSING, since the test ran and stayed green
  assert.equal(status, 1)
  assert.match(stdout, /^AC-1: MISSING: "acme\.CartTest\.addsItem" passes with the mutation applied/)
})

test("a parameterised method's cases under its class count as its own, and any one failing is its red", () => {
  // Given a parameterised method whose report holds one case per argument, only the second failing under the mutation
  const dir = displayNameProject({ method: 'acme.CartTest.countsItems', cases: ['[1] 1', '[2] 2'], failing: ['[2] 2'] })

  // When it is proved by its method
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-43', '--file', 'api/src/Cart.kt', '--find', 'a + b', '--replace', 'a - b', '--test', 'acme.CartTest.countsItems'])

  // Then its red is recorded
  assert.equal(status, 0, stdout)
  assert.match(stdout, /red: "acme\.CartTest\.countsItems" fails against the mutant\./)
})

test('a method named by its simple class, or a nested class by a dot, is proved by the cases of its class', () => {
  // Given a display-named test the filter finds by its simple class name, and one in a nested class Gradle reports as Outer$Inner
  const simple = displayNameProject({ method: 'CartTest.addsItem' })
  const nested = displayNameProject({ method: 'acme.CartTest.Empty.noTotal', cases: ['has no total'], classname: 'acme.CartTest$Empty' })

  // When each is proved by the name its filter took
  const runs = [
    [simple, 'CartTest.addsItem'],
    [nested, 'acme.CartTest.Empty.noTotal'],
  ].map(([dir, name]) => runScript(SCRIPT, dir, ['CR-45', '--file', 'api/src/Cart.kt', '--find', 'a + b', '--replace', 'a - b', '--test', name]))

  // Then both reds are recorded
  for (const { status, stdout } of runs) assert.equal(status, 0, stdout)
})

test("a parameterised case whose display name differs against the mutant is still the method's red, and a whole nested class named by a dot is found", () => {
  // Given a parameterised method whose argument displays with an identity hash that differs between runs, and a nested class Gradle reports as Outer$Inner
  const hashed = displayNameProject({ method: 'acme.CartTest.totals', cases: ['[1] acme.Cart@1b2c3d'], redCases: ['[1] acme.Cart@7f8e9a'], failing: ['[1] acme.Cart@7f8e9a'] })
  const nested = displayNameProject({ method: 'acme.CartTest.Empty', cases: ['has no total'], classname: 'acme.CartTest$Empty' })

  // When each is proved by the name its filter took
  const runs = [
    [hashed, 'acme.CartTest.totals'],
    [nested, 'acme.CartTest.Empty'],
  ].map(([dir, name]) => runScript(SCRIPT, dir, ['CR-48', '--file', 'api/src/Cart.kt', '--find', 'a + b', '--replace', 'a - b', '--test', name]))

  // Then both reds are recorded
  for (const { status, stdout } of runs) assert.equal(status, 0, stdout)
})

test('a class that fails to start under the mutant is no red for a method found by its class', () => {
  // Given a display-named test whose class fails to initialise under the mutation, so the report holds only the class's own failure
  const dir = displayNameProject({ redCases: ['initializationError'], failing: ['initializationError'] })

  // When it is proved by its method
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-46', '--file', 'api/src/Cart.kt', '--find', 'a + b', '--replace', 'a - b', '--test', 'acme.CartTest.addsItem'])

  // Then it stops, the test never having run against the mutant
  assert.equal(status, 1)
  assert.match(stdout, /^STOP: "acme\.CartTest\.addsItem" never ran against the mutant/)
})

test('a wildcard or a name with no class is never widened to a class\'s cases', () => {
  // Given stacks that filter by class, whose filters take a wildcard and a bare method, and whose reports hold display-named cases
  const wildcard = displayNameProject({ method: 'acme.CartTest.addsI*' })
  const bare = displayNameProject({ method: 'addsItem' })

  // When each is proved by that name
  const runs = [
    [wildcard, 'acme.CartTest.addsI*'],
    [bare, 'addsItem'],
  ].map(([dir, name]) => [name, runScript(SCRIPT, dir, ['CR-47', '--file', 'api/src/Cart.kt', '--find', 'a + b', '--replace', 'a - b', '--test', name])])

  // Then each stops, no case carrying the name
  for (const [name, { status, stdout }] of runs) {
    assert.equal(status, 1)
    assert.ok(stdout.startsWith(`STOP: "${name}" didn't run without the mutation: no test by that name is in the report.`), stdout)
  }
})

test("a name whose class the report doesn't hold is still the ledger's to correct, and a stack without the flag still needs the name", () => {
  // Given a run that passes the filter but reports only another class, and a stack whose report names the test by display name but which doesn't declare its filter selects by class
  const elsewhere = displayNameProject({ classname: 'acme.OtherTest' })
  const unflagged = displayNameProject({ byClass: false })

  // When each is proved by class and method
  const runs = [elsewhere, unflagged].map((dir) => [dir, runScript(SCRIPT, dir, ['CR-44', '--file', 'api/src/Cart.kt', '--find', 'a + b', '--replace', 'a - b', '--test', 'acme.CartTest.addsItem'])])

  // Then both stop, the report holding no test by that name
  for (const [dir, { status, stdout }] of runs) {
    assert.equal(status, 1)
    assert.equal(stdout, `STOP: "acme.CartTest.addsItem" didn't run without the mutation: no test by that name is in the report. This stack names a test as ${GRADLE_FORM}. Log: ${log(dir, 'CR-44')}\n`)
  }
})

test('a name no report holds says how the stack names a test, where the stack declares it', () => {
  // Given a stack whose runner passes with no test run, which names its name form
  const dir = realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['node', '--test', '--test-reporter=junit', '--test-reporter-destination={report}', '--test-name-pattern', '{test}'], testName: { form: 'the test as Node names it: a cart adds two prices' } } } }\n",
      'web/cart.mjs': CART,
      'web/cart.test.mjs': "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { total } from './cart.mjs'\n\ntest('a cart adds two prices', () => assert.equal(total(1, 2), 3))\n",
    })
  )

  // When a proof names a test that isn't there
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-40', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'cart.test.mjs a cart adds two prices'])

  // Then it stops, saying no report holds the name and how this stack names a test
  assert.equal(status, 1)
  assert.equal(stdout, `STOP: "cart.test.mjs a cart adds two prices" didn't run without the mutation: no test by that name is in the report. This stack names a test as the test as Node names it: a cart adds two prices. Log: ${log(dir, 'CR-40')}\n`)
})

test("a re-run ledger's reds are named with its label, and a ledger that never handed back stops", () => {
  // Given a re-run's report, and a transcript with no hand-back
  const dir = project()
  const rerun = transcript(dir, ledger([['AC-1', 'MET (test: a cart adds two prices)']], [{ id: 'AC-1', file: 'web/cart.mjs', find: 'a + b', replace: 'a - b' }]))

  // When each is proved, the re-run under its label
  const proved = runScript(SCRIPT, dir, ['--ledger', rerun, '--label', 'acceptance-ledger-2'])
  const silent = runScript(SCRIPT, dir, ['--ledger', transcript(dir, null, 'agent-silent')])

  // Then the re-run's red is under its label, and the silent one stops
  assert.equal(proved.stdout, `AC-1: MET: a cart adds two prices — red ${log(dir, 'acceptance-ledger-2-AC-1')}\n`)
  assert.equal(silent.status, 1)
  assert.match(silent.stdout, /^STOP: \S+agent-silent\.jsonl holds no hand-back through SubagentHandback, so there is no ledger report to prove\.\n$/)
})

test("where the transcript can't be read, the ledger's report saved whole is proved the same, and a missing file stops", () => {
  // Given the ledger's report saved as text, as the Agent call returned it
  const dir = project()
  const saved = join(dir, '.git', 'report-acceptance-ledger.txt')
  writeFileSync(saved, ledger([['AC-1', 'MET (test: a cart adds two prices)']], [{ id: 'AC-1', file: 'web/cart.mjs', find: 'a + b', replace: 'a - b' }]))

  // When it is proved, and a path holding nothing
  const proved = runScript(SCRIPT, dir, ['--ledger', saved])
  const missing = runScript(SCRIPT, dir, ['--ledger', join(dir, 'gone.jsonl')])

  // Then its row is MET with its red, and the missing file stops
  assert.equal(proved.stdout, `AC-1: MET: a cart adds two prices — red ${log(dir, 'acceptance-ledger-AC-1')}\n`)
  assert.equal(missing.status, 1)
  assert.match(missing.stdout, /^STOP: there is no transcript or saved report at \S+gone\.jsonl\.\n$/)
})

test('a report saved from the Agent call, its markup escaped, is proved as the ledger wrote it', () => {
  // Given a cart comparing with >, and the ledger's report saved with that > escaped, as the Agent call returns it
  const dir = gitProject({
    '.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['node', '--test', '--test-reporter=junit', '--test-reporter-destination={report}', '--test-name-pattern', '{test}'] } } }\n",
    'web/cart.mjs': 'export const free = (cents) => cents >= 100\n',
    'web/cart.test.mjs': "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { free } from './cart.mjs'\n\ntest('a cart of 100 ships free', () => assert.equal(free(100), true))\n",
  })
  const saved = join(dir, '.git', 'report-acceptance-ledger.txt')
  writeFileSync(saved, ledger([['AC-1', 'MET (test: a cart of 100 ships free)']], [{ id: 'AC-1', file: 'web/cart.mjs', find: 'cents &gt;= 100', replace: 'cents &gt; 100' }]))

  // When it is proved
  const { status, stdout } = runScript(SCRIPT, dir, ['--ledger', saved])

  // Then the mutation applies as > and the row is MET
  assert.equal(status, 0, stdout)
  assert.equal(stdout, `AC-1: MET: a cart of 100 ships free — red ${log(realpathSync(dir), 'acceptance-ledger-AC-1')}\n`)
  assert.match(readFileSync(log(dir, 'acceptance-ledger-AC-1'), 'utf8'), /\nmutation: web\/cart\.mjs: "cents >= 100" → "cents > 100"\n/)
})

test("in a project inside its repo, the ledger names the file from the repo's top, as the diff does, and the row is proved", () => {
  // Given a project in a folder of its repo, and a ledger naming the cart by its path in the diff
  const dir = realpathSync(
    gitProject({
      'apps/shop/.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['node', '--test', '--test-reporter=junit', '--test-reporter-destination={report}', '--test-name-pattern', '{test}'] } } }\n",
      'apps/shop/web/cart.mjs': CART,
      'apps/shop/web/cart.test.mjs': "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { total } from './cart.mjs'\n\ntest('a cart adds two prices', () => assert.equal(total(1, 2), 3))\n",
    })
  )
  const path = transcript(dir, ledger([['AC-1', 'MET (test: a cart adds two prices)']], [{ id: 'AC-1', file: 'apps/shop/web/cart.mjs', find: 'a + b', replace: 'a - b' }]))

  // When its rows are proved from the project
  const { status, stdout } = runScript(SCRIPT, join(dir, 'apps', 'shop'), ['--ledger', path])

  // Then the row is MET with its red
  assert.equal(status, 0, stdout)
  assert.equal(stdout, `AC-1: MET: a cart adds two prices — red ${log(dir, 'acceptance-ledger-AC-1')}\n`)
})

test("what the ledger's report gets wrong is the ledger's to correct, and the rows it got right are still proved", () => {
  // Given a report with a broken block, a MET in none of the forms, a restarted id, a find over two lines, a mutation for no row, and one sound row
  const dir = project()
  const rows = [['AC-1', 'MET (test: a cart adds two prices)'], ['AC-2', 'MET (test: a cart adds two prices) at the cap'], ['AC-3', 'PARTIAL'], ['AC-3', 'MISSING'], ['AC-4', 'MET (test: a cart adds two prices)']]
  const mutations = [
    { id: 'AC-1', file: 'web/cart.mjs', find: 'a + b', replace: 'a - b' },
    { id: 'AC-4', file: 'web/cart.mjs', find: 'a + b\n', replace: 'a - b\n' },
    { id: 'AC-9', file: 'web/cart.mjs', find: 'a + b', replace: 'a * b' },
  ]
  const path = transcript(dir, `${ledger(rows, mutations)}\n\`\`\`json\n{ "id": "AC-5", }\n\`\`\`\n`)

  // When the ledger's rows are proved
  const { status, stdout } = runScript(SCRIPT, dir, ['--ledger', path])

  // Then each fault is a LEDGER line, the sound row is MET, and the run goes back to the ledger
  assert.equal(status, 1)
  const lines = stdout.trimEnd().split('\n')
  assert.match(lines[0], /^Mutations: LEDGER: a Mutations block is not JSON \(/)
  assert.deepEqual(lines.slice(1), [
    `AC-2: LEDGER: the verdict "MET (test: a cart adds two prices) at the cap" is none of the ledger's forms, MET (test: <name>), MET (probe: <value>) or MET (unpinned: <file:line>).`,
    'AC-3: LEDGER: 2 rows share the id AC-3; ids run on across every issue, never restarting.',
    'AC-3: LEDGER: 2 rows share the id AC-3; ids run on across every issue, never restarting.',
    'AC-9: LEDGER: a mutation names AC-9, which is no MET (test) row.',
    `AC-1: MET: a cart adds two prices — red ${log(dir, 'acceptance-ledger-AC-1')}`,
    "AC-4: LEDGER: the mutation's find text spans lines; it is text on one line, so `grep -oF` counts it as red-proof does.",
    LEDGER_NEXT,
  ])
})

test('a mutation of a file outside the project stops before anything is written there', () => {
  // Given a file beside the project, outside it
  const dir = project()
  const name = `${basename(dir)}-outside.mjs`
  const outside = join(dirname(dir), name)
  writeFileSync(outside, CART)
  const path = transcript(dir, ledger([['AC-1', 'MET (test: a cart adds two prices)']], [{ id: 'AC-1', file: `../${name}`, find: 'a + b', replace: 'a - b' }]))

  // When it is named by the command line, and by a ledger
  const direct = runScript(SCRIPT, dir, ['CR-1', '--file', outside, '--find', 'a + b', '--replace', 'a - b', '--test', 'a cart adds two prices'])
  const ledgered = runScript(SCRIPT, dir, ['--ledger', path])

  // Then both refuse it, and the file is untouched
  assert.equal(direct.stdout, `STOP: ${outside} is outside the project, and a mutation changes a file in it.\n`)
  assert.match(ledgered.stdout, /^AC-1: LEDGER: \.\.\/\S+-outside\.mjs is outside the project, and a mutation changes a file in it\.\n/)
  assert.equal(readFileSync(outside, 'utf8'), CART)
  rmSync(outside)
})

/**
 * A react root with a cart, its unit test in Node's runner, and an e2e spec a stand-in for Playwright runs: it matches its
 * pattern against the project, the file and the titles joined by spaces, joins the titles with " › " in its report, and
 * writes that where the environment says. [unit] and [spec] are the names of the two tests, in a `cart` block each;
 * [declared] says whether the config names the runner.
 */
function twoRunnerProject({ unit = 'adds two prices', spec = 'shows the total', expected = 3, declared = true } = {}) {
  const runner = `import { readFileSync, writeFileSync } from 'node:fs'
import { total } from './cart.mjs'
const title = ${JSON.stringify(spec)}
if (process.env.CI !== '1' || !new RegExp(process.argv[2], 'gi').test('chromium cart.spec.mjs cart ' + title + ' @smoke')) { console.log('Error: No tests found'); process.exit(1) }
const failed = total(1, 2) !== ${expected}
writeFileSync(process.env.JUNIT_FILE, '<testsuites><testsuite name="cart.spec.mjs"><testcase name="cart \u203a ' + title + '" classname="cart.spec.mjs">' + (failed ? '<failure/>' : '') + '</testcase></testsuite></testsuites>')
process.exit(failed ? 1 : 0)
`
  const e2e = `, testRunners: { playwright: { test: ['node', 'playwright.mjs', '{testTitle}'], testName: { form: 'the titles: cart > pays', unknown: 'No tests found' }, files: ['e2e/**/*.spec.mjs'], env: { CI: '1', JUNIT_FILE: '{report}' } } }`
  return realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': `export default { stacks: { react: { roots: ['web'], test: ['node', '--test', '--test-reporter=junit', '--test-reporter-destination={report}', '--test-name-pattern', '{testPattern}', 'cart.test.mjs']${declared ? e2e : ''} } } }\n`,
      'web/cart.mjs': CART,
      'web/cart.test.mjs': `import { describe, test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { total } from './cart.mjs'\n\ndescribe('cart', () => { test(${JSON.stringify(unit)}, () => assert.equal(total(1, 2), 3)) })\n`,
      'web/e2e/cart.spec.mjs': `test.describe('cart', { tag: '@smoke' }, () => { test(${JSON.stringify(spec)}, async ({ page }) => {}) })\n`,
      'web/playwright.mjs': runner,
    })
  )
}

const UNDO = { file: 'web/cart.mjs', find: 'a + b', replace: 'a - b' }

test('a row pinned by a test another runner declares is run with that runner, and proved or refused by the run', () => {
  // Given two specs, one that sees the sum and one whose expected value the mutant still gives
  const [pins, blind] = [twoRunnerProject(), twoRunnerProject()]
  writeFileSync(join(blind, 'web', 'playwright.mjs'), readFileSync(join(blind, 'web', 'playwright.mjs'), 'utf8').replace('total(1, 2) !== 3', 'false'))
  const rows = ledger([['AC-1', 'MET (test: cart > shows the total)'], ['AC-2', 'MET (test: cart > adds two prices)']], [{ id: 'AC-1', ...UNDO }, { id: 'AC-2', ...UNDO }])

  // When each project's rows, one a spec's and one a unit test's, are proved
  const [proved, refused] = [pins, blind].map((dir) => runScript(SCRIPT, dir, ['--ledger', transcript(dir, rows)]))

  // Then each row ran in its own runner: the spec's red is recorded, and the blind one is MISSING
  assert.equal(proved.stdout, `AC-1: MET: cart > shows the total — red ${log(pins, 'acceptance-ledger-AC-1')}\nAC-2: MET: cart > adds two prices — red ${log(pins, 'acceptance-ledger-AC-2')}\n`)
  assert.match(readFileSync(log(pins, 'acceptance-ledger-AC-1'), 'utf8'), /\n\$ CI=1 JUNIT_FILE=\S+ node playwright\.mjs /)
  assert.match(readFileSync(log(pins, 'acceptance-ledger-AC-2'), 'utf8'), /\n\$ node --test /)
  assert.equal(refused.status, 1)
  assert.match(refused.stdout, /^AC-1: MISSING: "cart > shows the total" passes with the mutation applied/)
})

test("a spec's name that a file outside the stack's usual test files declares too is asked for, never run by the spec's runner on a guess", () => {
  // Given a spec, and a test of its name in a file the pack doesn't expect tests in, which the stack's own command may run
  const dir = twoRunnerProject()
  writeFileSync(join(dir, 'web', 'checks.mjs'), "describe('cart', () => { it('shows the total', () => {}) })\n")

  // When the name is proved
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-1', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'cart > shows the total'])

  // Then it stops, naming both files
  assert.equal(status, 1)
  assert.match(stdout, /^STOP: "cart > shows the total" is a test of 2 runners: playwright \(web\/e2e\/cart\.spec\.mjs\) and test \(web\/checks\.mjs\)\./)
})

test('a name tests of two runners hold is asked for with its runner, and then run by that one alone', () => {
  // Given a unit test and a spec of one name
  const dir = twoRunnerProject({ unit: 'adds up', spec: 'adds up' })
  const prove = (label, name) => runScript(SCRIPT, dir, [label, '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', name])

  // When the bare name is proved from a ledger, and it with each runner before it
  const bare = runScript(SCRIPT, dir, ['--ledger', transcript(dir, ledger([['AC-1', 'MET (test: cart > adds up)']], [{ id: 'AC-1', ...UNDO }]))])
  const [spec, unit] = [prove('CR-1', 'playwright: cart > adds up'), prove('CR-2', 'test: cart > adds up')]

  // Then the bare one is the ledger's to correct, naming both, and each other ran in the runner it names, its cell keeping the name whole
  assert.match(bare.stdout, /^AC-1: LEDGER: "cart > adds up" is a test of 2 runners: test \(web\/cart\.test\.mjs\) and playwright \(web\/e2e\/cart\.spec\.mjs\)\. Name the runner before it, such as "playwright: cart > adds up"\.\n/)
  assert.ok(spec.stdout.endsWith(`FIXED: playwright: cart > adds up — red ${log(dir, 'CR-1')}\n`), spec.stdout)
  assert.ok(unit.stdout.endsWith(`FIXED: test: cart > adds up — red ${log(dir, 'CR-2')}\n`), unit.stdout)
  assert.match(readFileSync(log(dir, 'CR-1'), 'utf8'), / node playwright\.mjs /)
  assert.match(readFileSync(log(dir, 'CR-1'), 'utf8'), /\nred: playwright: cart > adds up\n$/)
  assert.match(readFileSync(log(dir, 'CR-2'), 'utf8'), /\n\$ node --test /)
})

test("a test no configured runner runs is the config's gap, told apart from a test that doesn't exist", () => {
  // Given a spec whose runner the config doesn't name
  const dir = twoRunnerProject({ declared: false })
  const rows = ledger([['AC-1', 'MET (test: cart > shows the total)'], ['AC-2', 'MET (test: cart > shows nothing)']], [{ id: 'AC-1', ...UNDO }, { id: 'AC-2', ...UNDO }])

  // When a row naming it and a row naming no test are proved
  const { status, stdout } = runScript(SCRIPT, dir, ['--ledger', transcript(dir, rows)])

  // Then the first stops, naming the file and the setting, and the second is the ledger's to correct
  assert.equal(status, 1)
  const [spec, none] = stdout.split('\n')
  assert.match(spec, /^AC-1: STOP: "cart > shows the total" is declared in web\/e2e\/cart\.spec\.mjs, which no configured runner has among its test files, so nothing ran it\. Declare its runner under the stack's `testRunners`/)
  assert.match(none, /^AC-2: LEDGER: "cart > shows nothing" didn't run without the mutation: no test by that name is in the report\./)
})

test('a test of a second Gradle task is run by that task and read from its own reports', () => {
  // Given a Gradle-like build whose latency test only its performanceTest task runs, into a folder of its own
  const gradle = `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
const [task, , name] = process.argv.slice(2)
if (task !== 'performanceTest' || name !== 'acme.CartPerformanceTest.stays fast') { console.error('No tests found for given includes'); process.exit(1) }
const mutated = readFileSync('src/main/Cart.kt', 'utf8').includes('a - b')
mkdirSync('build/test-results/performanceTest', { recursive: true })
writeFileSync('build/test-results/performanceTest/TEST.xml', '<testsuite name="acme.CartPerformanceTest"><testcase name="stays fast()" classname="acme.CartPerformanceTest">' + (mutated ? '<failure/>' : '') + '</testcase></testsuite>')
process.exit(mutated ? 1 : 0)
`
  const dir = realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': "export default { stacks: { 'kotlin-spring': { roots: ['api'], test: ['node', 'gradle.mjs', 'test', '--tests', '{test}'], testReports: 'build/test-results/test', testName: { form: 'class and method: acme.CartTest.adds', unknown: 'No tests found' }, testRunners: { performanceTest: { test: ['node', 'gradle.mjs', 'performanceTest', '--tests', '{test}'], testReports: 'build/test-results/performanceTest', files: ['src/test/**/*PerformanceTest.kt'] } } } } }\n",
      'api/build.gradle.kts': '',
      'api/gradle.mjs': gradle,
      'api/src/main/Cart.kt': 'fun total(a: Int, b: Int) = a + b\n',
      'api/src/test/kotlin/acme/CartPerformanceTest.kt': 'package acme\n\nclass CartPerformanceTest {\n  @Test fun `stays fast`() {}\n}\n',
    })
  )

  // When a row naming it is proved
  const { status, stdout } = runScript(SCRIPT, dir, ['--ledger', transcript(dir, ledger([['AC-1', 'MET (test: acme.CartPerformanceTest.stays fast)']], [{ id: 'AC-1', file: 'api/src/main/Cart.kt', find: 'a + b', replace: 'a - b' }]))])

  // Then its red is recorded
  assert.equal(status, 0, stdout)
  assert.equal(stdout, `AC-1: MET: acme.CartPerformanceTest.stays fast — red ${log(dir, 'acceptance-ledger-AC-1')}\n`)
})

test('--file spelled with ./ finds the stack its path without it does', () => {
  // Given a cart in a stack root
  const dir = project()

  // When the file is given from ./
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-1', '--file', './web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'a cart adds two prices'])

  // Then its stack's command records the red
  assert.equal(status, 0, stdout)
})
