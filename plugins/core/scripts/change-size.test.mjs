import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { changedOnBranch } from './branch.mjs'
import { sizeOf } from './change-size.mjs'
import { loadConfig } from './config.mjs'
import { git, gitProject, runScript, writeFiles } from './git-fixture.mjs'
import { auditedAt, lastPlan, saveRound } from './sign-off-state.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SIGN_OFF = join(HERE, 'sign-off.mjs')
const lines = (n, word = 'a') => Array.from({ length: n }, (_, i) => `const ${word}${i} = ${i}\n`).join('')

/** A project with a backend under `api`, a frontend under `web` and e2e tests, its branch changing [branch], with the project's [signOff] and [base] files. */
const project = (branch, { signOff = '{}', base = {} } = {}) =>
  gitProject(
    {
      '.claude/skrymer-ai.config.mjs': `export default { stacks: { 'kotlin-spring': { roots: ['api'], check: [['true']] }, react: { roots: ['web'], check: [['true']] }, 'web-e2e': { roots: ['e2e'], check: [['true']] } }, signOff: ${signOff} }\n`,
      'api/build.gradle.kts': '',
      'web/package.json': '{}\n',
      'web/src/cart.ts': lines(3),
      'e2e/playwright.config.ts': '',
      ...base,
    },
    branch
  )

/** The size of the change [dir]'s branch makes, with why. */
async function size(dir) {
  const { config, errors } = await loadConfig(dir, join(HERE, '..'))
  assert.equal(errors, undefined)
  return sizeOf(dir, changedOnBranch(dir, () => {}), config)
}

test('a change of 100 source lines is small and one of 101 is full, committed or not, tests and docs aside', async () => {
  // Given changes of 100 and 101 lines, each with tests and docs over the limit beside it, and one of 50 lines replaced and one more
  const aside = { 'web/src/cart.test.ts': lines(200), 'e2e/cart.spec.ts': lines(200), 'docs/guide.md': lines(200), 'web/README.md': lines(200) }
  const committed = project({ 'web/src/new.ts': lines(100), ...aside })
  git(committed, 'add', '-A')
  git(committed, 'commit', '-qm', 'x')
  const cases = [
    [project({ 'web/src/new.ts': lines(100), ...aside }), 100, 'small'],
    [project({ 'web/src/new.ts': lines(101), ...aside }), 101, 'full'],
    [committed, 100, 'small'],
    [project({ 'web/src/cart.ts': lines(50, 'b') }, { base: { 'web/src/cart.ts': lines(51) } }), 101, 'full'],
  ]
  for (const [dir, count, expected] of cases) {
    // When it is sized
    const { size: actual, lines: counted, reasons } = await size(dir)

    // Then only the longer ones are full
    assert.deepEqual([actual, counted], [expected, count], reasons.join())
  }
})

