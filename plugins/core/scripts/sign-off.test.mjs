import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readEvents } from './events.mjs'
import { git, gitProject, runScript, writeFiles } from './git-fixture.mjs'
import { filesAtLimit } from './repeated-fixes.mjs'
import { codeNow, lastCheck, lastPlan, saveAudited, savePlan, saveRound, treeOf } from './sign-off-state.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'sign-off.mjs')

const configOf = (body) => `import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig(${body})\n`

/** A check command that records it ran in the root, then exits with [code] after printing [said]. */
const checkThat = (name, code = 0, said = `${name} ok`) => ['node', '-e', `require('fs').writeFileSync('${name}.ran', ''); console.log(${JSON.stringify(said)}); process.exit(${code})`]

/** kotlin-spring under api, react under web and web-e2e under e2e, with [signOff], each check given by [checks] and [base] files on top. */
function project(branch, { signOff, api = [checkThat('api-build')], web = [checkThat('web-lint'), checkThat('web-test')], base = {} } = {}) {
  const stacks = `{ 'kotlin-spring': { roots: ['api'], check: ${JSON.stringify(api)} }, react: { roots: ['web'], check: ${JSON.stringify(web)} }, 'web-e2e': { roots: ['e2e'] } }`
  return gitProject(
    {
      '.claude/skrymer-ai.config.mjs': configOf(`{ stacks: ${stacks}${signOff ? `, signOff: ${signOff}` : ''} }`),
      '.gitignore': '*.ran\n',
      'api/build.gradle.kts': '',
      'api/src/main/kotlin/acme/Order.kt': 'package acme\n\nclass Order\n',
      'web/package.json': '{ "dependencies": { "react": "^19.0.0" } }\n',
      'web/src/utils/cart.ts': 'export const total = 0\n',
      'e2e/playwright.config.ts': '',
      ...base,
    },
    branch
  )
}

const KOTLIN_CHANGE = { 'api/src/main/kotlin/acme/Order.kt': 'package acme\n\nclass Order(val id: Int)\n' }

test('the plan lists the gates a config selects in core’s order, whatever order the config lists them in', () => {
  // Given a config selecting verify, check-adrs and simplify, in that order
  const dir = project(KOTLIN_CHANGE, { signOff: `{ gates: ['verify', 'check-adrs', 'simplify'] }` })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir, ['--full'])

  // Then exactly those gates are numbered in core's order, and the rest are named as not selected
  assert.equal(status, 0, out)
  const gates = [...out.matchAll(/^ {2}\d\. (\S+)/gm)].map((match) => match[1])
  assert.deepEqual(gates, ['simplify', 'check-adrs', 'verify'])
  assert.match(out, /^ {2}not selected: code-review, design-review, security, language, mutation$/m)
})

test('the plan runs verify over each web-e2e stack even when the gates leave it out, and says it is fixed', () => {
  // Given a config with a web-e2e root whose gates leave verify out
  const dir = project(KOTLIN_CHANGE, { signOff: `{ gates: ['simplify'] }` })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir, ['--full'])

  // Then verify is numbered after simplify, naming the stack's verify skill, marked fixed, and not among the unselected
  assert.equal(status, 0, out)
  assert.match(out, /^ {2}2\. verify {8}web-e2e \(e2e\) by core:verify-walker with \/web-e2e:verify — fixed: an app's acceptance criteria are walked in the running app$/m)
  assert.doesNotMatch(out, /not selected:.*verify/)
})

test('a branch changing only the OpenAPI document a frontend generates its client from runs the frontend\'s check too', () => {
  // Given a frontend regenerating its client from the backend's committed document, and a branch changing only that document
  const base = { 'api/openapi.json': '{}\n', 'web/package.json': JSON.stringify({ scripts: { 'generate:api': 'openapi-ts' } }), 'web/openapi-ts.config.ts': 'export default { input: "../api/openapi.json", output: "src/api/generated" }\n' }
  const dir = project({ 'api/openapi.json': '{"paths":{}}\n' }, { base })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir, ['--full'])

  // Then the frontend's check is named beside the backend's, not skipped as untouched
  assert.equal(status, 0, out)
  assert.match(out, /^ {2}react \(web\): node -e /m)
  assert.match(out, /^ {2}kotlin-spring \(api\): node -e /m)
})

const NO_ISSUE = /^no issue: neither the branch nor --issue names one, and the change touches (.+), which a user sees/m

test('the plan of a change a user sees with no issue says to offer one, and once an issue is known or a judge briefed no longer does', () => {
  // Given a change to the frontend and the backend on a branch that names no issue
  const change = { ...KOTLIN_CHANGE, 'web/src/utils/cart.ts': 'export const total = 1\n' }
  const dir = project(change)
  const named = project(change)
  git(named, 'switch', '-qc', '12-cart')

  // When it is planned, planned with its issue, planned on a branch naming one, and planned again once a judge was briefed
  const bare = runScript(SCRIPT, dir, [])
  const given = runScript(SCRIPT, dir, ['--issue', '12', '--issue', 'docs/issues/13-tax.md'])
  const branch = runScript(SCRIPT, named, [])
  saveRound(dir, 'code-reviewer', 'code-reviewer', git(dir, 'rev-parse', 'HEAD'))
  const briefed = runScript(SCRIPT, dir, [])

  // Then only the first names the frontend, the question and where to read on, and it goes on all the same
  assert.equal(bare.status, 0, bare.out)
  assert.equal(NO_ISSUE.exec(bare.out)?.[1], 'react (web)')
  assert.match(bare.out, /"Should I file an issue for this change first\?"/)
  assert.match(bare.out, /references\/no-issue\.md/)
  for (const { status, out } of [given, branch, briefed]) {
    assert.equal(status, 0, out)
    assert.doesNotMatch(out, NO_ISSUE)
  }
})

