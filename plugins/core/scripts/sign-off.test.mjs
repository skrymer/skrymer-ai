import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gitProject, runScript } from './git-fixture.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'sign-off.mjs')

const configOf = (body) => `import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig(${body})\n`

/** A check command that records it ran in the root, then exits with [code] after printing [said]. */
const checkThat = (name, code = 0, said = `${name} ok`) => ['node', '-e', `require('fs').writeFileSync('${name}.ran', ''); console.log(${JSON.stringify(said)}); process.exit(${code})`]

/** kotlin-spring under api, react under web and web-e2e under e2e, with [signOff] and each check given by [checks]. */
function project(branch, { signOff, api = [checkThat('api-build')], web = [checkThat('web-lint'), checkThat('web-test')] } = {}) {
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
    },
    branch
  )
}

const KOTLIN_CHANGE = { 'api/src/main/kotlin/acme/Order.kt': 'package acme\n\nclass Order(val id: Int)\n' }

test('the plan lists the gates a config selects in core’s order, whatever order the config lists them in', () => {
  // Given a config selecting verify, check-adrs and simplify, in that order
  const dir = project(KOTLIN_CHANGE, { signOff: `{ gates: ['verify', 'check-adrs', 'simplify'] }` })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir)

  // Then exactly those gates are numbered in core's order, and the rest are named as not selected
  assert.equal(status, 0, out)
  const gates = [...out.matchAll(/^ {2}\d\. (\S+)/gm)].map((match) => match[1])
  assert.deepEqual(gates, ['simplify', 'check-adrs', 'verify'])
  assert.match(out, /^ {2}not selected: mutation, code-review, design-review, security, language$/m)
})

test('the plan runs verify over each web-e2e stack even when the gates leave it out, and says it is fixed', () => {
  // Given a config with a web-e2e root whose gates leave verify out
  const dir = project(KOTLIN_CHANGE, { signOff: `{ gates: ['simplify'] }` })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir)

  // Then verify is numbered after simplify, marked fixed for a web app, and not among the unselected
  assert.equal(status, 0, out)
  assert.match(out, /^ {2}2\. verify {8}web-e2e \(e2e\) — fixed: a web app's acceptance criteria are walked in a browser$/m)
  assert.doesNotMatch(out, /not selected:.*verify/)
})

test('the plan names the fixed core, which runs whatever gates are selected', () => {
  // Given a config selecting a single gate
  const dir = project(KOTLIN_CHANGE, { signOff: `{ gates: ['simplify'] }` })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir)

  // Then the adversary, acceptance ledger, resolutions pass and retro are still named
  assert.equal(status, 0, out)
  assert.match(out, /^fixed core, in every sign-off: adversary, acceptance ledger, resolutions pass, retro$/m)
})

test('the plan names each engine gate’s stacks, from the enabled packs that provide its engine', () => {
  // Given no signOff, so every gate whose engine is available runs
  const dir = project(KOTLIN_CHANGE)

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir)

  // Then mutation runs per stack with a mutation engine, and verify per stack with a verify engine
  assert.equal(status, 0, out)
  assert.match(out, /^ {2}2\. mutation {6}kotlin-spring \(api\), react \(web\)$/m)
  assert.match(out, /^ {2}6\. verify {8}web-e2e \(e2e\) — fixed/m)
})

test('the plan names the check each touched stack runs before any agent, and the untouched ones it skips', () => {
  // Given a branch changing Kotlin source only
  const dir = project(KOTLIN_CHANGE)

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir)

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
  const { status, out } = runScript(SCRIPT, dir)

  // Then it stops with the config's error naming the valid gates
  assert.equal(status, 1)
  assert.match(out, /^ {2}signOff\.gates: there is no gate "lint"\. Gates: simplify, mutation, code-review, design-review, security, check-adrs, language, verify\.$/m)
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
  const { status, out } = runScript(SCRIPT, dir)

  // Then it stops with the error saying no enabled pack provides verify, and how to fix that
  assert.equal(status, 1)
  assert.match(out, /^STOP: the project config has errors:$/m)
  assert.match(out, /^ {2}signOff\.gates: no enabled pack provides a verify engine\. Enable a stack whose pack has one, or drop "verify" from the gates\.$/m)
})