test('one line on the risk list makes a change full, and says which', async () => {
  // Given one-line changes of each kind, by path and by what the line says
  const cases = {
    'api/src/main/resources/db/migration/V2__x.sql': [/is a migration/],
    'api/src/main/kotlin/acme/SecurityConfig.kt': [/is authentication, authorisation or security/],
    'web/src/auth/useUser.ts': [/is authentication/],
    'web/package.json': [/is a dependency list/],
    'api/build.gradle.kts': [/is a dependency list/],
    'compose.yaml': [/is a build, deploy or release file/],
    '.github/workflows/ci.yml': [/is a build, deploy or release file/],
    'api/openapi.json': [/is an API's contract/],
    '.claude/skrymer-ai.config.mjs': [/is the config of the project's checks/, `export default { stacks: { react: { roots: ['web'] } } } // x\n`],
    'web/eslint.config.js': [/is the config of the project's checks/],
    'e2e/playwright.config.ts': [/is the config of the project's checks/],
    'web/src/api/generated/types.gen.ts': [/is on the react pack's risk list/],
    'api/src/main/resources/application-prod.yml': [/is on the kotlin-spring pack's risk list/],
    'api/src/main/kotlin/acme/CartController.kt': [/is on the kotlin-spring pack's risk list/],
    'web/src/billing/total.ts': [/is on the project's risk list/],
    'web/index.html': [/changes a line on the risk list: <meta http-equiv="Content-Security-Policy">/, '<meta http-equiv="Content-Security-Policy">\n'],
    'web/src/raw.tsx': [/changes a line on the risk list: dangerously/, 'dangerouslySetInnerHTML={{ __html }}\n'],
    'api/src/main/kotlin/acme/Cart.kt': [/changes a line on the risk list: @PreAuthorize/, '@PreAuthorize("x")\n'],
    'web/src/invite/authors.ts': [/changes a line on the risk list: user\.passwordHash/, 'user.passwordHash = encode(newPassword)\n'],
    'web/src/a.ts': [/changes a line on the risk list: const isAuth/, 'const isAuthenticated = true\n'],
    'api/src/main/kotlin/acme/Line.kt': [/changes a line on the risk list: @field:JsonProperty/, '@field:JsonProperty("total")\n'],
    'web/src/docs/Page.tsx': [/changes a line on the risk list: dangerously/, 'dangerouslySetInnerHTML={{ __html }}\n'],
    'web/nginx.conf': [/is a build, deploy or release file/],
    'vercel.json': [/is a build, deploy or release file/],
    'api/buildSrc/src/main/kotlin/Rules.kt': [/is a build, deploy or release file/],
    'web/.eslintrc': [/is the config of the project's checks/],
    'web/.prettierrc.toml': [/is the config of the project's checks/],
    'web/.eslintignore': [/is the config of the project's checks/],
    'e2e/package.json': [/is a dependency list/],
    'e2e/payments/pay.spec.ts': [/is on the project's risk list/],
    'web/src/rates/eu.ts': [/is on the project's risk list/],
    'tools/x.ts': [/is in no stack/],
    'web/logo.png': [/its lines can't be counted: web\/logo\.png is binary/, 'a\0b'],
  }
  for (const [file, [reason, text = 'x\n']] of Object.entries(cases)) {
    // When each is sized
    const found = await size(project({ [file]: text }, { signOff: "{ risky: ['./web/src/billing/**', 'web/src/rates', 'e2e/payments/**'] }" }))

    // Then it is full, for that reason
    assert.equal(found.size, 'full', file)
    assert.match(found.reasons.join('; '), reason)
  }
})

test('a file moved off a risky path, one outside the project and a client generated elsewhere are full, and names that only look risky are not', async () => {
  // Given a guard moved out of the auth folder, a project in a folder of a repo whose shared package changed, and a client in a folder of its own
  const moved = project({ 'web/src/auth/guard.ts': null, 'web/src/lib/guard.ts': lines(40) }, { base: { 'web/src/auth/guard.ts': lines(40) } })
  git(moved, 'add', '-A')
  const config = "export default { stacks: { react: { roots: ['web'], check: [['true']] } } }\n"
  const shop = { 'apps/shop/.claude/skrymer-ai.config.mjs': config, 'apps/shop/web/package.json': '{}\n' }
  const [shared, docs] = [{ 'packages/shared/money.ts': 'x\n' }, { 'packages/shared/README.md': 'x\n', 'docs/a.txt': 'x\n' }].map((beside) => join(gitProject(shop, { 'apps/shop/web/src/a.ts': 'x\n', ...beside }), 'apps/shop'))
  const client = project({ 'web/src/client/types.gen.ts': 'x\n' }, { base: { 'web/openapi-ts.config.ts': "export default { input: '../api/openapi.json', output: 'src/client' }\n" } })
  const plain = project({ 'web/src/InviteAuthor.ts': 'const invite = 1\n' })

  // When each is sized
  const [first, second, third, fourth, fifth] = await Promise.all([moved, shared, docs, client, plain].map(size))

  // Then each is full for its own reason, and docs outside and a plain name are small
  assert.match(first.reasons.join(), /web\/src\/auth\/guard\.ts is authentication/)
  assert.match(second.reasons.join(), /packages\/shared\/money\.ts is outside the project/)
  assert.match(fourth.reasons.join(), /types\.gen\.ts is on the react pack's risk list/)
  assert.deepEqual([third.reasons, fifth.reasons], [[], []])
})

test('an audit asked for on a small change isn’t the release’s', () => {
  // Given a small change planned with the audit, which ran
  const dir = project({ 'web/src/cart.ts': lines(4) })
  runScript(SIGN_OFF, dir, ['--audit'])
  for (const judge of ['conformance-auditor', 'retro-miner']) saveRound(dir, judge, judge, git(dir, 'rev-parse', 'HEAD'))

  // When it is done
  runScript(SIGN_OFF, dir, ['done'])

  // Then the next full one still owes it
  assert.equal(auditedAt(dir), null)
})

test('a line removed counts, a pack’s pattern holds only in its stack, and two stacks are full', async () => {
  // Given a guard removed, a Spring word in the frontend, and a line in each stack
  const guard = project({ 'api/src/main/kotlin/acme/Cart.kt': 'a\n' }, { base: { 'api/src/main/kotlin/acme/Cart.kt': 'a\n@PreAuthorize("x")\n' } })
  const word = project({ 'web/src/cors.md.ts': 'x\n', 'web/src/cart.ts': `${lines(3)}// permitAll\n` })
  git(word, 'clean', '-qf', 'web/src/cors.md.ts')
  const both = project({ 'web/src/cart.ts': 'x\n', 'api/src/main/kotlin/acme/Cart.kt': 'a\n' })

  // When each is sized
  const [first, second, third] = await Promise.all([guard, word, both].map(size))

  // Then only the frontend's is small
  assert.match(first.reasons.join(), /changes a line on the risk list: @PreAuthorize/)
  assert.deepEqual(second, { size: 'small', lines: 1, reasons: [] })
  assert.match(third.reasons.join(), /it changes source in 2 stacks: /)
})

const gatesIn = (out) => [...out.matchAll(/^ {2}\d\. (\S+)/gm)].map((match) => match[1])

test('a small change’s plan has the short sign-off and names what it leaves out, and the user can ask for the full one', () => {
  // Given a small change
  const dir = project({ 'web/src/cart.ts': lines(4) }, { signOff: "{ diagrams: ['web/README.md'] }", base: { 'web/README.md': '' } })

  // When it is planned, then in full, then with no word of it
  const [small, full, after] = [[], ['--full'], []].map((args) => runScript(SIGN_OFF, dir, args).out)

  // Then the first is short, and the others are full
  assert.deepEqual(gatesIn(small), ['code-review', 'verify'])
  assert.match(small, /^size: small \(1 changed source line in one stack, nothing on the risk list\); the user can ask for the full sign-off \(--full\)$/m)
  assert.match(small, /^ {2}not run, since the change is small: simplify, design-review, check-adrs, mutation, adversary, break-it tester, verdict auditor, diagram auditor$/m)
  assert.match(small, /^conformance auditor and retro: not due, as the change is small/m)
  assert.match(full, /^size: full, since the full sign-off was asked for$/m)
  assert.match(after, /^size: full, since this sign-off was full before$/m)
  for (const out of [full, after]) {
    assert.deepEqual(gatesIn(out), ['simplify', 'code-review', 'design-review', 'check-adrs', 'verify', 'mutation'])
    assert.doesNotMatch(out, /not run, since/)
  }
})

test('a small change that grows becomes full at the next check, once, and the next sign-off is sized afresh', () => {
  // Given a small change that was planned, and then a fix that takes it past the limit
  const dir = project({ 'web/src/cart.ts': lines(4) })
  runScript(SIGN_OFF, dir)
  const before = runScript(SIGN_OFF, dir, ['check']).out
  writeFiles(dir, { 'web/src/fix.ts': lines(100) })

  // When it is checked twice, shrunk and checked, and signed off again once it is done
  const [grown, again] = [runScript(SIGN_OFF, dir, ['check']).out, runScript(SIGN_OFF, dir, ['check']).out]
  const { size: held, gates } = lastPlan(dir)
  git(dir, 'clean', '-qf', 'web/src/fix.ts')
  runScript(SIGN_OFF, dir, ['check'])
  const shrunk = lastPlan(dir).size
  runScript(SIGN_OFF, dir, ['done'])
  const next = runScript(SIGN_OFF, dir).out

  // Then the first check after the fix says so with the gates it adds, and it stays full until it is over
  assert.doesNotMatch(before, /no longer small/)
  assert.match(grown, /^the change is no longer small, so the sign-off is full from here: it changes 101 source lines, over 100\. Now also due: simplify, design-review, check-adrs, mutation, adversary, break-it tester, verdict auditor, resolutions pass\./m)
  assert.doesNotMatch(again, /no longer small/)
  assert.deepEqual([held, gates.length, shrunk], ['full', 6, 'full'])
  assert.match(next, /^size: small/m)
})

test('the project’s risk list is a list of globs', async () => {
  // Given one that is a word
  const dir = project({}, { signOff: "{ risky: 'web' }" })

  // When the config is loaded
  const { errors } = await loadConfig(dir, join(HERE, '..'))

  // Then it says what it expects
  assert.match(errors.join(), /signOff\.risky: expected a list of globs/)
})
