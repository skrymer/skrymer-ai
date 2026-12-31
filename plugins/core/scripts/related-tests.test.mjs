import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readEvents } from './events.mjs'
import { git, gitProject, runScript, writeFiles } from './git-fixture.mjs'
import { loadConfig } from './config.mjs'
import { lastCheck } from './sign-off-state.mjs'

const SCRIPTS = dirname(fileURLToPath(import.meta.url))
const SIGN_OFF = join(SCRIPTS, 'sign-off.mjs')

const CART = `import { test } from "@playwright/test"
import { open } from "./support/open"

const PRICE = 3

test.describe("cart", () => {
  test("pays by card", async () => { await open(PRICE) })
  test("shows (2) lines", async () => { await open(2) })
})
for (const n of [1, 2]) test(\`counts \${n} up\`, () => open(n))
`
const HOME = 'import { test } from "@playwright/test"\n\ntest("pays by card", () => {})\ntest("greets", () => {})\n'
/** Every test of the two specs as Playwright matches `-g` against it: its project, its file, its describe blocks and its name. */
const TITLES = ['chromium cart.spec.ts cart pays by card @slow', 'chromium cart.spec.ts cart shows (2) lines', 'chromium cart.spec.ts counts 1 up', 'chromium cart.spec.ts counts 2 up', 'chromium home.spec.ts pays by card', 'chromium home.spec.ts greets']
const [CARD, LINES, ONE, TWO, HOME_CARD, GREETS] = TITLES

/**
 * A project on issue 42's branch with a web-e2e root and a react one, both at web/, whose list of parts names [listed] as its tests,
 * or that has none, [alone] without the react one, [runners] its web-e2e root's own test runners, [base] more files it starts with, with [branch] written on top. `check` runs the sign-off's check, `pnpm` standing in for Playwright and failing while
 * `fail` exists, and gives its output and, for each run of the suite, the tests it was asked for, or 'whole'.
 */
function project(branch, { listed = [], gates = ['simplify', 'code-review'], own, alone = false, runners, base = {} } = {}) {
  const react = ['node', '-e', "require('fs').appendFileSync('unit.ran', 'x')"]
  const dir = gitProject(
    {
      '.claude/skrymer-ai.config.mjs': `export default { stacks: { ${alone ? '' : `react: { roots: ['web'], check: [${JSON.stringify(react)}] }, `}'web-e2e': { roots: ['web']${own ? `, check: ${JSON.stringify(own)}` : ''}${runners ? `, testRunners: ${JSON.stringify(runners)}` : ''} } }, signOff: { gates: ${JSON.stringify(gates)} } }\n`,
      '.gitignore': '*.ran\nfail\nbin/\n',
      'web/package.json': '{ "dependencies": { "react": "^19.0.0" } }\n',
      'web/playwright.config.ts': 'export default {}\n',
      'web/src/cart.ts': 'export const total = 0\n',
      'web/src/cart.test.ts': 'test("adds two prices", () => {})\n',
      'web/e2e/support/open.ts': 'export const open = async (n) => n\n',
      'web/e2e/cart.spec.ts': CART,
      'web/e2e/home.spec.ts': HOME,
      ...base,
    },
    branch
  )
  git(dir, 'switch', '-qc', '42-cart')
  if (listed) {
    mkdirSync(join(dir, '.git/skrymer-ai/parts'), { recursive: true })
    writeFileSync(join(dir, '.git/skrymer-ai/parts/42.md'), `| id | criterion | verdict |\n| --- | --- | --- |\n${listed.map((name, i) => `| AC-${i + 1} | a part | MET (test: ${name}) |\n`).join('')}| AC-9 | a value | MET (probe: 3) |\n`)
  }
  mkdirSync(join(dir, 'bin'))
  writeFileSync(join(dir, 'bin/pnpm'), '#!/bin/sh\nprintf "%s\\n" "$*" >> suite.ran\n[ ! -e ../fail ]\n')
  chmodSync(join(dir, 'bin/pnpm'), 0o755)
  const runs = () => (existsSync(join(dir, 'web/suite.ran')) ? readFileSync(join(dir, 'web/suite.ran'), 'utf8').trim().split('\n') : [])
  const check = (...args) => {
    const before = runs().length
    const { status, out } = runScript(SIGN_OFF, dir, ['check', ...args], { PATH: `${join(dir, 'bin')}:${process.env.PATH}` })
    const suite = runs().slice(before).map((words) => {
      const pattern = / playwright test -g (.+)$/.exec(words)?.[1]
      return pattern ? TITLES.filter((title) => new RegExp(pattern).test(title)) : 'whole'
    })
    return { status, out, suite }
  }
  return { dir, check }
}