test('the plan of an issue-less change no user sees offers no issue', () => {
  // Given issue-less branches changing only the backend, and only a frontend's test and its docs
  const backend = project(KOTLIN_CHANGE)
  const tests = project({ 'web/src/utils/cart.test.ts': "test('total', () => {})\n", 'web/NOTES.md': 'Notes\n' })

  // When each is planned
  const plans = [backend, tests].map((dir) => runScript(SCRIPT, dir, []))

  // Then neither offers one
  for (const { status, out } of plans) {
    assert.equal(status, 0, out)
    assert.doesNotMatch(out, NO_ISSUE)
  }
})

test('the plan names the fixed core, which runs whatever gates are selected', () => {
  // Given a config selecting a single gate
  const dir = project(KOTLIN_CHANGE, { signOff: `{ gates: ['simplify'] }` })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir, ['--full'])

  // Then the test weakening check, adversary, acceptance ledger, resolutions pass and conformance check are still named
  assert.equal(status, 0, out)
  assert.match(out, /^fixed core, in every sign-off: test weakening, adversary, acceptance ledger, resolutions pass, conformance check$/m)
})

test('the plan has the conformance auditor and the retro due once per skrymer-ai release, and whenever --audit asks', () => {
  // Given a project never audited
  const dir = project(KOTLIN_CHANGE)
  const auditOf = (...args) => /^conformance auditor and retro: (.*)$/m.exec(runScript(SCRIPT, dir, ['--full', ...args]).out)?.[1]
  const { version } = JSON.parse(readFileSync(join(dirname(SCRIPT), '..', '.claude-plugin', 'plugin.json'), 'utf8'))

  // When it is planned before and after this release audited it, on this branch and on the next one, and asked for the audit
  const first = auditOf()
  saveAudited(dir, version)
  const again = auditOf()
  git(dir, 'switch', '-qc', 'next')
  const next = auditOf()
  const asked = auditOf('--audit')
  git(dir, 'switch', '-qc', 'after')
  saveAudited(dir, '0.0.1')
  const upgraded = auditOf()

  // Then they are due the first time, for the rest of that sign-off, when asked, and after an upgrade
  for (const due of [first, again, asked, upgraded]) assert.equal(due, 'due, once the change is pushed')
  assert.equal(next, `not due, this project was audited at skrymer-ai ${version} (--audit runs them anyway)`)
})

test('a sign-off that ends without the audit its plan made due says so', () => {
  // Given a planned sign-off that audits
  const dir = project(KOTLIN_CHANGE)
  runScript(SCRIPT, dir, ['--audit'])

  // When it is ended with neither run, and then ended again with none planned, and with both run
  const [first, second] = [runScript(SCRIPT, dir, ['done']).out, runScript(SCRIPT, dir, ['done']).out]

  runScript(SCRIPT, dir, ['--audit'])
  for (const judge of ['conformance-auditor', 'retro-miner']) saveRound(dir, judge, judge, git(dir, 'rev-parse', 'HEAD'))
  const both = runScript(SCRIPT, dir, ['done']).out

  // Then only the first says the next one owes both
  assert.doesNotMatch(both, /ran without/)
  assert.match(first, /the plan made the conformance auditor and the retro due, and this sign-off ran without/)
  assert.doesNotMatch(second, /ran without/)
})

test('the plan names the test weakening check to run before the judging message', () => {
  // Given a config selecting a single gate
  const dir = project(KOTLIN_CHANGE, { signOff: `{ gates: ['simplify'] }` })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir, ['--full'])

  // Then it prints the command that lists the tests the branch weakened, run before any judge
  assert.equal(status, 0, out)
  assert.match(out, new RegExp(`^test weakening, before the judging message: node ${join(dirname(SCRIPT), 'test-weakening.mjs').replace(/[.]/g, '\\.')}$`, 'm'))
})

test('the plan names each engine gate’s stacks, from the enabled packs that provide its engine', () => {
  // Given no signOff, so every gate whose engine is available runs
  const dir = project(KOTLIN_CHANGE)

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir, ['--full'])

  // Then mutation runs per stack with a mutation engine, and verify per stack with a verify engine
  assert.equal(status, 0, out)
  assert.match(out, /^ {2}6\. mutation {6}kotlin-spring \(api\), react \(web\)$/m)
  assert.match(out, /^ {2}5\. verify {8}web-e2e \(e2e\) by core:verify-walker with \/web-e2e:verify — fixed/m)
})

test('the plan names the check each touched stack runs before any agent, and the untouched ones it skips', () => {
  // Given a branch changing Kotlin source only
  const dir = project(KOTLIN_CHANGE)

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir, ['--full'])

  // Then kotlin-spring's check is named and react is skipped as untouched
  assert.equal(status, 0, out)
  assert.match(out, /^ {2}kotlin-spring \(api\): node -e /m)
  assert.match(out, /^ {2}react \(web\): SKIP — the branch changed nothing under web$/m)
  assert.match(out, /^ {2}run: node \S*sign-off\.mjs check$/m)
})

test('check runs each touched stack’s commands in its root and passes when they do', () => {
  // Given a branch changing a Kotlin file and a React file
  const dir = project({ ...KOTLIN_CHANGE, 'web/src/utils/cart.ts': 'export const total = 1\n' })

  // When the check runs
  const { status, out } = runScript(SCRIPT, dir, ['check'])

  // Then every command ran in its stack's root, and the check passes
  assert.equal(status, 0, out)
  for (const ran of ['api/api-build.ran', 'web/web-lint.ran', 'web/web-test.ran']) assert.ok(existsSync(join(dir, ran)), `${ran} should exist`)
  assert.match(out, /^kotlin-spring \(api\): passed$/m)
  assert.match(out, /^react \(web\): passed$/m)
})

test('check leaves a stack the branch did not touch alone', () => {
  // Given a branch changing Kotlin source only
  const dir = project(KOTLIN_CHANGE)

  // When the check runs
  const { status, out } = runScript(SCRIPT, dir, ['check'])

  // Then react's commands never ran
  assert.equal(status, 0, out)
  assert.ok(!existsSync(join(dir, 'web/web-lint.ran')))
})