test('a diagrams doc that does not exist stops the plan, naming it', () => {
  // Given a project whose signOff.diagrams names a doc that was deleted
  const dir = project(KOTLIN_CHANGE, { signOff: `{ diagrams: ['docs/GONE.md'] }` })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir)

  // Then it stops on the missing doc, since the diagram auditor has nothing to read
  assert.equal(status, 1)
  assert.match(out, /^STOP: signOff\.diagrams: "docs\/GONE\.md" does not exist in the project\. Fix the path or drop it from the config\.$/m)
})

test('a branch with no change stops the plan, since nothing is there to sign off', () => {
  // Given a feature branch with nothing changed since its base
  const dir = project({})

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir)

  // Then it stops and says so
  assert.equal(status, 1)
  assert.match(out, /^STOP: the branch holds no change since [0-9a-f]{7}, so there is nothing to sign off\.$/m)
})

test('the plan turns the diagram auditor on for the docs signOff.diagrams names, and says when it is off', () => {
  // Given one project naming an architecture doc for the auditor and one naming none
  const on = project({ ...KOTLIN_CHANGE, 'docs/ARCHITECTURE.md': '# Acme\n' }, { signOff: `{ diagrams: ['docs/ARCHITECTURE.md'] }` })
  const off = project(KOTLIN_CHANGE)

  // When each plans
  const [a, b] = [on, off].map((dir) => runScript(SCRIPT, dir).out)

  // Then the first names the auditor and its doc, and the second says it is off
  assert.match(a, /^diagram auditor, in the judging message: docs\/ARCHITECTURE\.md$/m)
  assert.match(b, /^diagram auditor: off \(signOff\.diagrams names no doc\)$/m)
})

test('the plan names the playbooks the design reviewer judges against, from the skill rules the changed files match', () => {
  // Given a branch changing Kotlin source, and one changing only a doc, both with design-review selected by default
  const kotlin = project(KOTLIN_CHANGE)
  const doc = project({ 'docs/NOTES.md': '# Notes\n' })

  // When each plans
  const [a, b] = [kotlin, doc].map((dir) => runScript(SCRIPT, dir).out)

  // Then the first names the backend playbook its file's rule requires, the second says no rule covers its files, and both name core's principles
  assert.match(a, /^design reviewer, in the judging message: playbooks kotlin-spring:backend-dev$/m)
  assert.match(b, /^design reviewer, in the judging message: no skill rule covers the changed files$/m)
  for (const out of [a, b]) {
    const [, principles] = out.match(/^ {2}principles: (.+)$/m) ?? []
    assert.ok(principles?.endsWith('/core/reference/design-principles.md') && existsSync(principles), out)
  }
})

test('the plan names no design reviewer when design-review is not selected', () => {
  // Given a config whose gates leave design-review out
  const dir = project(KOTLIN_CHANGE, { signOff: `{ gates: ['simplify'] }` })

  // When the plan runs
  const { out } = runScript(SCRIPT, dir)

  // Then no design reviewer line is printed
  assert.doesNotMatch(out, /^design reviewer/m)
})

test('a branch that changes only files outside every root checks every stack, since they may all depend on them', () => {
  // Given a branch that changes only the root lockfile and a shared package beside the roots
  const dir = project({ 'pnpm-lock.yaml': 'lockfileVersion: 9\n', 'packages/shared/money.ts': 'export const cents = 100\n' })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir)

  // Then no stack is skipped, and the check is offered
  assert.equal(status, 0, out)
  assert.doesNotMatch(out, /SKIP/)
  assert.match(out, /^ {2}kotlin-spring \(api\): node /m)
  assert.match(out, /^ {2}run: node \S+sign-off\.mjs check$/m)
})

test('docs outside every root, such as an ADR or the glossary, touch no stack', () => {
  // Given a branch that changes a web file, an ADR and CONTEXT.md
  const dir = project({ 'web/src/utils/cart.ts': 'export const total = 1\n', 'docs/adr/0002-carts.md': '# Carts\n', 'CONTEXT.md': '# Shop\n' })

  // When the plan runs
  const { status, out } = runScript(SCRIPT, dir)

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
  const { status, out } = runScript(SCRIPT, dir)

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