/** [CART] with [from] put as [to]. */
const cart = (from, to) => {
  assert.ok(CART.includes(from))
  return { 'web/e2e/cart.spec.ts': CART.replace(from, to) }
}
const SOURCE = { 'web/src/cart.ts': 'export const total = 1\n' }

test('the check runs the end-to-end tests the list names and those the branch changed, says which, and counts as passed', () => {
  // Given a list naming one end-to-end test, one with its runner before it and a unit test, and a branch that changes another
  const { dir, check } = project({ ...SOURCE, ...cart('open(2)', 'open(4)') }, { listed: ['playwright: greets', 'counts 1 up', 'adds two prices'] })

  // When the check runs
  const { status, out, suite } = check()

  // Then those three run and no other, beside the other stack's whole check, and the output names them and leaves the rest to CI
  assert.equal(status, 0, out)
  assert.deepEqual(suite, [[LINES, ONE, GREETS]])
  assert.ok(existsSync(join(dir, 'web/unit.ran')))
  assert.match(out, /end-to-end tests: 3 related to the change, and CI runs the rest\n {4}web\/e2e\/cart\.spec\.ts: cart > shows \(2\) lines\n {4}web\/e2e\/cart\.spec\.ts: counts 1 up\n {4}web\/e2e\/home\.spec\.ts: greets\n/)
  assert.equal(lastCheck(dir).passed, true)
  // And the event log tells the run from a whole one, under the command it is of
  const events = readEvents(join(dir, '.git/skrymer-ai/events/42.jsonl')).filter(({ type }) => type === 'check')
  assert.deepEqual(events.map(({ command, tests, picked }) => [command.split(' ').slice(-2).join(' '), tests, picked]).at(-1), ['playwright test', 'related', 3])
  assert.equal(events[0].tests, undefined)
})

test('a test counts as changed by its own text alone, and a change outside every test runs its file whole', () => {
  // Given a comment, an import and a new test, a test moved below another, a test now skipped, a new file, and a constant tests share
  const added = '  test("adds a line", async () => {})\n'
  const changes = [
    cart('const PRICE', 'import { by } from "./support/by"\n// in euros\nconst PRICE'),
    cart('  test("shows', `  // a new one\n${added}  test("shows`),
    cart(`  test("pays by card", async () => { await open(PRICE) })\n  test("shows (2) lines", async () => { await open(2) })\n`, `  test("shows (2) lines", async () => { await open(2) })\n  test("pays by card", async () => { await open(PRICE) })\n`),
    cart('test("shows', 'test.fixme("shows'),
    { 'web/e2e/home.spec.ts': null, 'web/e2e/start/home.spec.ts': HOME },
    cart('PRICE = 3', 'PRICE = 4'),
    cart('test.describe("cart", () => {', 'test.describe("cart", () => {\n  test.beforeEach(() => open(1))'),
  ]

  // When the check runs on each
  const ran = changes.map((change) => project({ ...SOURCE, ...change }).check().suite)

  // Then the first three run nothing but what is new, the skipped one and the new file's run, and the last two run the whole file
  const file = [CARD, LINES, ONE, TWO]
  assert.deepEqual(ran, [[], [[]], [], [[LINES]], [[HOME_CARD, GREETS]], [file], [file]])
})