test('a failing check stops the sign-off, showing the failure and keeping the whole output in a log', () => {
  // Given a react lint that fails, ahead of its tests
  const dir = project({ 'web/src/utils/cart.ts': 'export const total = 1\n' }, { web: [checkThat('web-lint', 2, 'cart.ts: 1 problem'), checkThat('web-test')] })

  // When the check runs
  const { status, out } = runScript(SCRIPT, dir, ['check'])

  // Then it stops before the stack's later commands, quoting the failure and naming the log
  assert.equal(status, 1)
  assert.ok(!existsSync(join(dir, 'web/web-test.ran')), 'the tests should not run after a failed lint')
  assert.match(out, /^react \(web\): FAILED, exit 2: node -e /m)
  assert.match(out, /^ {4}cart\.ts: 1 problem$/m)
  const log = /log: (\S+)/.exec(out)?.[1]
  assert.match(readFileSync(log, 'utf8'), /cart\.ts: 1 problem/)
  assert.match(out, /^STOP: the build fails for react \(web\)\. Fix it before the sign-off spawns any agent\.$/m)
})

test('a config with errors stops the plan, naming each error', () => {
  // Given a config selecting a gate core has no such name for
  const dir = project(KOTLIN_CHANGE, { signOff: `{ gates: ['lint'] }` })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir, ['--full'])

  // Then it stops with the config's error naming the valid gates
  assert.equal(status, 1)
  assert.match(out, /^ {2}signOff\.gates: there is no gate "lint"\. Gates: simplify, code-review, design-review, security, check-adrs, language, verify, mutation\.$/m)
})

test('an engine gate no enabled pack provides stops the plan, naming the fix', () => {
  // Given a config selecting verify while enabling only kotlin-spring, which brings no verify engine
  const dir = gitProject(
    {
      '.claude/skrymer-ai.config.mjs': configOf(`{ stacks: { 'kotlin-spring': { roots: ['api'] } }, signOff: { gates: ['mutation', 'verify'] } }`),
      'api/build.gradle.kts': '',
      'api/src/main/kotlin/acme/Order.kt': 'package acme\n\nclass Order\n',
    },
    KOTLIN_CHANGE
  )

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir, ['--full'])

  // Then it stops with the error saying no enabled pack provides verify, and how to fix that
  assert.equal(status, 1)
  assert.match(out, /^STOP: the project config has errors:$/m)
  assert.match(out, /^ {2}signOff\.gates: no enabled pack provides a verify engine\. Enable a stack whose pack has one, or drop "verify" from the gates\.$/m)
})

test('a diagrams doc that does not exist stops the plan, naming it', () => {
  // Given a project whose signOff.diagrams names a doc that was deleted
  const dir = project(KOTLIN_CHANGE, { signOff: `{ diagrams: ['docs/GONE.md'] }` })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir, ['--full'])

  // Then it stops on the missing doc, since the diagram auditor has nothing to read
  assert.equal(status, 1)
  assert.match(out, /^STOP: signOff\.diagrams: "docs\/GONE\.md" does not exist in the project\. Fix the path or drop it from the config\.$/m)
})

test('a branch with no change stops the plan, since nothing is there to sign off', () => {
  // Given a feature branch with nothing changed since its base
  const dir = project({})

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir, ['--full'])

  // Then it stops and says so
  assert.equal(status, 1)
  assert.match(out, /^STOP: the branch holds no change since [0-9a-f]{7}, so there is nothing to sign off\.$/m)
})

test('a branch that still holds a prototype stops the plan and the check, naming each file', () => {
  // Given a branch that adds a prototype beside a component and one in a prototype folder
  const dir = project({ 'web/src/utils/cart.prototype.ts': 'export {}\n', 'web/src/prototype/basket.ts': 'export {}\n' })

  // When the plan, then the check, runs
  const plan = runScript(SCRIPT, dir, ['--full'])
  const check = runScript(SCRIPT, dir, ['check'])

  // Then each stops, naming both files and the way out, and the check builds nothing
  for (const { status, out } of [plan, check]) {
    assert.equal(status, 1, out)
    assert.match(out, /^STOP: the branch still holds prototype code: web\/src\/prototype\/basket\.ts, web\/src\/utils\/cart\.prototype\.ts\. Delete it, or rewrite what it settled under TDD, before signing off\.$/m)
  }
  assert.equal(existsSync(join(dir, 'web', 'web-lint.ran')), false)
})

test('the plan and the check stop on what the branch check finds, before any build or judge', () => {
  // Given a branch that adds a second ADR of one number and leaves a tagged debug log
  const dir = project({ 'docs/adr/0001-b.md': '# B\n', 'web/src/utils/cart.ts': `console.log('[DEBUG${'-'}a4f2]')\n` }, { base: { 'docs/adr/0001-a.md': '# A\n' } })

  // When each runs
  const results = [[], ['check']].map((args) => runScript(SCRIPT, dir, args))

  // Then both stop, naming the two, and no check command ran
  for (const { status, out } of results) {
    assert.equal(status, 1)
    assert.match(out, /^STOP: the branch check fails, .*\n {2}- docs\/adr\/0001-b\.md: ADR 0001 is already 0001-a\.md, .*\n {2}- web\/src\/utils\/cart\.ts:1: \[DEBUG-a4f2\] tags a temporary debug log/m)
  }
  assert.equal(existsSync(join(dir, 'web/web-lint.ran')), false)
})

test('a prototype already on the base stops the plan too, since the branch still holds it', () => {
  // Given a base holding a prototype, and a branch that only changes the component
  const dir = project({ 'web/src/utils/cart.ts': 'export const total = 1\n' }, { base: { 'web/src/utils/cart.prototype.ts': 'export {}\n' } })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir, ['--full'])

  // Then it stops, naming the prototype
  assert.equal(status, 1, out)
  assert.match(out, /^STOP: the branch still holds prototype code: web\/src\/utils\/cart\.prototype\.ts\./m)
})

