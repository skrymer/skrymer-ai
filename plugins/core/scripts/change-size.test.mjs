import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { changedOnBranch } from './branch.mjs'
import { sizeOf } from './change-size.mjs'
import { loadConfig } from './config.mjs'
import { readEvents } from './events.mjs'
import { git, gitProject, runScript, writeFiles } from './git-fixture.mjs'
import { criteriaWithLevels } from './issue-text.mjs'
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

/** The size of the change [dir]'s branch makes for [issues], with why. */
async function size(dir, issues) {
  const { config, errors } = await loadConfig(dir, join(HERE, '..'))
  assert.equal(errors, undefined)
  return sizeOf(dir, changedOnBranch(dir, () => {}), config, issues)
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
    'api/src/main/resources/db/changelog-master.xml': [/is a migration/],
    'web/prisma/schema.prisma': [/is a migration/],
    'web/npm-shrinkwrap.json': [/is a dependency list/],
    'web/.nvmrc': [/is a build, deploy or release file/],
    'web/public/_headers': [/is authentication, authorisation or security/],
    'web/src/lib/apiKey.ts': [/is authentication, authorisation or security/],
    'web/src/docs/oauth.ts': [/is authentication, authorisation or security/],
    'api/src/main/kotlin/acme/Web.kt': [/changes a line on the risk list: registry/, 'registry.addMapping("/x").allowedOrigins("*")\n'],
    'api/src/main/kotlin/acme/Purge.kt': [/changes a line on the risk list: jdbc/, 'jdbc.update("DELETE FROM orders")\n'],
    'api/src/main/kotlin/acme/Order.kt': [/changes a line on the risk list: @Column/, '@Column(name = "x")\n'],
    'web/src/menu.ts': [/changes a line on the risk list: if \(user\.role/, "if (user.role === 'admin') open()\n"],
    'web/embed.html': [/changes a line on the risk list: <script/, '<script src="https://cdn.example.com/x.js"></script>\n'],
    'web/next.config.js': [/is the config of the project's checks/],
    'web/biome.json': [/is the config of the project's checks/],
    'web/src/rbac.ts': [/is authentication, authorisation or security/],
    'web/src/middleware.ts': [/is authentication, authorisation or security/],
    'web/src/admin.ts': [/changes a line on the risk list: if \(user\.isAdmin/, 'if (user.isAdmin) open()\n'],
    'api/src/main/kotlin/acme/Open.kt': [/changes a line on the risk list: @PermitAll/, '@PermitAll\n'],
    'api/src/main/kotlin/acme/Wipe.kt': [/changes a line on the risk list: jdbc/, 'jdbc.execute("TRUNCATE users")\n'],
    'web/src/rateLimitMiddleware.ts': [/is authentication/],
    'web/src/userAcl.ts': [/is authentication/],
    'web/src/Acl/rules.ts': [/is authentication/],
    'web/src/ACLRules.ts': [/is authentication/],
    'web/src/SsoCallback.tsx': [/is authentication/],
    'web/src/theme/tokenRefresh.ts': [/is authentication/],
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
  const plain = project({
    'web/src/InviteAuthor.ts': "// update state set by the reducer, insert into the list\nconst invite = 'the secretary'\n",
    ...Object.fromEntries(['web/src/theme/tokens.css', 'web/src/theme/tokens.ts', 'web/src/Secretary.tsx', 'web/src/theme/tokens/colors.ts', 'web/src/ASSOC.ts', 'web/src/search/tokenize.ts', 'web/src/vite-env.d.ts', 'web/cspell.json', 'web/src/design-tokens.ts', 'docs/adr/0009-login.md', '.scratch/42-session/issue.md', '.gitignore', 'LICENSE'].map((file) => [file, 'x\n'])),
    'web/src/Card.stories.tsx': lines(120),
    'web/src/__snapshots__/a.snap': lines(120),
  })

  // When each is sized
  const [first, second, third, fourth, fifth] = await Promise.all([moved, shared, docs, client, plain].map((dir) => size(dir)))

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
  const [first, second, third] = await Promise.all([guard, word, both].map((dir) => size(dir)))

  // Then only the frontend's is small
  assert.match(first.reasons.join(), /changes a line on the risk list: @PreAuthorize/)
  assert.deepEqual(second, { size: 'small', lines: 1, reasons: [], stacks: 1, lifted: false })
  assert.match(third.reasons.join(), /it changes source in 2 stacks: /)
})

const gatesIn = (out) => [...out.matchAll(/^ {2}\d\. (\S+)/gm)].map((match) => match[1])

test('a small change’s plan has the short sign-off and names what it leaves out, and the user can ask for the full one', () => {
  // Given a small change
  const dir = project({ 'web/src/cart.ts': lines(4) }, { signOff: "{ diagrams: ['web/README.md'] }", base: { 'web/README.md': '' } })

  // When it is planned, then in full, then in a new sign-off with no word of it
  const [small, full, , after] = [[], ['--full'], ['done'], []].map((args) => runScript(SIGN_OFF, dir, args).out)

  // Then the first is short, and the others are full, the last though the one asked for is over
  assert.deepEqual(gatesIn(small), ['code-review', 'verify'])
  assert.match(small, /^size: small \(1 changed source line in one stack, nothing on the risk list\); the user can ask for the full sign-off \(--full\)$/m)
  assert.match(small, /^ {2}not run, since the change is small: simplify, design-review, check-adrs, mutation, adversary, break-it tester, verdict auditor, diagram auditor$/m)
  assert.match(small, /^conformance auditor and retro: not due, as the change is small/m)
  assert.match(full, /^size: full, since the full sign-off was asked for$/m)
  assert.match(after, /^size: full, since the full sign-off was asked for$/m)
  for (const out of [full, after]) {
    assert.deepEqual(gatesIn(out), ['simplify', 'code-review', 'design-review', 'check-adrs', 'verify', 'mutation'])
    assert.doesNotMatch(out, /not run, since/)
  }
})

test('a small change that grows becomes full at the next check, once, and the next sign-off is sized afresh', () => {
  // Given a small change that was planned, and then a fix that takes it past the limit
  const dir = project({ 'web/src/cart.ts': lines(4) }, { signOff: "{ diagrams: ['web/README.md'] }", base: { 'web/README.md': '' } })
  git(dir, 'switch', '-qc', '7-cart')
  runScript(SIGN_OFF, dir)
  const planned = lastPlan(dir)
  const before = runScript(SIGN_OFF, dir, ['check']).out
  writeFiles(dir, { 'web/src/fix.ts': lines(100) })

  // When it is checked twice, shrunk and checked, and signed off again once it is done
  const [grown, again] = [runScript(SIGN_OFF, dir, ['check']).out, runScript(SIGN_OFF, dir, ['check']).out]
  const { size: held, gates, diagrams, audit } = lastPlan(dir)
  git(dir, 'clean', '-qf', 'web/src/fix.ts')
  runScript(SIGN_OFF, dir, ['check'])
  const shrunk = lastPlan(dir).size
  runScript(SIGN_OFF, dir, ['done'])
  const next = runScript(SIGN_OFF, dir).out

  // Then the first check after the fix says so with the gates it adds, and it stays full until it is over
  assert.doesNotMatch(before, /no longer small/)
  assert.match(grown, /^the change is no longer small, so the sign-off is full from here: it changes 101 source lines, over 100\. Now also due: simplify, design-review, check-adrs, mutation, adversary, break-it tester, verdict auditor, resolutions pass, diagram auditor, conformance auditor and retro, once the change is pushed\. Say so in the report, and run them now: simplify first/m)
  assert.doesNotMatch(again, /no longer small/)
  assert.deepEqual([held, gates.length, shrunk, diagrams, audit], ['full', 6, 'full', true, true])
  assert.deepEqual([planned.size, planned.diagrams, planned.audit], ['small', false, false])
  const plans = readEvents(join(dir, '.git/skrymer-ai/events/7.jsonl')).filter(({ type }) => type === 'sign-off-plan')
  assert.deepEqual(plans.map(({ size, grown: grew }) => [size, grew]), [['small', undefined], ['full', true], ['small', undefined]])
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

test('a change measured from a later commit than where the branch left the default branch is full, with origin or without', async () => {
  // Given a branch whose first commit is long and whose second is one line, and the same in a repo with no origin
  const dirs = [true, false].map((origin) => {
    const dir = project({ 'web/src/big.ts': lines(300) })
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', 'big')
    writeFiles(dir, { 'web/src/cart.ts': lines(4) })
    if (!origin) {
      git(dir, 'branch', '-f', 'main', git(dir, 'merge-base', 'HEAD', 'origin/main'))
      git(dir, 'switch', '-qC', 'topic')
      git(dir, 'remote', 'remove', 'origin')
    }
    return dir
  })

  // When each is planned from that second commit
  const plans = dirs.map((dir) => runScript(SIGN_OFF, dir, ['--base', 'HEAD']).out)

  // Then neither is small
  for (const plan of plans) assert.match(plan, /^size: full, since it was measured from \w{7}, and the branch left the default branch at \w{7}$/m)
})

test('a full sign-off asked for in the middle of a small one counts as grown', () => {
  // Given a small sign-off under way
  const dir = project({ 'web/src/cart.ts': lines(4) })
  git(dir, 'switch', '-qc', '7-cart')
  runScript(SIGN_OFF, dir)

  // When it is planned again in full
  runScript(SIGN_OFF, dir, ['--full'])

  // Then its order starts afresh from there
  assert.equal(readEvents(join(dir, '.git/skrymer-ai/events/7.jsonl')).filter(({ type }) => type === 'sign-off-plan').at(-1).grown, true)
})

test('a change is full where nothing tells the default branch, or a branch by its name was made beside it', async () => {
  // Given a repo with no origin whose default branch is trunk, and one of master where the agent makes a main at its last commit
  const local = (name) => {
    const dir = project({ 'web/src/big.ts': lines(300) })
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', 'big')
    writeFiles(dir, { 'web/src/cart.ts': lines(4) })
    git(dir, 'switch', '-qC', 'topic')
    git(dir, 'branch', '-f', name, git(dir, 'merge-base', 'HEAD', 'origin/main'))
    git(dir, 'remote', 'remove', 'origin')
    return dir
  }
  const [trunk, master] = ['trunk', 'master'].map(local)
  spawnSync('git', ['branch', '-D', 'main'], { cwd: trunk })
  git(master, 'branch', '-f', 'main', 'HEAD')

  // When each is planned from its last commit
  const plans = [trunk, master].map((dir) => runScript(SIGN_OFF, dir, ['--base', 'HEAD']).out)

  // Then neither is small
  assert.match(plans[0], /^size: full, since nothing tells which branch is the default one/m)
  assert.match(plans[1], /^size: full, since it was measured from \w{7}, and the branch left/m)
})

test('a full sign-off asked for holds for the branch though another was planned between', () => {
  // Given a small change whose user asked for the full one, and a plan on another branch since
  const dir = project({ 'web/src/cart.ts': lines(4) })
  git(dir, 'switch', '-qc', 'cart-first')
  runScript(SIGN_OFF, dir, ['--full'])
  runScript(SIGN_OFF, dir, ['done'])
  git(dir, 'switch', '-qc', 'other')
  const other = runScript(SIGN_OFF, dir).out

  // When the first is planned again
  git(dir, 'switch', '-q', 'cart-first')

  // Then it alone is full
  assert.match(other, /^size: small/m)
  assert.match(runScript(SIGN_OFF, dir).out, /^size: full, since the full sign-off was asked for$/m)
})

test('a full sign-off asked for follows its branch to a new name and another worktree, and ends with it', () => {
  // Given a small change on a branch whose user asked for the full sign-off
  const dir = project({ 'web/src/cart.ts': lines(4) })
  git(dir, 'switch', '-qc', 'cart')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'cart')
  runScript(SIGN_OFF, dir, ['--full'])
  runScript(SIGN_OFF, dir, ['done'])
  const sizeIn = (at) => /^size: \w+/m.exec(runScript(SIGN_OFF, at).out)?.[0]

  // When it is renamed, opened in another worktree, and its name used again once it is deleted
  git(dir, 'branch', '-m', '12-cart')
  const renamed = sizeIn(dir)
  runScript(SIGN_OFF, dir, ['done'])
  git(dir, 'switch', '-q', '--detach')
  const other = join(dir, '.git', 'other')
  git(dir, 'worktree', 'add', '-q', other, '12-cart')
  const elsewhere = sizeIn(other)
  git(dir, 'worktree', 'remove', '--force', other)
  git(dir, 'branch', '-qD', '12-cart')
  git(dir, 'switch', '-qc', '12-cart')

  // Then it is full until the branch is gone
  assert.deepEqual([renamed, elsewhere, sizeIn(dir)], ['size: full', 'size: full', 'size: small'])
})

test('SQL that writes is risky however it is written, and prose or a class name that reads like it is not', async () => {
  // Given a line of each
  const write = ['INSERT INTO users VALUES (1)', 'INSERT INTO app.users (id) VALUES (1)', 'INSERT INTO "users" (id)', 'insert into users select * from staging', 'INSERT INTO users', 'UPDATE users SET "name" = 1', 'UPDATE users u SET u.name = 1', 'UPDATE users SET (a, b) = (1, 2)', 'TRUNCATE TABLE users CASCADE', 'TRUNCATE users, orders', 'truncate table users', "db.exec('truncate users;')", 'jdbc.execute("truncate users")']
  const plain = ['// insert into the list (sorted)', '// update state set by the reducer', '// we update the set of x = 1', '<p className="truncate italic">', '// update the data set', '/* update profile settings = true */']
  const sizeOfLine = async (line) => (await size(project({ 'web/src/a.tsx': `${line}\n` }))).size

  // When each is sized
  // Then only what writes is full
  for (const line of write) assert.equal(await sizeOfLine(line), 'full', line)
  for (const line of plain) assert.equal(await sizeOfLine(line), 'small', line)
})

test('a full sign-off asked for holds when a tag takes the branch’s name', () => {
  // Given a small change on a branch whose user asked for the full one
  const dir = project({ 'web/src/cart.ts': lines(4) })
  git(dir, 'switch', '-qc', 'cart-v1')
  runScript(SIGN_OFF, dir, ['--full'])
  runScript(SIGN_OFF, dir, ['done'])

  // When a tag of that name is made
  git(dir, 'tag', 'cart-v1')

  // Then it is still full
  assert.match(runScript(SIGN_OFF, dir).out, /^size: full, since the full sign-off was asked for$/m)
})

/** The lines each sign-off plan of issue 7 logged in [dir], 'none' for one that logged none. */
const loggedLines = (dir) => readEvents(join(dir, '.git/skrymer-ai/events/7.jsonl')).filter(({ type }) => type === 'sign-off-plan').map((event) => ('lines' in event ? event.lines : 'none'))

test('a plan logs the changed source lines, and so does the one logged when a small sign-off grows', () => {
  // Given a small change on an issue's branch, planned, with a fix after it that takes it past the limit
  const dir = project({ 'web/src/cart.ts': lines(4) })
  git(dir, 'switch', '-qc', '7-cart')
  runScript(SIGN_OFF, dir)
  writeFiles(dir, { 'web/src/fix.ts': lines(100) })

  // When it is checked again
  runScript(SIGN_OFF, dir, ['check'])

  // Then each plan holds the lines there were
  assert.deepEqual(loggedLines(dir), [1, 101])
})

test('a plan logs no lines when they could not be counted, or were measured from another base, and 0 when only docs changed', () => {
  // Given a branch with a binary source file, one of two commits measured from the first, one that changes only docs, and one with no default branch to tell
  const binary = project({ 'web/logo.png': 'a\0b' })
  const based = project({})
  const docs = project({ 'docs/guide.md': 'x\n' })
  const adrift = project({ 'web/src/a.ts': lines(5) })
  for (const dir of [binary, based, docs, adrift]) git(dir, 'switch', '-qc', '7-cart')
  for (const file of ['web/src/a.ts', 'web/src/b.ts']) {
    writeFiles(based, { [file]: lines(5) })
    git(based, 'add', '-A')
    git(based, 'commit', '-qm', file)
  }

  // When each is planned
  runScript(SIGN_OFF, binary)
  runScript(SIGN_OFF, based, ['--base', 'HEAD~1'])
  runScript(SIGN_OFF, docs)
  git(adrift, 'remote', 'remove', 'origin')
  git(adrift, 'branch', '-m', 'main', 'trunk')
  runScript(SIGN_OFF, adrift, ['--base', 'trunk'])

  // Then only the docs' count is known
  assert.deepEqual([binary, based, docs, adrift].map(loggedLines), [['none'], ['none'], [0], ['none']])
})

/** An issue numbered [n] as sizeOf takes it, a criterion for each of [words]. */
const issueOf = (n, ...words) => ({ issue: String(n), criteria: criteriaWithLevels(words.map((each) => `- [ ] ${each}`).join('\n')) })
const LONG = { 'web/src/new.ts': lines(300), 'api/src/main/kotlin/acme/Cart.kt': 'a\n' }

test('an important criterion makes any change full, and is named, also one the agent added', async () => {
  // Given a change of one line, and issues with an important criterion among others, the user's or the agent's own
  const dir = project({ 'web/src/cart.ts': lines(4) })
  const cases = [
    [[issueOf(12, '[low] It is blue', '[important] A row is added once')], 'AC-12.2 is marked important: "A row is added once"'],
    [[issueOf(12, '[low] It is blue'), issueOf(13, '[important] It is kept (decided by the agent, D-3)')], 'AC-13.1 is marked important: "It is kept (decided by the agent, D-3)"'],
  ]
  for (const [issues, reason] of cases) {
    // When it is sized
    const { size: actual, reasons } = await size(dir, issues)

    // Then it is full for that alone
    assert.deepEqual([actual, reasons], ['full', [reason]])
  }
})

test('with only low criteria neither the lines nor the stacks make a change full, and in every other case they do', async () => {
  // Given a change of 301 lines in two stacks, and issues whose criteria are all low, or not quite
  const dir = project(LONG)
  const low = issueOf(12, '[low] It is blue', '[low] It wobbles')
  const own = '[low] It is red (decided by the agent, D-2)'
  const small = [[low], [low, issueOf(13, '[low] It spins')], [issueOf(12, '[low] It is blue', own)]]
  const full = {
    'one normal': [issueOf(12, '[low] It is blue', 'It adds')],
    'one normal in another issue': [low, issueOf(13, 'It adds')],
    'no criteria': [issueOf(12)],
    'no criteria in another issue': [low, issueOf(13)],
    'no marks': [issueOf(12, 'It adds')],
    "all the agent's own": [issueOf(12, own, 'It is kept (decided by the agent, D-3)')],
    'one issue unread': [low, { issue: '13', criteria: null }],
    'no issue': [],
  }

  // When each is sized
  // Then only the all-low ones are small, and say what was lifted
  for (const issues of small) assert.deepEqual(await size(dir, issues), { size: 'small', lines: 301, reasons: [], stacks: 2, lifted: true })
  const today = await size(dir)
  assert.match(today.reasons.join(), /in 2 stacks.*over 100/)
  for (const [why, issues] of Object.entries(full)) assert.deepEqual(await size(dir, issues), today, why)
})

test('with only low criteria the risk list holds at any size, by path and by line, and so does a file no stack holds', async () => {
  // Given changes of 300 lines, each with one thing that is risky or can't be placed
  const low = [issueOf(12, '[low] It is blue')]
  const cases = {
    'web/src/invite/authors.ts': [`${lines(300)}user.password = next\n`, /changes a line on the risk list: user\.password/],
    'web/src/auth/useUser.ts': [lines(300), /is authentication/],
    'tools/build.ts': [lines(300), /is in no stack/],
  }
  for (const [file, [text, why]] of Object.entries(cases)) {
    // When it is sized for an issue with only low criteria
    const { size: actual, reasons } = await size(project({ [file]: text }), low)

    // Then it is full for that alone
    assert.equal(actual, 'full', file)
    assert.equal(reasons.length, 1, reasons.join())
    assert.match(reasons[0], why)
  }
})

const marked = (...words) => `# Cart\n\n## Acceptance criteria\n\n${words.map((each) => `- [ ] ${each}\n`).join('')}`
/** `project` with [branch] on a branch of issue 12, whose file holds the criteria [words]. */
function planned(branch, ...words) {
  const dir = project(branch)
  git(dir, 'switch', '-qc', '12-cart')
  writeFiles(dir, { 'docs/issues/12-cart.md': marked(...words) })
  return dir
}
const ISSUE = ['--issue', 'docs/issues/12-cart.md']

test('the plan lists each marked criterion, and says when the marks are why a long change is small', () => {
  // Given a long change whose criteria are all low, one with an important one, and one with no mark
  const low = planned(LONG, '[low] It is blue', '[low] It wobbles')
  const mixed = planned(LONG, '[low] It is blue', '[important] A row is added once', 'It adds', '[low] It is red (decided by the agent, D-2)')
  const plain = planned(LONG, 'It adds')

  // When each is planned with its issue
  const [first, second, third] = [low, mixed, plain].map((dir) => runScript(SIGN_OFF, dir, ISSUE).out)

  // Then the first is small for its marks, the second names what is important, and the last says nothing is marked
  assert.match(first, /^size: small, since every criterion is marked low \(301 changed source lines in 2 stacks, nothing on the risk list\); the user can ask for the full sign-off \(--full\)$/m)
  assert.match(first, /^marks on the 2 criteria:\n {2}important: none\n {2}low: AC-12\.1 "It is blue", AC-12\.2 "It wobbles"$/m)
  assert.match(second, /^size: full, since AC-12\.2 is marked important: "A row is added once"; it changes source in 2 stacks/m)
  assert.match(second, /^marks on the 4 criteria:\n {2}important: AC-12\.2 "A row is added once"\n {2}low: AC-12\.1 "It is blue"\n {2}marked low but counted as normal, as the agent added it or nobody confirmed the list: AC-12\.4$/m)
  assert.match(third, /^marks on the 1 criterion: none$/m)
})

test('a mark changed after the plan makes a small sign-off full at the next check, and never a full one small', () => {
  // Given a small sign-off of a long change with a low criterion
  const dir = planned(LONG, '[low] It is blue')
  runScript(SIGN_OFF, dir, ISSUE)
  const before = lastPlan(dir).size
  const still = runScript(SIGN_OFF, dir, ['check']).out

  // When its mark goes and it is checked with no word of the issue, and then comes back and it is planned again
  writeFiles(dir, { 'docs/issues/12-cart.md': marked('It is blue') })
  const grown = runScript(SIGN_OFF, dir, ['check']).out
  writeFiles(dir, { 'docs/issues/12-cart.md': marked('[low] It is blue') })
  const again = runScript(SIGN_OFF, dir, ISSUE).out

  // Then it is full from that check on
  assert.equal(before, 'small')
  assert.doesNotMatch(still, /no longer small/)
  assert.match(grown, /^the change is no longer small, so the sign-off is full from here: .*over 100/m)
  assert.match(again, /^size: full, since this sign-off was full before$/m)
})

test('an issue that can’t be read keeps the marks it had at the plan, and one never read is named and lifts nothing', () => {
  // Given a small sign-off of a long change with a low criterion, and a branch that names an issue no file is of
  const dir = planned(LONG, '[low] It is blue')
  runScript(SIGN_OFF, dir, ISSUE)
  writeFiles(dir, { 'docs/issues/12-cart.md': null })
  const other = planned(LONG, '[low] It is blue')
  git(other, 'switch', '-qc', '12-13-cart')

  // When the first is checked with its file gone, and the other is planned with the one issue there is
  const check = runScript(SIGN_OFF, dir, ['check']).out
  const plan = runScript(SIGN_OFF, other, ISSUE).out

  // Then the first stays small, and the other is full and says whose marks were not read
  assert.doesNotMatch(check, /no longer small/)
  assert.match(plan, /^size: full/m)
  assert.match(plan, /^ {2}issue #13 could not be read, so its marks count for nothing here: name it with --issue <n \| path>$/m)
})