test('a test whose title is worked out has its file run whole, and one in a block with such a title is still picked', () => {
  // Given a changed test titled by concatenation and one by a nested template, a new file with one, and a test in a block titled by a name
  const computed = (body) => ({ 'web/e2e/home.spec.ts': `${HOME}${body}` })
  const text = 'for (const t of ["now"]) test("greets " + t, () => { open(1) })\ntest.describe("cart", () => { test.describe(kind, () => { test("shows (2) lines", () => { open(1) }) }) })\n'
  const wide = project(SOURCE, { base: computed(text) })
  const run = (from, to) => (writeFiles(wide.dir, computed(text.replace(from, to))), wide.check().out)

  // When each changes
  const added = project({ ...SOURCE, 'web/e2e/start/home.spec.ts': `${HOME}${text}` }).check()
  const untouched = run('', '')
  const concatenated = run('{ open(1) })\n', '{ open(2) })\n')
  const nested = run('test("greets " + t', 'test(`greets ${[1].map((n) => { return n })} you`')
  const inBlock = run('{ open(1) }) }) })', '{ open(3) }) }) })')

  // Then the file is run whole for a title worked out, and the test in the block is picked alone
  assert.match(added.out, /start\/home\.spec\.ts, the whole file\n/)
  assert.match(untouched, /none is related/)
  assert.match(concatenated, /home\.spec\.ts, the whole file\n/)
  assert.match(nested, /home\.spec\.ts, the whole file\n/)
  assert.match(inBlock, /home\.spec\.ts: cart > shows \(2\) lines\n/)
  assert.doesNotMatch(inBlock, /the whole file/)
  const pattern = / playwright test -g (.+)$/.exec(readFileSync(join(wide.dir, 'web/suite.ran'), 'utf8').trim().split('\n').at(-1))[1]
  assert.match('chromium home.spec.ts cart small shows (2) lines', new RegExp(pattern))
})

test("a test or a helper of another runner the project declares for the stack is never left out unsaid", () => {
  // Given a runner under a name of its own, and the pack's own under other files, with a changed and listed spec, and with a changed helper beside the specs
  const own = { test: ['node', 'run.mjs', '{testTitle}', '{report}'], testName: { form: 'the titles: cart > pays' }, files: ['tests/**/*.spec.ts'] }
  const spec = { 'web/tests/home.spec.ts': HOME }
  const helper = { 'web/tests/support/open.ts': 'export const open = 1\n' }
  const at = (runners, branch, alone = false) => project({ ...SOURCE, ...branch }, { listed: ['greets'], runners, alone })

  // When the check runs, twice for the helper
  const named = at({ pw: own }, spec).check()
  const namedAlone = at({ pw: own }, spec, true).check()
  const helped = at({ pw: own }, helper)
  const renamed = at({ playwright: own }, helper)
  const [first, second] = [helped.check(), helped.check()]

  // Then the whole suite runs with the reason, for the helper once
  assert.deepEqual([named, namedAlone, first, renamed.check()].map(({ status, suite }) => [status, suite]), [[0, ['whole']], [0, ['whole']], [0, ['whole']], [0, ['whole']]])
  assert.match(named.out, /all of them, since web\/tests\/home\.spec\.ts changed, a test file that is neither theirs/)
  assert.match(first.out, /all of them, since web\/tests\/support\/open\.ts changed and no whole run has passed on it\n/)
  assert.deepEqual(second.suite, [[GREETS]])
})

test('a changed file under __tests__ that is named as no test leaves the suite alone', () => {
  // Given a unit test's helper there
  const { check } = project({ ...SOURCE, 'web/src/__tests__/prices.ts': 'export const prices = [1]\n' }, { alone: true })

  // When the check runs
  const { suite, out } = check()

  // Then no end-to-end test ran for it
  assert.deepEqual(suite, [], out)
})