test('a project that turns the prototype convention off signs off a file named like a prototype', () => {
  // Given a project with tdd.prototypes empty, whose branch adds a file in a prototype package
  const dir = gitProject(
    { '.claude/skrymer-ai.config.mjs': configOf(`{ stacks: { react: { roots: ['web'] } }, tdd: { prototypes: [] } }`), 'web/package.json': '{ "dependencies": { "react": "^19.0.0" } }\n' },
    { 'web/src/prototype/chain.ts': 'export {}\n' }
  )

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir, ['--full'])

  // Then it plans the sign-off
  assert.equal(status, 0, out)
})

test('a branch that deletes a prototype signs off', () => {
  // Given a branch off a base holding a prototype, which deletes it and changes the component
  const dir = project({ 'web/src/utils/cart.prototype.ts': null, 'web/src/utils/cart.ts': 'export const total = 1\n' }, { base: { 'web/src/utils/cart.prototype.ts': 'export {}\n' } })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir, ['--full'])

  // Then it plans the sign-off
  assert.equal(status, 0, out)
})

test('the plan turns the diagram auditor on for the docs signOff.diagrams names, and says when it is off', () => {
  // Given one project naming an architecture doc for the auditor and one naming none
  const on = project({ ...KOTLIN_CHANGE, 'docs/ARCHITECTURE.md': '# Acme\n' }, { signOff: `{ diagrams: ['docs/ARCHITECTURE.md'] }` })
  const off = project(KOTLIN_CHANGE)

  // When each plans
  const [a, b] = [on, off].map((dir) => runScript(SCRIPT, dir, ['--full']).out)

  // Then the first names the auditor and its doc, and the second says it is off
  assert.match(a, /^diagram auditor, in the judging message: docs\/ARCHITECTURE\.md$/m)
  assert.match(b, /^diagram auditor: off \(signOff\.diagrams names no doc\)$/m)
})

test('a branch that changes only files outside every root checks every stack, since they may all depend on them', () => {
  // Given a branch that changes only the root lockfile and a shared package beside the roots
  const dir = project({ 'pnpm-lock.yaml': 'lockfileVersion: 9\n', 'packages/shared/money.ts': 'export const cents = 100\n' })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir, ['--full'])

  // Then no stack is skipped, and the check is offered
  assert.equal(status, 0, out)
  assert.doesNotMatch(out, /SKIP/)
  assert.match(out, /^ {2}kotlin-spring \(api\): node /m)
  assert.match(out, /^ {2}run: node \S+sign-off\.mjs check --before-simplify$/m)
})

test('docs outside every root, such as an ADR or the glossary, touch no stack', () => {
  // Given a branch that changes a web file, an ADR and CONTEXT.md
  const dir = project({ 'web/src/utils/cart.ts': 'export const total = 1\n', 'docs/adr/0002-carts.md': '# Carts\n', 'CONTEXT.md': '# Shop\n' })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir, ['--full'])

  // Then only web is checked
  assert.equal(status, 0, out)
  assert.match(out, /^ {2}kotlin-spring \(api\): SKIP — the branch changed nothing under api$/m)
  assert.doesNotMatch(out, /react \(web\): SKIP/)
})

test('in a project in a folder of its repo, a change to a build file at the repo’s top checks every stack', () => {
  // Given a repo whose project sits in apps/shop, on a branch that changes only the repo's lockfile
  const repo = gitProject(
    {
      'apps/shop/.claude/skrymer-ai.config.mjs': configOf(`{ stacks: { 'kotlin-spring': { roots: ['api'], check: ${JSON.stringify([checkThat('api-build')])} } } }`),
      'apps/shop/api/build.gradle.kts': '',
      'apps/shop/api/src/main/kotlin/acme/Order.kt': 'package acme\n',
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    },
    { 'pnpm-lock.yaml': "lockfileVersion: '9.0'\nimporters: {}\n" }
  )

  // When the plan runs in the project
  const { status, out } = runScript(SCRIPT, join(repo, 'apps', 'shop'))

  // Then the stack is checked
  assert.equal(status, 0, out)
  assert.match(out, /^ {2}kotlin-spring \(api\): node /m)
})

test('a touched web-e2e root runs the Playwright suite in the check', () => {
  // Given a branch that changes an e2e spec under the web-e2e root
  const dir = project({ 'e2e/cart.spec.ts': "test('cart', () => {})\n" })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir, ['--full'])

  // Then web-e2e's check is the Playwright suite
  assert.equal(status, 0, out)
  assert.match(out, /^ {2}web-e2e \(e2e\): .*\bexec\b.* playwright test$/m)
})

test('the check runs with Playwright told not to serve its report, so a failed suite ends', () => {
  // Given a web-e2e root whose check records what Playwright would read
  const record = ['node', '-e', "require('fs').writeFileSync('open.ran', String(process.env.PLAYWRIGHT_HTML_OPEN))"]
  const dir = gitProject(
    { '.claude/skrymer-ai.config.mjs': configOf(`{ stacks: { 'web-e2e': { roots: ['e2e'], check: [${JSON.stringify(record)}] } } }`), '.gitignore': '*.ran\n', 'e2e/playwright.config.ts': '' },
    { 'e2e/cart.spec.ts': "test('cart', () => {})\n" }
  )

  // When the check runs
  const { status, out } = runScript(SCRIPT, dir, ['check'])

  // Then Playwright was told never to open its report
  assert.equal(status, 0, out)
  assert.equal(readFileSync(join(dir, 'e2e', 'open.ran'), 'utf8'), 'never')
})