test('with a list and no related test the suite does not run, and the check still passes', () => {
  // Given a list naming a unit test alone, on a branch that touches no end-to-end test
  const { dir, check } = project(SOURCE, { listed: ['adds two prices'] })

  // When the check runs
  const { status, out, suite } = check()

  // Then no end-to-end test ran, the output says so, and the check passed
  assert.equal(status, 0, out)
  assert.deepEqual(suite, [])
  assert.match(out, /end-to-end tests: none is related to the change, so none ran; CI runs them all\n/)
  assert.equal(lastCheck(dir).passed, true)
  // And a stack with nothing else to run is named as left out, in the output and in the log
  assert.match(out, /^web-e2e \(web\): left out, nothing ran$/m)
  assert.match(out, /^react \(web\): passed$/m)
  assert.equal(readEvents(join(dir, '.git/skrymer-ai/events/42.jsonl')).at(-1).tests, 'none related')
})

test('without a list, or where a test it names is in no file, the whole suite runs and the output says why', () => {
  // Given a branch that changes a test and has no list, one whose list names a test no file declares, and one of end-to-end tests alone with a spec outside e2e/
  const unlisted = project({ ...SOURCE, ...cart('open(2)', 'open(4)') }, { listed: null })
  const unknown = project(SOURCE, { listed: ['pays by cheque'] })
  const elsewhere = project({ ...SOURCE, 'web/smoke/start.spec.ts': HOME }, { alone: true })

  // When each check runs
  const runs = [unlisted.check(), unknown.check(), elsewhere.check()]

  // Then the whole suite ran, with the reason, logged as such
  assert.deepEqual(runs.map(({ status, suite }) => [status, suite]), [[0, ['whole']], [0, ['whole']], [0, ['whole']]])
  assert.match(runs[0].out, /end-to-end tests: all of them, since issue 42 has no list of its criteria's parts\n/)
  assert.match(runs[1].out, /end-to-end tests: all of them, since "pays by cheque", which issue 42's list names, is in no test file of theirs or of a stack's own command\n/)
  assert.match(runs[2].out, /end-to-end tests: all of them, since web\/smoke\/start\.spec\.ts changed, a test file that is neither theirs nor a stack's own command's\n/)
  assert.equal(readEvents(join(unlisted.dir, '.git/skrymer-ai/events/42.jsonl')).at(-1).tests, 'whole')
})

test('a changed fixture or config has the whole suite run once, until its content differs from what a whole run passed on', () => {
  // Given a branch that changes a fixture and the Playwright config
  const { dir, check } = project({ ...SOURCE, 'web/e2e/support/open.ts': 'export const open = async (n) => n + 1\n', 'web/playwright.config.ts': 'export default { retries: 1 }\n' })
  const fail = join(dir, 'fail')

  // When the suite fails once and passes, is checked again, the fixture changes again, and it goes back to the base's
  writeFileSync(fail, '')
  const failed = check()
  writeFiles(dir, { fail: null })
  const [passed, again] = [check(), check()]
  writeFiles(dir, { 'web/e2e/support/open.ts': 'export const open = async (n) => n + 2\n' })
  const [changed, after] = [check(), check()]
  writeFiles(dir, { 'web/e2e/support/open.ts': 'export const open = async (n) => n\n' })
  const back = check()

  // Then the whole suite runs until it passed on what is there, and not again before that differs
  assert.deepEqual([failed, passed, again, changed, after, back].map(({ suite }) => suite), [['whole'], ['whole'], [], ['whole'], [], ['whole']])
  assert.equal(failed.status, 1)
  assert.match(passed.out, /end-to-end tests: all of them, since web\/e2e\/support\/open\.ts and web\/playwright\.config\.ts changed and no whole run has passed on them\n/)
})

test('before simplify the suite does not run, and that run is no pass for a judge', () => {
  // Given a branch whose list names an end-to-end test, planned with simplify, and planned without
  const { dir, check } = project(SOURCE, { listed: ['greets'] })
  const plan = (at) => runScript(SIGN_OFF, at, ['--full']).stdout
  const planned = plan(dir)
  const without = plan(project(SOURCE, { gates: ['code-review'] }).dir)

  // When the check the plan names first runs, a brief is asked for, and the check runs after simplify
  const before = check('--before-simplify')
  const passed = lastCheck(dir).passed
  const brief = runScript(join(SCRIPTS, 'brief.mjs'), dir, ['adversary', ...['what', 'issue', 'parent', 'files'].flatMap((slot) => ['--slot', `${slot}=none`])])
  const after = check()

  // Then only the plan with simplify names the flag, the first run left the suite out and allowed no brief, and the second ran it and passes
  assert.match(planned, /^ {2}run: node \S+ check --before-simplify$/m)
  assert.match(planned, /^ {2}and after simplify, before the judges: node \S+ check$/m)
  assert.doesNotMatch(without, /before-simplify/)
  assert.deepEqual([before.status, before.suite, passed], [0, [], null])
  assert.match(before.out, /end-to-end tests: not before simplify, which changes the code they would run on\n/)
  assert.ok(existsSync(join(dir, 'web/unit.ran')))
  assert.match(before.out, /^web-e2e \(web\): left out, nothing ran$/m)
  assert.deepEqual(readEvents(join(dir, '.git/skrymer-ai/events/42.jsonl')).filter(({ type, tests }) => type === 'check' && tests).map(({ tests, exit }) => [tests, exit]), [['before simplify', undefined], ['related', 0]])
  assert.match(brief.out, /ran before simplify and left the end-to-end tests out/)
  assert.deepEqual([after.suite, lastCheck(dir).passed], [[[GREETS]], true])
})

test("a check the project gives itself is never cut, before simplify either, and the output says it isn't marked", () => {
  // Given a project whose web-e2e stack has a check of its own
  const { dir, check } = project(SOURCE, { listed: ['greets'], own: [['pnpm', 'exec', 'playwright', 'test']] })

  // When the check runs before simplify
  const { status, out, suite } = check('--before-simplify')

  // Then the suite ran whole, the output says why, and the run counts as passed
  assert.equal(status, 0, out)
  assert.deepEqual(suite, ['whole'])
  assert.match(out, /end-to-end tests: all of them, since the project gives this stack its own `check`, where no command is marked as the end-to-end one\n/)
  assert.equal(lastCheck(dir).passed, true)
})

test('each pack that marks an end-to-end command marks one of its check, whose files its own runner declares, and leaves CI the whole', async () => {
  // Given a project of the two packs that have one, and a backend
  const dir = gitProject({
    '.claude/skrymer-ai.config.mjs': "export default { stacks: { 'web-e2e': { roots: ['web'] }, desktop: { roots: ['desktop'] }, 'kotlin-spring': { roots: ['api'] } } }\n",
    'web/playwright.config.ts': '',
    'desktop/package.json': '{}\n',
    'api/build.gradle.kts': '',
  })

  // When its config is read
  const { config } = await loadConfig(dir, join(SCRIPTS, '..'))
  const [web, desktop, api] = ['web-e2e', 'desktop', 'kotlin-spring'].map((pack) => config.check.find((stack) => stack.pack === pack))

  // Then each mark is a command of the check, which stays whole, picks tests by a pattern, and reads the files its runner does
  for (const [stack, runner] of [[web, 'playwright'], [desktop, 'electron']]) {
    assert.ok(stack.run.some((words) => words.join(' ') === stack.endToEnd.command.join(' ')))
    assert.ok(stack.run.every((words) => !words.includes('{tests}')))
    assert.deepEqual(stack.endToEnd.related, [...stack.endToEnd.command, '-g', '{tests}'])
    assert.deepEqual(stack.endToEnd.files, config.runners.find((each) => each.runner === runner).files)
  }
  assert.equal(api.endToEnd, undefined)
})