test('the check tells its commands they run in the sign-off, so a pack can hold the sign-off to what must be committed', () => {
  // Given a web-e2e root whose check records what it is told
  const record = ['node', '-e', "require('fs').writeFileSync('sign-off.ran', String(process.env.SKRYMER_AI_SIGN_OFF))"]
  const dir = gitProject(
    { '.claude/skrymer-ai.config.mjs': configOf(`{ stacks: { 'web-e2e': { roots: ['e2e'], check: [${JSON.stringify(record)}] } } }`), '.gitignore': '*.ran\n', 'e2e/playwright.config.ts': '' },
    { 'e2e/cart.spec.ts': "test('cart', () => {})\n" }
  )

  // When the check runs
  const { status, out } = runScript(SCRIPT, dir, ['check'])

  // Then its commands ran with SKRYMER_AI_SIGN_OFF set
  assert.equal(status, 0, out)
  assert.equal(readFileSync(join(dir, 'e2e', 'sign-off.ran'), 'utf8'), '1')
})

test('the plan and each check command are logged to the issue’s event log, the check with its exit code', () => {
  // Given a branch for issue 42 whose react lint fails after kotlin-spring's build passes
  const dir = project({ ...KOTLIN_CHANGE, 'web/src/utils/cart.ts': 'export const total = 1\n' }, { web: [checkThat('web-lint', 2), checkThat('web-test')] })
  git(dir, 'switch', '-qc', '42-cart-total')

  // When the plan and the check run
  runScript(SCRIPT, dir, [])
  runScript(SCRIPT, dir, ['check'])

  // Then the log holds the plan's gates and one check event per command run, with its exit
  const events = readEvents(join(dir, '.git', 'skrymer-ai', 'events', '42.jsonl'))
  assert.deepEqual(
    events.map(({ type, by, stack, exit }) => [type, by, stack, exit]),
    [
      ['sign-off-plan', 'sign-off', undefined, undefined],
      ['check', 'sign-off', 'kotlin-spring (api)', 0],
      ['check', 'sign-off', 'react (web)', 2],
    ]
  )
  assert.ok(Array.isArray(events[0].gates))
  assert.ok(events.slice(1).every(({ command, ms }) => command.startsWith('node -e ') && Number.isInteger(ms)))
})

test('the plan and the check leave what they found for the scripts after them, each on its own branch only', () => {
  // Given a branch changing Kotlin whose build passes, one whose build fails, and one changing a doc alone
  const passing = project(KOTLIN_CHANGE, { signOff: `{ gates: ['simplify', 'code-review'] }` })
  const failing = project(KOTLIN_CHANGE, { api: [checkThat('api-build', 1)] })
  const docs = project({ 'docs/notes.md': 'notes\n' })

  // When each is planned, and the first two checked
  for (const dir of [passing, failing, docs]) assert.equal(runScript(SCRIPT, dir, ['--full']).status, 0)
  const unchecked = lastCheck(passing)
  runScript(SCRIPT, passing, ['check'])
  runScript(SCRIPT, failing, ['check'])

  // Then the plan's gates are kept, only a branch with nothing to build passes without a check, and another branch sees none of it
  assert.deepEqual(lastPlan(passing), { gates: ['simplify', 'code-review', 'verify'], size: 'full', diagrams: false, audit: true })
  assert.equal(unchecked.passed, null)
  assert.deepEqual([passing, failing, docs].map((dir) => lastCheck(dir).passed), [true, false, true])
  git(passing, 'switch', '-qc', 'another')
  assert.deepEqual([lastPlan(passing), lastCheck(passing)], [null, null])
})

test('a new plan, or a check that never finished, leaves no earlier pass standing', () => {
  // Given a branch whose check passed
  const dir = project(KOTLIN_CHANGE)
  runScript(SCRIPT, dir, ['check'])
  const passed = lastCheck(dir).passed

  // When the plan runs again, and when a check is killed halfway
  runScript(SCRIPT, dir, ['--full'])
  const planned = lastCheck(dir).passed
  runScript(SCRIPT, dir, ['check'])
  writeFiles(dir, { '.claude/skrymer-ai.config.mjs': configOf(`{ stacks: { 'kotlin-spring': { roots: ['api'], check: [['sh', '-c', 'kill -9 $PPID']] } } }`) })
  runScript(SCRIPT, dir, ['check'])

  // Then neither counts as passed any more
  assert.deepEqual([passed, planned, lastCheck(dir).passed], [true, null, null])
})

test('--base measures a repo with no origin, and the plan passes it on', () => {
  // Given a branch in a repo whose origin is gone
  const dir = project(KOTLIN_CHANGE)
  git(dir, 'remote', 'remove', 'origin')

  // When the plan and the check run from main
  const plan = runScript(SCRIPT, dir, ['--base', 'main'])
  const check = runScript(SCRIPT, dir, ['check', '--base', 'main'])

  // Then the plan's commands name the base, and the check runs
  assert.match(plan.out, /test-weakening\.mjs --base main$/m)
  assert.match(plan.out, /^ {2}run: node \S*sign-off\.mjs check --base main$/m)
  assert.equal(check.status, 0, check.out)
})

test('two projects of one repo keep their plans and checks apart', () => {
  // Given a repo holding an api project and a web project
  const dir = gitProject({ 'api/a.kt': 'a\n', 'web/a.ts': 'a\n' })
  savePlan(join(dir, 'api'), { gates: ['code-review'], diagrams: false })

  // When the web project is planned after it
  savePlan(join(dir, 'web'), { gates: ['security'], diagrams: false })

  // Then each reads its own
  assert.deepEqual([lastPlan(join(dir, 'api')).gates, lastPlan(join(dir, 'web')).gates], [['code-review'], ['security']])
})

test('the code a check ran on reads the same once committed, the project’s docs aside, and differs after any other edit', () => {
  // Given a tree with an edit, a new file, a deleted one, a folder turned into a file, a link and a report outside the stack
  const dir = gitProject({ 'web/a.ts': 'a\n', 'web/gone.ts': 'gone\n', 'web/folder/b.ts': 'b\n', 'README.md': 'cart\n' })
  const roots = ['web']
  writeFiles(dir, { 'web/a.ts': 'b\n', 'web/new file.ts': 'new\n' })
  symlinkSync('a.ts', join(dir, 'web', 'link.ts'))
  rmSync(join(dir, 'web', 'gone.ts'))
  rmSync(join(dir, 'web', 'folder'), { recursive: true })
  writeFiles(dir, { 'web/folder': 'a file\n' })
  const before = codeNow(dir, roots)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'work')
  writeFiles(dir, { 'report.txt': 'scratch\n' })
  const committed = treeOf(dir, 'HEAD', roots)
  const beside = codeNow(dir, roots)

  // When a project doc, a page in a stack's docs folder, a mode and an untracked source file change in turn
  const after = (change) => (change(), codeNow(dir, roots).trees.includes(committed))
  const doc = after(() => writeFiles(dir, { 'README.md': 'the cart\n' }))
  const page = after(() => writeFiles(dir, { 'web/docs/Page.tsx': 'page\n' }))
  rmSync(join(dir, 'web', 'docs'), { recursive: true })
  const mode = after(() => chmodSync(join(dir, 'web', 'a.ts'), 0o755))
  chmodSync(join(dir, 'web', 'a.ts'), 0o644)
  const untracked = after(() => writeFiles(dir, { 'web/util.ts': 'util\n' }))

  // Then the commit holds the code read before it, a report or a project doc changes nothing, and each other change is seen
  assert.ok(before.trees.includes(committed))
  assert.deepEqual(before.untracked, ['web/folder', 'web/link.ts', 'web/new file.ts'])
  assert.ok(beside.trees.includes(committed))
  assert.deepEqual({ doc, page, mode, untracked }, { doc: true, page: false, mode: false, untracked: false })
})

/** A branch of issue 42 whose first judge was just briefed on its commit, with `fix`, which commits files and runs the check. */
function judged() {
  const dir = project({ ...KOTLIN_CHANGE, ...cart(1) }, { base: cart(0) })
  git(dir, 'switch', '-qc', '42-cart-total')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'Total the cart')
  const brief = () => saveRound(dir, 'code-reviewer', 'code-reviewer', git(dir, 'rev-parse', 'HEAD'))
  brief()
  const check = (...args) => runScript(SCRIPT, dir, ['check', ...args])
  const commit = (files, message) => {
    writeFiles(dir, files)
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', message)
  }
  const fix = (files, message, ...args) => (commit(files, message), check(...args))
  return { dir, brief, check, commit, fix }
}
const cart = (total, head = '// The cart') => ({ 'web/src/utils/cart.ts': `${head}\n\n\n\n\nexport const total = ${total}\n` })
const ran = (dir) => ['api', 'web'].flatMap((root) => ['api-build.ran', 'web-lint.ran'].filter((file) => existsSync(join(dir, root, file))))
const STOPS = /STOP: nothing was built: a source file has changed for the third time/

test('the check stops at a source file’s third change since the first judge’s brief, naming its commits, until it is told why', () => {
  // Given a file fixed after the first judge's brief in two checks, another fixed beside it once
  const { dir, check, fix } = judged()
  const two = [fix({ ...cart(2), 'api/src/main/kotlin/acme/Order.kt': 'package acme\n\nclass Order(val id: Long)\n' }, 'Widen the total'), fix(cart(3), 'Narrow the total')]
  for (const file of ['api/api-build.ran', 'web/web-lint.ran']) rmSync(join(dir, file))

  // When it is fixed a third time, checked again as it is, then with an answer, and once more with none
  const third = fix(cart(4), 'Widen it again')
  const passed = lastCheck(dir).passed
  const again = check()
  const built = ran(dir)
  const told = check('--why', 'The two widths share one track, so this fix sizes the track.')
  const after = check()

  // Then only the third stops, before any build, naming that file alone with its commits and what to give, and the answer runs it
  for (const { status, out } of [...two, told, after]) assert.equal(status, 0, out)
  for (const { status, out } of [third, again]) {
    assert.equal(status, 1)
    assert.match(out, STOPS)
    assert.match(out, /web\/src\/utils\/cart\.ts, changed at 3 checks:\n\s+[0-9a-f]{7,} Widen the total\n\s+[0-9a-f]{7,} Narrow the total\n\s+[0-9a-f]{7,} Widen it again\n/)
    assert.match(out, /check --why "<the root cause, and how this fix takes another approach>"/)
    assert.doesNotMatch(out, /Order\.kt|Total the cart/)
  }
  assert.deepEqual([passed, built], [null, []])
  assert.deepEqual(ran(dir), ['api-build.ran', 'web-lint.ran'])
  const events = readEvents(join(dir, '.git', 'skrymer-ai', 'events', '42.jsonl')).filter(({ type }) => type === 'repeated-fix')
  assert.deepEqual(events.map(({ files, why }) => ({ files, why })), [{ files: [{ file: 'web/src/utils/cart.ts', times: 3, way: 'cause' }], why: 'The two widths share one track, so this fix sizes the track.' }])
})

test('each further change to the file asks again, and a decision given as the reason has to be logged', () => {
  // Given a file whose third change was explained
  const { dir, check, fix } = judged()
  for (const total of [2, 3]) fix(cart(total), `Total ${total}`)
  assert.equal(fix(cart(4), 'Total 4', '--why', 'One root cause').status, 0)

  // When it changes once more without a commit, then is left to a decision that isn't logged, and to one that is
  writeFiles(dir, cart(5))
  const fourth = check()
  const unlogged = check('--why', 'D-1: left to #50')
  writeFiles(dir, { '.git/skrymer-ai/decisions/42.md': '# Decisions\n\n## D-1: Is a wide total cut?\n\n- **Decided:** left to #50\n' })
  const logged = check('--why', 'D-1: left to #50')

  // Then it stops until the decision is there
  assert.match(fourth.out, /cart\.ts, changed at 4 checks:[\s\S]*and what is not committed yet/)
  assert.match(unlogged.out, /STOP: --why names D-1, which is no logged decision/)
  assert.deepEqual([fourth.status, unlogged.status, logged.status], [1, 1, 0], logged.out)
})

test('tests, docs, generated files, a check with nothing new, a rebase and changes before the first judge don’t count', () => {
  // Given a branch checked three times before its first judge
  const { dir, brief, check, commit, fix } = judged()
  runScript(SCRIPT, dir, ['done'])
  for (const total of [2, 3, 4]) assert.equal(fix(cart(total), `Total ${total}`).status, 0)
  brief()

  // When files that are no source change in three checks, the file changes twice, the default branch changes it too, and nothing changes
  const others = (n) => ({ 'web/src/utils/cart.test.ts': `test ${n}\n`, 'web/README.md': `${n}\n`, 'web/src/api/generated/client.gen.ts': `export const n = ${n}\n`, 'api/src/generated/jooq/Cart.kt': `class Cart${n}\n`, 'api/openapi.json': `{ "n": ${n} }\n` })
  const quiet = [1, 2, 3].map((n) => fix(others(n), `Others ${n}`))
  const [once, twice] = [5, 6].map((total) => fix(cart(total), `Total ${total}`))
  git(dir, 'switch', '-qc', 'upstream', 'origin/main')
  commit(cart(0, '// The cart, on main'), 'On main')
  git(dir, 'push', '-q', 'origin', 'upstream:main')
  git(dir, 'switch', '-q', '42-cart-total')
  git(dir, 'fetch', '-q')
  git(dir, 'rebase', '-q', 'origin/main')
  const still = [check(), check()]
  const third = fix(cart(7), 'Total 7')

  // Then only the source file's third change since the brief stops, with the commits that made it
  for (const { status, out } of [...quiet, once, twice, ...still]) assert.equal(status, 0, out)
  assert.match(third.out, STOPS)
  assert.match(third.out, /cart\.ts, changed at 3 checks:\n\s+\S+ Total 5\n\s+\S+ Total 6\n\s+\S+ Total 7\n/)
  assert.doesNotMatch(third.out, /openapi|generated|test\.ts|README|Total 4|On main/i)
})

test('a new sign-off starts the count of changes again', () => {
  // Given a file changed twice since the first judge of a sign-off that is then over
  const { dir, brief, fix } = judged()
  for (const total of [2, 3]) fix(cart(total), `Total ${total}`)
  runScript(SCRIPT, dir, ['done'])

  // When the next one briefs its first judge and the file changes twice more, then a third time
  brief()
  const [one, two, three] = [4, 5, 6].map((total) => fix(cart(total), `Total ${total}`))

  // Then only its own third change stops
  assert.deepEqual([one.status, two.status, three.status], [0, 0, 1], one.out + two.out)
})

const CART = 'web/src/utils/cart.ts'
const PAST = /After 4 changes, what is still found in web\/src\/utils\/cart\.ts goes to a follow-up issue\. (Two|Three) ways are left:\n1\. Leave it/
/** Logs decisions [ids] on issue 42 in [dir]. */
const decide = (dir, ...ids) => writeFiles(dir, { '.git/skrymer-ai/decisions/42.md': `# Decisions\n\n${ids.map((id) => `## ${id}: Is a wide total cut?\n\n- **Decided:** fixed\n`).join('\n')}` })
/** A judged branch whose cart changed four times since, each passed by the check, the last two with a root cause. */
function atLimit() {
  const at = judged()
  for (const total of [2, 3]) assert.equal(at.fix(cart(total), `Total ${total}`).status, 0)
  for (const total of [4, 5]) assert.equal(at.fix(cart(total), `Total ${total}`, '--why', `Cause ${total}`).status, 0)
  return at
}
const answers = (dir) => readEvents(join(dir, '.git', 'skrymer-ai', 'events', '42.jsonl')).filter(({ type }) => type === 'repeated-fix').map(({ files, ruling }) => [files.map(({ times, way }) => `${times} ${way}`).join(), ruling])

test('from a file’s fifth change on, a root cause lets nothing through, and one new decision lets one change through', () => {
  // Given a file at its limit, and a decision cited for its fourth change
  const { dir, fix, check } = judged()
  for (const total of [2, 3]) fix(cart(total), `Total ${total}`)
  fix(cart(4), 'Total 4', '--why', 'Cause')
  decide(dir, 'D-1', 'D-2', 'D-3')
  const fourth = fix(cart(5), 'Total 5', '--why', 'D-1: left to #50')

  // When it changes a fifth time, checked with nothing, a root cause, the old decision and a new one, then a sixth with another
  const bare = fix(cart(6), 'Total 6')
  const cause = check('--why', 'Another root cause')
  const old = check('--why', 'D-1: left to #50')
  const built = lastCheck(dir).passed
  const fresh = check('--why', 'D-2: an ordinary total is cut')
  const again = fix(cart(7), 'Total 7', '--why', 'D-3: another ordinary total is cut')

  // Then only the new decision runs, once, and each stop says what is left to do
  assert.deepEqual([fourth, bare, cause, old, fresh, again].map(({ status }) => status), [0, 1, 1, 1, 0, 1], fresh.out)
  assert.equal(built, null)
  for (const { out } of [bare, cause, old]) assert.equal(PAST.exec(out)?.[1], 'Three', out)
  assert.doesNotMatch(bare.out, /the root cause, and how this fix/)
  assert.match(cause.out, /cart\.ts, changed at 5 checks: a root cause lets no change through/)
  assert.match(old.out, /D-1 was given for it before/)
  assert.match(again.out, /a decision took it past its limit once already/)
  assert.equal(PAST.exec(again.out)?.[1], 'Two', again.out)
  assert.deepEqual(answers(dir).map(([files]) => files), ['3 cause', '4 cause', '5 decision'])
  assert.deepEqual(filesAtLimit(dir), [{ file: CART, times: 5, past: [{ files: [CART], way: 'decision', cited: ['D-2'], ruling: undefined }] }])
})

test('past its limit a file back at a version a check passed on runs with no answer, and one only a refused run saw doesn’t', () => {
  // Given a file at its limit whose fifth and sixth versions were refused
  const { dir, fix } = atLimit()
  const refused = [6, 7].map((total) => fix(cart(total), `Total ${total}`))

  // When it goes back to the refused one, to the one it had, to an earlier one, and to the one the first judge had
  const seen = fix(cart(6), 'Total 6 again')
  const same = fix(cart(5), 'Back to 5')
  const earlier = fix(cart(3), 'Back to 3')
  const first = fix(cart(1), 'Back to 1')

  // Then only the versions that passed run, and the log says those were undone
  assert.deepEqual([...refused, seen, same, earlier, first].map(({ status }) => status), [1, 1, 1, 0, 0, 0], earlier.out)
  assert.deepEqual(answers(dir).map(([files]) => files), ['3 cause', '4 cause', '5 undone', '6 undone'])
})

test('a file’s third change asks for a root cause also where it goes back to a version that passed', () => {
  // Given a file changed twice since the judging began
  const { fix } = judged()
  for (const total of [2, 3]) fix(cart(total), `Total ${total}`)

  // When it goes back to the version before
  const back = fix(cart(2), 'Back to 2')

  // Then the check still asks why
  assert.equal(back.status, 1, back.out)
  assert.match(back.out, /the root cause, and how this fix/)
})

test('the repair of a failed build is no new change, and an answer holds until a check passes', () => {
  // Given a file at its limit, its fifth change let through by a decision, and a build that fails
  const { dir, fix, check } = atLimit()
  const config = readFileSync(join(dir, '.claude/skrymer-ai.config.mjs'), 'utf8')
  const building = (code) => writeFiles(dir, { '.claude/skrymer-ai.config.mjs': config.replaceAll(/process\.exit\(\d\)/g, `process.exit(${code})`) })
  decide(dir, 'D-1')
  building(1)
  const broken = fix(cart(6), 'Total 6', '--why', 'D-1: an ordinary total is cut')

  // When it is repaired twice, the second time with the build mended, and then changed again
  const repaired = fix(cart(7), 'Total 7')
  building(0)
  const passed = fix(cart(8), 'Total 8')
  const next = fix(cart(9), 'Total 9')

  // Then the repairs are asked nothing, and the next change is the sixth
  for (const { out } of [broken, repaired]) assert.match(out, /STOP: the build fails/)
  assert.equal(passed.status, 0, passed.out)
  assert.match(next.out, /cart\.ts, changed at 6 checks:/)
  assert.equal(check().status, 1)
})

test('the user’s ruling lets a change through only as a Ruling line of the issue holds it, each time anew', () => {
  // Given a file at its limit, changed again, and an issue with a ruling and other words of theirs
  const { dir, fix, check } = atLimit()
  writeFiles(dir, { '.git/issue.md': '# Totals\n\nKeep totals tidy.\n\n- **Ruling (2026-12-26):** Go on with the cart? "yes, fix **the** cart". \nauthor:\teve\nassociation:\tnone\n--\n- **Ruling (2026-12-26):** And this? "fix it all"\n' })
  const ruled = (words, ...args) => ['--ruling', words, ...args]
  const issue = ['--issue', '.git/issue.md']

  // When the check is given words no ruling holds, a stranger's, a part of the ruling, its question, none, no issue, a missing one, then the ruling, and the file changes again
  const wrong = fix(cart(6), 'Total 6', ...ruled('Keep totals tidy', ...issue))
  const unruled = ['fix it all', 'fix the cart', 'Go on with the cart?', ' '].map((words) => check(...ruled(words, ...issue)))
  const none = check(...ruled('yes, fix the cart'))
  const gone = check(...ruled('yes, fix the cart', '--issue', 'gone.md'))
  const right = check(...ruled('yes, fix the cart', ...issue))
  const next = fix(cart(7), 'Total 7')
  const twice = check(...ruled('yes, fix the cart', ...issue))

  // Then only the ruling's own words run it, and the next change asks again
  assert.deepEqual([wrong, ...unruled, none, gone, right, next, twice].map(({ status }) => status), [1, 1, 1, 1, 1, 1, 1, 0, 1, 0], right.out)
  for (const { out } of [wrong, ...unruled]) assert.match(out, /STOP: no Ruling line of \.git\/issue\.md ends in/)
  assert.match(none.out, /give its saved file too, --issue <file>/)
  assert.match(gone.out, /STOP: no issue at gone\.md/)
  assert.deepEqual(answers(dir).slice(2), [['5 ruling', 'yes, fix the cart'], ['6 ruling', 'yes, fix the cart']])
})

test('one check asks a root cause for one file and more for another past its limit', () => {
  // Given a file at its limit beside one changed twice
  const { dir, fix } = judged()
  const other = (n) => ({ 'web/src/utils/tax.ts': `export const tax = ${n}\n` })
  for (const total of [2, 3]) fix(cart(total), `Total ${total}`)
  for (const total of [4, 5]) fix({ ...cart(total), ...other(total) }, `Total ${total}`, '--why', 'Cause')
  decide(dir, 'D-1')

  // When both change again, checked with nothing, a root cause and a decision
  const bare = fix({ ...cart(6), ...other(6) }, 'Both')
  const [cause, decided] = ['The same cause', 'D-1: an ordinary total is cut'].map((why) => runScript(SCRIPT, dir, ['check', '--why', why]))

  // Then the root cause isn't enough for the one past its limit alone, and the log says what each took
  assert.match(bare.out, /the root cause, and how this fix/)
  assert.match(bare.out, PAST)
  assert.doesNotMatch(cause.out, /tax\.ts/)
  assert.deepEqual([cause.status, decided.status], [1, 0], decided.out)
  assert.deepEqual(answers(dir).at(-1)[0].split(',').sort(), ['3 cause', '5 decision'])
})
