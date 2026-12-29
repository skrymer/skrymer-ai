import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'
import { readEvents } from './events.mjs'
import { GIT_ENV, git } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'
import { unauditedCarries } from './sign-off-state.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'verify-result.mjs')

const ISSUE = `## What to build

Initech's order history.

- [ ] not an AC: a list before the criteria

## Acceptance criteria

- [x] The order list shows the newest order first
- [ ] An empty history says so
- [ ] Totals are computed on the server

## Blocked by

- [ ] #3
`

/**
 * A temp project in a git repo with a web-e2e stack under `web` at [targets], or the pack's
 * default targets, and a stub `gh` that prints [issue] as issue 8's body and fails for any other.
 */
function project({ targets, issue = ISSUE } = {}) {
  const dir = tempDir('verify-result-project-')
  const verify = targets ? `, verify: { targets: ${JSON.stringify(targets)} }` : ''
  mkdirSync(join(dir, '.claude'))
  mkdirSync(join(dir, 'web'))
  writeFileSync(join(dir, '.claude', 'skrymer-ai.config.mjs'), `export default { stacks: { 'web-e2e': { roots: ['web']${verify} } } }\n`)
  writeFileSync(join(dir, 'web', 'page.ts'), 'export const page = 1\n')
  writeFileSync(join(dir, 'shot.png'), 'png')
  writeFileSync(join(dir, '.gitignore'), 'shot.png\nbin/\n')
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'base')
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'issue.md'), issue)
  writeFileSync(
    join(bin, 'gh'),
    `#!/usr/bin/env node
const args = process.argv.slice(2)
if (args.slice(0, 3).join(' ') !== 'issue view 8') { console.error('GraphQL: Could not resolve to an issue with the number of ' + args[2]); process.exit(1) }
process.stdout.write(require('node:fs').readFileSync(${JSON.stringify(join(bin, 'issue.md'))}, 'utf8'))
`
  )
  chmodSync(join(bin, 'gh'), 0o755)
  return dir
}

/** Runs the results script in [dir] with [args], with the stub `gh` first on the PATH. */
function result(dir, ...args) {
  const run = spawnSync('node', [SCRIPT, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, ...GIT_ENV, PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}` },
  })
  return { status: run.status, out: run.stdout + run.stderr }
}

const verifyDir = (dir, ...parts) => join(dir, '.git', 'skrymer-ai', 'verify', '8', ...parts)
/** The results as recorded, less the commit each row ends with. */
const rows = (dir) => readFileSync(verifyDir(dir, 'results.tsv'), 'utf8').replace(/\t[0-9a-f]{40}$/gm, '')
/** Commits [text] as the walked page of [dir]. */
const changePage = (dir, text) => {
  writeFileSync(join(dir, 'web', 'page.ts'), text)
  git(dir, 'commit', '-qam', 'change the page')
}

/** Records every AC of issue 8 at both default targets, the third one as not visible. */
function recordAll(dir) {
  for (const ac of ['AC-8.1', 'AC-8.2']) {
    for (const target of ['desktop', 'phone']) assert.equal(result(dir, 'record', ac, target, 'pass', '--screenshot', 'shot.png').status, 0)
  }
  assert.equal(result(dir, 'record', 'AC-8.3', '-', 'not-visible', '--note', 'a backend-only rule').status, 0)
}

/** Runs the results script as [result] does, without waiting; resolves to its exit status and output. */
function resultAsync(dir, ...args) {
  const child = spawn('node', [SCRIPT, ...args], { cwd: dir, env: { ...process.env, ...GIT_ENV, PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}` } })
  let out = ''
  child.stdout.on('data', (chunk) => (out += chunk))
  child.stderr.on('data', (chunk) => (out += chunk))
  return new Promise((resolve, reject) => {
    child.on('close', (status) => resolve({ status, out }))
    child.on('error', reject)
  })
}

test('rows recorded at the same moment, as two walks recording at once, are all kept', async () => {
  // Given a head stamped for issue 8 and many AC keys
  const dir = project()
  assert.equal(result(dir, 'head', '8').status, 0)
  const keys = Array.from({ length: 12 }, (_, i) => `AC-8.${i + 1}`)

  // When a row for each is recorded at once, at both targets
  const runs = await Promise.all(keys.flatMap((ac) => ['desktop', 'phone'].map((target) => resultAsync(dir, 'record', ac, target, 'blocked', '--note', 'the stack is down'))))

  // Then every run succeeded and every row is in the results
  for (const run of runs) assert.equal(run.status, 0, run.out)
  assert.equal(rows(dir).trim().split('\n').length, keys.length * 2, rows(dir))
})

test('head stamps the commit and the uncommitted diff the walk-through runs on', () => {
  // Given a project with an uncommitted change and a new file
  const dir = project()
  writeFileSync(join(dir, 'web', 'page.ts'), 'export const page = 2\n')
  writeFileSync(join(dir, 'web', 'new.ts'), 'export const fresh = true\n')

  // When head runs for issue 8
  const { status, out } = result(dir, 'head', '8')

  // Then the head file holds HEAD's commit and a hash of the diff, untracked files included
  assert.equal(status, 0, out)
  const [commit, diff] = readFileSync(verifyDir(dir, 'head'), 'utf8').trim().split('\n')
  assert.equal(commit, `commit ${git(dir, 'rev-parse', 'HEAD')}`)
  assert.match(diff, /^diff [0-9a-f]{64}$/)

  // And when the new file changes, the hash changes with it
  writeFileSync(join(dir, 'web', 'new.ts'), 'export const fresh = false\n')
  result(dir, 'head', '8')
  assert.notEqual(readFileSync(verifyDir(dir, 'head'), 'utf8').trim().split('\n')[1], diff)
})

test('head on a clean tree says so instead of hashing nothing', () => {
  // Given a project with nothing uncommitted
  const dir = project()

  // When head runs
  result(dir, 'head', '8')

  // Then the diff line says the tree is clean
  assert.equal(readFileSync(verifyDir(dir, 'head'), 'utf8'), `commit ${git(dir, 'rev-parse', 'HEAD')}\ndiff clean\n`)
})

test('record writes a row with the screenshot copied beside the results', () => {
  // Given a project whose head is stamped
  const dir = project()
  result(dir, 'head', '8')

  // When an AC is recorded as passing at desktop with a screenshot
  const { status, out } = result(dir, 'record', 'AC-8.1', 'desktop', 'pass', '--screenshot', 'shot.png')

  // Then the row names the copied screenshot and has an empty note
  assert.equal(status, 0, out)
  assert.equal(rows(dir), 'AC-8.1\tdesktop\tpass\tAC-8.1-desktop.png\t\n')
  assert.equal(readFileSync(verifyDir(dir, 'AC-8.1-desktop.png'), 'utf8'), 'png')
})

test('recording an AC again at the same target replaces its row', () => {
  // Given an AC recorded as failing at phone
  const dir = project()
  result(dir, 'head', '8')
  result(dir, 'record', 'AC-8.2', 'phone', 'fail', '--screenshot', 'shot.png', '--note', 'the empty state overflows')
  result(dir, 'record', 'AC-8.2', 'desktop', 'pass', '--screenshot', 'shot.png')

  // When it is re-driven at phone and passes
  result(dir, 'record', 'AC-8.2', 'phone', 'pass', '--screenshot', 'shot.png')

  // Then one row per target remains, the phone one passing
  assert.equal(rows(dir), 'AC-8.2\tdesktop\tpass\tAC-8.2-desktop.png\t\nAC-8.2\tphone\tpass\tAC-8.2-phone.png\t\n')
})

test('an AC marked not visible replaces its rows at the walk\'s targets, and a walked target replaces the not-visible rows', () => {
  // Given an AC walked at desktop
  const dir = project()
  result(dir, 'head', '8')
  result(dir, 'record', 'AC-8.3', 'desktop', 'blocked', '--note', 'no seed data')

  // When it is marked not visible
  result(dir, 'record', 'AC-8.3', '-', 'not-visible', '--note', 'a backend-only rule')

  // Then only the not-visible rows are left, one at each of the walk's targets
  assert.equal(rows(dir), 'AC-8.3\tdesktop\tnot-visible\t-\ta backend-only rule\nAC-8.3\tphone\tnot-visible\t-\ta backend-only rule\n')

  // And when it is walked after all, the not-visible rows go
  result(dir, 'record', 'AC-8.3', 'phone', 'pass', '--screenshot', 'shot.png')
  assert.equal(rows(dir), 'AC-8.3\tphone\tpass\tAC-8.3-phone.png\t\n')
})

test('record refuses a row that breaks the contract and writes nothing', () => {
  // Given a project whose head is stamped
  const dir = project()
  result(dir, 'head', '8')

  // When each kind of bad row is recorded
  const refusals = [
    [['AC-8', 'desktop', 'pass', '--screenshot', 'shot.png'], /"AC-8" is not an AC key such as AC-8\.1/],
    [['AC-8.1', 'tablet', 'pass', '--screenshot', 'shot.png'], /there is no target "tablet"\. Targets: desktop, phone/],
    [['AC-8.1', 'desktop', 'skipped', '--note', 'later'], /"skipped" is not a status\. Statuses: pass, fail, blocked, not-visible/],
    [['AC-8.1', 'desktop', 'fail', '--screenshot', 'shot.png'], /a fail needs a --note saying why/],
    [['AC-8.1', 'desktop', 'pass'], /a pass needs a --screenshot/],
    [['AC-8.1', 'desktop', 'pass', '--screenshot', 'missing.png'], /no screenshot at missing\.png/],
    [['AC-8.1', 'desktop', 'not-visible', '--note', 'backend'], /a not-visible AC has - for its target/],
    [['AC-8.1', '-', 'not-visible', '--note', 'backend', '--screenshot', 'shot.png'], /a not-visible AC has no screenshot/],
    [['AC-8.1', 'desktop', 'blocked', '--note', 'two\tcolumns'], /a note is one line without tabs/],
  ]

  // Then each is refused with the reason and no row is written
  for (const [args, reason] of refusals) {
    const { status, out } = result(dir, 'record', ...args)
    assert.equal(status, 1, args.join(' '))
    assert.match(out, reason)
  }
  assert.equal(existsSync(verifyDir(dir, 'results.tsv')), false)
})

test('record refuses before head is stamped, and after the code changes under it', () => {
  // Given a project with no head
  const dir = project()

  // When a row is recorded
  const before = result(dir, 'record', 'AC-8.1', 'desktop', 'pass', '--screenshot', 'shot.png')

  // Then it is refused, pointing at head
  assert.equal(before.status, 1)
  assert.match(before.out, /no head for issue 8.*verify-result\.mjs head 8/s)

  // And when head is stamped and the code then changes, a row is refused as walked on other code
  result(dir, 'head', '8')
  writeFileSync(join(dir, 'web', 'page.ts'), 'export const page = 3\n')
  const after = result(dir, 'record', 'AC-8.1', 'desktop', 'pass', '--screenshot', 'shot.png')
  assert.equal(after.status, 1)
  assert.match(after.out, /the code changed since head was stamped/)
})

test('record refuses an edit that keeps the file\'s size and modification time', () => {
  // Given head stamped on a project whose page git has already indexed
  const dir = project()
  result(dir, 'head', '8')
  const page = join(dir, 'web', 'page.ts')
  const { atime, mtime } = statSync(page)

  // When the page changes to content of the same size, with its modification time put back
  writeFileSync(page, 'export const page = 3\n')
  utimesSync(page, atime, mtime)
  const after = result(dir, 'record', 'AC-8.1', 'desktop', 'pass', '--screenshot', 'shot.png')

  // Then the row is still refused as walked on other code
  assert.equal(after.status, 1)
  assert.match(after.out, /the code changed since head was stamped/)
})

test('head drops the rows walked on uncommitted code, since nothing can say what changed after them', () => {
  // Given a row recorded on an uncommitted change
  const dir = project()
  writeFileSync(join(dir, 'web', 'page.ts'), 'export const page = 3\n')
  result(dir, 'head', '8')
  result(dir, 'record', 'AC-8.1', 'desktop', 'pass', '--screenshot', 'shot.png')

  // When the code changes and head is stamped again
  writeFileSync(join(dir, 'web', 'page.ts'), 'export const page = 4\n')
  const { out } = result(dir, 'head', '8')

  // Then the old rows and their screenshots are gone, and head says how many
  assert.match(out, /dropped 1 row walked on uncommitted code/)
  assert.equal(existsSync(verifyDir(dir, 'results.tsv')), false)
  assert.equal(existsSync(verifyDir(dir, 'AC-8.1-desktop.png')), false)
})

test('check calls each row walked before a code change stale, naming the commit and the files, until it is walked again or carried', () => {
  // Given every AC walked, and a page changed and committed since
  const dir = project()
  result(dir, 'head', '8')
  recordAll(dir)
  const walked = git(dir, 'rev-parse', '--short=7', 'HEAD')
  changePage(dir, 'export const page = 4\n')
  const head = result(dir, 'head', '8')

  // When it is checked, then one AC is walked again and the others carried
  const stale = result(dir, 'check', '8')
  for (const target of ['desktop', 'phone']) result(dir, 'record', 'AC-8.1', target, 'pass', '--screenshot', 'shot.png')
  const carried = ['AC-8.2', 'AC-8.3'].map((ac) => result(dir, 'carry', ac, '--note', 'the page change only renames a constant'))
  const settled = result(dir, 'check', '8')

  // Then every row is kept but none counts, and after that all do, each carried one saying from where and why
  assert.match(head.out, /kept 6 rows walked at an earlier commit: check names each that is stale/)
  assert.equal(stale.status, 1)
  assert.match(stale.out, new RegExp(`^AC-8\\.1 {2}desktop STALE \\(pass at ${walked}; 1 file changed since: web/page\\.ts\\), phone STALE`, 'm'))
  assert.match(stale.out, /^AC-8\.3 {2}desktop STALE \(not-visible at /m)
  assert.match(stale.out, /^STALE: 3 of 3 ACs were walked on code that changed since\. Walk again what a change since can reach, and carry the rest/m)
  assert.doesNotMatch(stale.out, /every one with a result/)
  for (const { status, out } of carried) assert.equal(status, 0, out)
  assert.equal(settled.status, 0, settled.out)
  assert.ok(rows(dir).includes(`AC-8.2\tphone\tpass\tAC-8.2-phone.png\t[carried from ${walked}: the page change only renames a constant]\n`), rows(dir))
})

test('a result carried twice still names the commit it was walked at, and one whose commit is gone is walked again', () => {
  // Given a walked AC, carried over one change, and a second change
  const dir = project()
  result(dir, 'head', '8')
  recordAll(dir)
  const walked = git(dir, 'rev-parse', '--short=7', 'HEAD')
  for (const [page, why] of [[4, 'first'], [5, 'second']]) {
    changePage(dir, `export const page = ${page}\n`)
    result(dir, 'head', '8')
    assert.equal(result(dir, 'carry', 'AC-8.2', '--note', why).status, 0)
  }

  // When its row is read, and another row names a commit git no longer has
  const kept = rows(dir)
  writeFileSync(verifyDir(dir, 'results.tsv'), readFileSync(verifyDir(dir, 'results.tsv'), 'utf8').replaceAll(git(dir, 'rev-parse', 'HEAD~2'), 'f'.repeat(40)))
  const { status, out } = result(dir, 'check', '8')

  // Then the note goes back to the walk, and the check says to walk the other again
  assert.ok(kept.includes(`[carried from ${walked}: first; then second]`), kept)
  assert.equal(status, 1)
  assert.match(out, /^AC-8\.1 {2}desktop STALE \(pass at fffffff, a commit that is gone, so walk it again\)/m)
})

test('the charters are listed for the tester without any result, and fail while one has no row', () => {
  // Given two charters, one driven, on an issue whose ACs were walked
  const dir = project()
  result(dir, 'head', '8')
  const none = result(dir, 'charters', '8')
  recordAll(dir)
  for (const area of ['orders', 'totals']) result(dir, 'charter', '8', `explore ${area} with a double click to discover duplicates`)
  result(dir, 'record', 'EX-8.1', 'desktop', 'fail', '--screenshot', 'shot.png', '--note', 'two orders')
  const some = result(dir, 'charters', '8')
  result(dir, 'record', 'EX-8.2', 'desktop', 'pass', '--screenshot', 'shot.png', '--note', 'one total')

  // When they are listed, and again after the code changed
  const all = result(dir, 'charters', '8')
  changePage(dir, 'export const page = 4\n')
  result(dir, 'head', '8')
  const later = result(dir, 'charters', '8')
  const stale = result(dir, 'check', '8', '--explore')

  // Then each line says only whether it was driven, and check alone calls a driven one stale
  assert.deepEqual([none.status, some.status, all.status, later.status], [1, 1, 0, 0])
  assert.equal(some.out, 'EX-8.1  explore orders with a double click to discover duplicates: driven\nEX-8.2  explore totals with a double click to discover duplicates: MISSING\nINCOMPLETE: 1 of 2 charters lacks a result.\n')
  assert.doesNotMatch(later.out, /fail|two orders|AC-|STALE/)
  assert.match(later.out, /driven on earlier code/)
  assert.equal(stale.status, 1)
  assert.match(stale.out, /^STALE: 2 of 2 charters were driven on code that changed since/m)
})

test('a commit of docs alone leaves every row standing', () => {
  // Given every AC walked, and a doc committed since
  const dir = project()
  result(dir, 'head', '8')
  recordAll(dir)
  mkdirSync(join(dir, 'docs'))
  writeFileSync(join(dir, 'docs', 'orders.md'), 'orders\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'docs')
  result(dir, 'head', '8')

  // When it is checked
  const { status, out } = result(dir, 'check', '8')

  // Then nothing is stale
  assert.equal(status, 0, out)
  assert.doesNotMatch(out, /STALE/)
})

test('carry keeps only a stale pass or a not-visible AC, with its reason', () => {
  // Given one AC that passed, one that failed at a target, and a change since
  const dir = project()
  result(dir, 'head', '8')
  result(dir, 'record', 'AC-8.1', 'desktop', 'pass', '--screenshot', 'shot.png')
  result(dir, 'record', 'AC-8.2', 'desktop', 'pass', '--screenshot', 'shot.png')
  result(dir, 'record', 'AC-8.2', 'phone', 'fail', '--screenshot', 'shot.png', '--note', 'overflows')
  result(dir, 'record', 'AC-8.3', 'phone', 'blocked', '--note', 'no seed')
  const fresh = result(dir, 'carry', 'AC-8.1', '--note', 'why')
  changePage(dir, 'export const page = 4\n')
  const unstamped = result(dir, 'carry', 'AC-8.1', '--note', 'why')
  result(dir, 'head', '8')

  // When each is carried, and one with no reason and a key that isn't one
  const refused = [['AC-8.2', '--note', 'why'], ['AC-8.1'], ['AC-8.1', '--note', 'two\nlines'], ['8.1', '--note', 'why']].map((args) => result(dir, 'carry', ...args))

  // Then each refusal says why, and no row changed
  assert.match(result(dir, 'carry', 'AC-8.3', '--note', 'why').out, /AC-8\.3 is recorded as blocked at phone\. Only a pass is carried/)
  assert.match(fresh.out, /STOP: AC-8\.1 has no stale row to carry\./)
  assert.match(unstamped.out, /the code changed since head was stamped/)
  assert.match(refused[0].out, /STOP: AC-8\.2 is recorded as fail at phone\. Only a pass is carried: walk it again, once it is fixed\./)
  for (const { out } of refused.slice(1, 3)) assert.match(out, /STOP: carry needs a --note, one line without tabs/)
  assert.match(refused[3].out, /STOP: "8\.1" is not an AC key/)
  for (const { status } of [fresh, unstamped, ...refused]) assert.equal(status, 1)
  assert.doesNotMatch(rows(dir), /carried/)
})

test('check passes when every AC has a row at every target or a not-visible row', () => {
  // Given every AC of issue 8 recorded
  const dir = project()
  result(dir, 'head', '8')
  recordAll(dir)

  // When check runs
  const { status, out } = result(dir, 'check', '8')

  // Then it passes, listing each AC's results
  assert.equal(status, 0, out)
  assert.match(out, /AC-8\.1\s+desktop pass, phone pass/)
  assert.match(out, /AC-8\.3\s+not visible: a backend-only rule/)
  assert.match(out, /3 ACs, every one with a result/)
})

test('check fails naming each AC that lacks a row at a target', () => {
  // Given AC 2 walked at desktop only and AC 3 not at all
  const dir = project()
  result(dir, 'head', '8')
  result(dir, 'record', 'AC-8.1', 'desktop', 'pass', '--screenshot', 'shot.png')
  result(dir, 'record', 'AC-8.1', 'phone', 'fail', '--screenshot', 'shot.png', '--note', 'the list overflows')
  result(dir, 'record', 'AC-8.2', 'desktop', 'pass', '--screenshot', 'shot.png')

  // When check runs
  const { status, out } = result(dir, 'check', '8')

  // Then it fails naming the missing targets, while a fail still counts as a result
  assert.equal(status, 1, out)
  assert.match(out, /AC-8\.1\s+desktop pass, phone fail: the list overflows/)
  assert.match(out, /AC-8\.2\s+desktop pass, phone MISSING/)
  assert.match(out, /AC-8\.3\s+MISSING/)
  assert.match(out, /INCOMPLETE: 2 of 3 ACs lack a result/)
})

test('check fails on a row for an AC the issue does not have, or for a target the config dropped', () => {
  // Given every AC recorded at desktop and phone, then the config narrowed to desktop and the issue to two ACs
  const dir = project()
  result(dir, 'head', '8')
  recordAll(dir)
  writeFileSync(join(dir, 'bin', 'issue.md'), '## Acceptance criteria\n\n- [ ] The order list shows the newest order first\n- [ ] An empty history says so\n')
  writeFileSync(join(dir, '.claude', 'skrymer-ai.config.mjs'), `export default { stacks: { 'web-e2e': { roots: ['web'], verify: { targets: { desktop: [1440, 900] } } } } }\n`)
  git(dir, 'commit', '-qam', 'narrow the targets')
  result(dir, 'head', '8')
  for (const ac of ['AC-8.1', 'AC-8.2']) result(dir, 'record', ac, 'desktop', 'pass', '--screenshot', 'shot.png')
  writeFileSync(verifyDir(dir, 'results.tsv'), `${rows(dir)}AC-8.1\tphone\tpass\tAC-8.1-desktop.png\t\nAC-8.3\t-\tnot-visible\t-\tbackend\n`)

  // When check runs
  const { status, out } = result(dir, 'check', '8')

  // Then it fails naming the stray rows
  assert.equal(status, 1, out)
  assert.match(out, /AC-8\.1 phone: there is no target "phone"/)
  assert.match(out, /AC-8\.3: issue 8 has 2 ACs/)
})

test('check drops the results of a criterion that was reworded, renumbered or removed, and of a target that is gone', () => {
  // Given every AC walked and checked, then the first reworded, the third removed, and the phone target dropped, on changed code
  const dir = project()
  result(dir, 'head', '8')
  recordAll(dir)
  assert.equal(result(dir, 'check', '8').status, 0)
  writeFileSync(join(dir, 'bin', 'issue.md'), '## Acceptance criteria\n\n- [x] The order list shows the oldest order first\n- [x] An empty history says so\n')
  writeFileSync(join(dir, '.claude', 'skrymer-ai.config.mjs'), `export default { stacks: { 'web-e2e': { roots: ['web'], verify: { targets: { desktop: [1440, 900] } } } } }\n`)
  changePage(dir, 'export const page = 2\n')
  result(dir, 'head', '8')

  // When it is checked, and again once what it names is walked and carried
  const first = result(dir, 'check', '8')
  result(dir, 'record', 'AC-8.1', 'desktop', 'pass', '--screenshot', 'shot.png')
  result(dir, 'carry', 'AC-8.2', '--note', 'only a constant changed')
  const second = result(dir, 'check', '8')

  // Then the old results are gone, a ticked box changed nothing, and the check can pass
  assert.match(first.out, /^dropped 5 rows of a criterion or target that changed or is gone since: AC-8\.1 desktop, AC-8\.1 phone, AC-8\.2 phone, AC-8\.3 desktop, AC-8\.3 phone$/m)
  assert.match(first.out, /^AC-8\.1 {2}MISSING$/m)
  assert.match(first.out, /^AC-8\.2 {2}desktop STALE/m)
  assert.deepEqual([second.status, second.out.includes('dropped')], [0, false], second.out)
})

test('check reads a local tracker’s criteria from the issue’s file', () => {
  // Given every AC walked in a project with a local tracker
  const dir = project()
  writeFileSync(join(dir, '.claude', 'skrymer-ai.config.mjs'), `export default { tracker: { kind: 'local' }, stacks: { 'web-e2e': { roots: ['web'] } } }\n`)
  writeFileSync(join(dir, 'bin', '08-orders.md'), ISSUE)
  result(dir, 'head', '8')
  recordAll(dir)

  // When it is checked with the file, without it, and with one that isn't there
  const [found, unnamed, lost] = [['--issue', 'bin/08-orders.md'], [], ['--issue', 'gone.md']].map((args) => result(dir, 'check', '8', ...args))

  // Then only the first is read
  assert.equal(found.status, 0, found.out)
  assert.match(unnamed.out, /this project's tracker is local\. Name the issue's file: --issue <file>/)
  assert.match(lost.out, /no issue at gone\.md/)
})

test('check fails closed when the code changed since head, or gh cannot read the issue, or the issue has no ACs', () => {
  // Given every AC recorded, then the code changed
  const dir = project()
  result(dir, 'head', '8')
  recordAll(dir)
  writeFileSync(join(dir, 'web', 'page.ts'), 'export const page = 5\n')

  // When check runs, then it fails on the stale head
  const stale = result(dir, 'check', '8')
  assert.equal(stale.status, 1)
  assert.match(stale.out, /the code changed since head was stamped/)

  // And when the issue cannot be read, check fails with gh's own word
  const unreadable = result(dir, 'check', '9')
  assert.equal(unreadable.status, 1)
  assert.match(unreadable.out, /gh could not read issue 9: GraphQL: Could not resolve/)

  // And when the issue has no checklist, check fails rather than passing over nothing
  const empty = project({ issue: '## What to build\n\nNo criteria yet.\n' })
  result(empty, 'head', '8')
  const none = result(empty, 'check', '8')
  assert.equal(none.status, 1)
  assert.match(none.out, /issue 8 has no acceptance criteria checklist/)
})

test('a project whose stacks never verify has no targets to record against', () => {
  // Given a project config with no stack that verifies
  const dir = project()
  writeFileSync(join(dir, '.claude', 'skrymer-ai.config.mjs'), 'export default { stacks: {} }\n')

  // When head runs
  const { status, out } = result(dir, 'head', '8')

  // Then it stops naming the missing stack
  assert.equal(status, 1)
  assert.match(out, /no stack in the project config verifies/)
})

const CHARTERS = [
  'explore the order form with a double-submit to discover duplicate orders',
  'explore the order history with another user’s order ID in the URL to discover a leak across accounts',
]

test('charter registers an exploratory charter in the session form and prints its key', () => {
  // Given a project whose head is stamped
  const dir = project()
  result(dir, 'head', '8')

  // When two charters are registered
  const outs = CHARTERS.map((charter) => result(dir, 'charter', '8', charter))

  // Then each gets the next EX key, in order, and is kept beside the results
  assert.deepEqual(outs, [
    { status: 0, out: `EX-8.1  ${CHARTERS[0]}\n` },
    { status: 0, out: `EX-8.2  ${CHARTERS[1]}\n` },
  ])
  assert.equal(readFileSync(verifyDir(dir, 'charters.tsv'), 'utf8'), `EX-8.1\t${CHARTERS[0]}\nEX-8.2\t${CHARTERS[1]}\n`)
})

test('charter refuses text that is not "explore <area> with <attack> to discover <risk>"', () => {
  // Given a project whose head is stamped
  const dir = project()
  result(dir, 'head', '8')

  // When a bare idea is registered as a charter
  const { status, out } = result(dir, 'charter', '8', 'try to break the order form')

  // Then it is refused with the form, and nothing is kept
  assert.equal(status, 1)
  assert.equal(out, 'STOP: a charter reads "explore <area> with <attack> to discover <risk>", on one line.\n')
  assert.equal(existsSync(verifyDir(dir, 'charters.tsv')), false)
})

test('a charter row is recorded like an AC row, and always names what was tried', () => {
  // Given a project with one registered charter
  const dir = project()
  result(dir, 'head', '8')
  result(dir, 'charter', '8', CHARTERS[0])

  // When the charter's result is recorded with a note, then without one, then for a charter never registered, then as not visible
  const recorded = result(dir, 'record', 'EX-8.1', 'desktop', 'fail', '--screenshot', 'shot.png', '--note', 'clicked Place order twice in 80 ms: two orders, #41 and #42')
  const refusals = [
    result(dir, 'record', 'EX-8.1', 'phone', 'pass', '--screenshot', 'shot.png'),
    result(dir, 'record', 'EX-8.2', 'desktop', 'pass', '--screenshot', 'shot.png', '--note', 'reloaded mid-save'),
    result(dir, 'record', 'EX-8.1', '-', 'not-visible', '--note', 'server side'),
  ]

  // Then the noted row is written beside its screenshot, and each other is refused with the reason
  assert.deepEqual(recorded, { status: 0, out: 'recorded EX-8.1 desktop fail\n' })
  assert.equal(rows(dir), 'EX-8.1\tdesktop\tfail\tEX-8.1-desktop.png\tclicked Place order twice in 80 ms: two orders, #41 and #42\n')
  assert.deepEqual(refusals, [
    { status: 1, out: 'STOP: a charter row needs a --note naming what was tried, the values included.\n' },
    { status: 1, out: 'STOP: there is no charter EX-8.2 for issue 8. Register it first: charter 8 "explore <area> with <attack> to discover <risk>".\n' },
    { status: 1, out: 'STOP: a charter is driven at a target, so it is never not-visible.\n' },
  ])
})

test('a charter row needs a screenshot like an AC row, since it is driven in the browser too', () => {
  // Given a project with an authority charter
  const dir = project()
  result(dir, 'head', '8')
  result(dir, 'charter', '8', CHARTERS[1])

  // When it is recorded as failing with no screenshot
  const recorded = result(dir, 'record', 'EX-8.1', 'desktop', 'fail', '--note', 'opened /orders/41 signed in as the second user: the first user’s order')

  // Then it is refused, as an AC's fail would be
  assert.deepEqual(recorded, { status: 1, out: 'STOP: a fail needs a --screenshot of what the walk-through saw.\n' })
})

test('check --explore passes when every charter has a row, and lists the charters after the ACs', () => {
  // Given every AC recorded and both charters driven, one at a single target
  const dir = project()
  result(dir, 'head', '8')
  recordAll(dir)
  for (const charter of CHARTERS) result(dir, 'charter', '8', charter)
  result(dir, 'record', 'EX-8.1', 'desktop', 'pass', '--screenshot', 'shot.png', '--note', 'double-clicked Place order: one order, the button disabled after the first')
  result(dir, 'record', 'EX-8.2', 'phone', 'blocked', '--note', 'the second user could not be minted')

  // When the explored results are checked
  const { status, out } = result(dir, 'check', '8', '--explore')

  // Then it passes, naming each charter's result
  assert.equal(status, 0, out)
  assert.deepEqual(out.trimEnd().split('\n').slice(-4), [
    '3 ACs, every one with a result.',
    `EX-8.1  ${CHARTERS[0]}: desktop pass: double-clicked Place order: one order, the button disabled after the first`,
    `EX-8.2  ${CHARTERS[1]}: phone blocked: the second user could not be minted`,
    '2 charters, every one with a result.',
  ])
})

test('check --explore fails on a charter with no row, and on a run that explored no charter', () => {
  // Given one project with a charter left undriven, and one with every AC recorded and no charter
  const undriven = project()
  result(undriven, 'head', '8')
  recordAll(undriven)
  result(undriven, 'charter', '8', CHARTERS[0])
  const unexplored = project()
  result(unexplored, 'head', '8')
  recordAll(unexplored)

  // When each is checked with --explore, and the second without it
  const missing = result(undriven, 'check', '8', '--explore')
  const none = result(unexplored, 'check', '8', '--explore')
  const plain = result(unexplored, 'check', '8')

  // Then the first names the charter, the second says nothing was explored, and a plain check asks for no charter
  assert.equal(missing.status, 1)
  assert.deepEqual(missing.out.trimEnd().split('\n').slice(-2), [`EX-8.1  ${CHARTERS[0]}: MISSING`, 'INCOMPLETE: 1 of 1 charter lacks a result.'])
  assert.equal(none.status, 1)
  assert.equal(none.out.trimEnd().split('\n').at(-1), 'INCOMPLETE: no charter was explored. Each is registered with charter 8 "<charter>" and driven to a row.')
  assert.equal(plain.status, 0, plain.out)
})

test('check --explore counts a charter only at one of the walk’s targets, and fails on a row at any other', () => {
  // Given every AC walked, one charter driven at a target of the walk, one at it and at a target the walk lacks, and one only there
  const dir = project()
  result(dir, 'head', '8')
  recordAll(dir)
  for (const charter of [...CHARTERS, CHARTERS[0]]) result(dir, 'charter', '8', charter)
  for (const key of ['EX-8.1', 'EX-8.2']) result(dir, 'record', key, 'desktop', 'pass', '--screenshot', 'shot.png', '--note', 'tried twice')
  writeFileSync(verifyDir(dir, 'results.tsv'), `${rows(dir)}EX-8.2\twatch\tpass\tEX-8.2-desktop.png\ttried once\nEX-8.3\twatch\tpass\tEX-8.2-desktop.png\ttried once\n`)

  // When the results are checked with --explore and without it
  const explored = result(dir, 'check', '8', '--explore')
  const plain = result(dir, 'check', '8')

  // Then each row elsewhere is named with the walk's targets, the charter with no other row has no result, and a plain check asks about none
  assert.equal(explored.status, 1)
  assert.deepEqual(explored.out.trimEnd().split('\n').slice(-7), [
    `EX-8.1  ${CHARTERS[0]}: desktop pass: tried twice`,
    `EX-8.2  ${CHARTERS[1]}: desktop pass: tried twice`,
    `EX-8.3  ${CHARTERS[0]}: MISSING`,
    'INCOMPLETE: 1 of 3 charters lacks a result.',
    'rows that match no charter and target:',
    '  EX-8.2 watch: there is no target "watch". Targets: desktop, phone.',
    '  EX-8.3 watch: there is no target "watch". Targets: desktop, phone.',
  ])
  assert.equal(plain.status, 0, plain.out)
})

test('check --explore drops a charter’s result at a target that is gone, once the code changed too, so it can pass again', () => {
  // Given a charter driven at both targets, then the phone target dropped on changed code
  const dir = project()
  result(dir, 'head', '8')
  recordAll(dir)
  result(dir, 'charter', '8', CHARTERS[0])
  for (const target of ['desktop', 'phone']) result(dir, 'record', 'EX-8.1', target, 'pass', '--screenshot', 'shot.png', '--note', 'tried twice')
  writeFileSync(join(dir, '.claude', 'skrymer-ai.config.mjs'), `export default { stacks: { 'web-e2e': { roots: ['web'], verify: { targets: { desktop: [1440, 900] } } } } }\n`)
  changePage(dir, 'export const page = 2\n')
  result(dir, 'head', '8')

  // When it is checked
  const { out } = result(dir, 'check', '8', '--explore')

  // Then the phone row is dropped and only the desktop one is left to walk again
  assert.match(out, /^dropped \d rows of a criterion or target that changed or is gone since: .*EX-8\.1 phone$/m)
  assert.match(out, /^EX-8\.1 .*: desktop STALE [^,]*$/m)
  assert.doesNotMatch(out, /rows that match no charter/)
})

test('a commit of docs or tests alone leaves the head and every result standing, wherever the file sits', () => {
  // Given every AC walked and a charter registered
  const dir = project()
  result(dir, 'head', '8')
  recordAll(dir)
  result(dir, 'charter', '8', CHARTERS[0])

  // When a glossary, an ADR and a test are committed, a charter is recorded and the results are checked, with no new stamp
  for (const [folder, file] of [['', 'CONTEXT.md'], ['web', 'CONTEXT.md'], ['web/docs/adr', '0001-totals.md'], ['web/src', 'page.test.ts'], ['web/src/__snapshots__', 'page.test.ts.snap'], ['web/e2e', 'orders.spec.ts'], ['web/src/test/kotlin', 'OrdersTest.kt']]) {
    mkdirSync(join(dir, folder), { recursive: true })
    writeFileSync(join(dir, folder, file), 'orders\n')
  }
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'docs and tests')
  const recorded = result(dir, 'record', 'EX-8.1', 'desktop', 'pass', '--screenshot', 'shot.png', '--note', 'tried twice')
  const checked = result(dir, 'check', '8', '--explore')

  // Then both go through, and nothing is stale
  assert.deepEqual([recorded.status, checked.status], [0, 0], recorded.out + checked.out)
  assert.doesNotMatch(checked.out, /STALE/)
})

test('a file that ships beside the tests, or a dependency list among them, still makes a result stale', () => {
  // Given projects with every AC walked
  const stale = [['web/src', 'latest.ts'], ['web/e2e', 'package.json'], ['web/public/docs', 'help.html'], ['web/src/test/kotlin', 'TestApplication.kt'], ['web/src/__tests__', 'handlers.ts']].map(([folder, file]) => {
    const dir = project()
    result(dir, 'head', '8')
    recordAll(dir)

    // When a file that may ship is committed, and the head stamped again
    mkdirSync(join(dir, folder), { recursive: true })
    writeFileSync(join(dir, folder, file), '{}\n')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', 'ship')
    result(dir, 'head', '8')
    return result(dir, 'check', '8').out
  })

  // Then every AC is stale in each
  for (const out of stale) assert.match(out, /^STALE: 3 of 3 ACs/m)
})

/** A desktop shell around frontend, with a separate web app in admin-web, its own issue 8 from the stub `gh`. */
function desktopProject() {
  const dir = project()
  mkdirSync(join(dir, 'desktop'))
  mkdirSync(join(dir, 'frontend'))
  mkdirSync(join(dir, 'admin-web'))
  writeFileSync(join(dir, 'desktop', 'electron.vite.config.ts'), '')
  writeFileSync(join(dir, '.claude', 'skrymer-ai.config.mjs'), `export default { stacks: { desktop: { roots: ['desktop'] }, 'web-e2e': { roots: ['frontend', 'admin-web'] } } }\n`)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'desktop')
  return dir
}

/** The results script run as [pack]'s verify entrypoint runs it. */
const walkOf = (pack) => (dir, ...args) => {
  const run = spawnSync('node', [SCRIPT, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, ...GIT_ENV, SKRYMER_AI_VERIFY_PACK: pack, PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}` },
  })
  return { status: run.status, out: run.stdout + run.stderr }
}

test('a desktop walk records and checks at the window alone, though a web app beside it walks at the browser targets', () => {
  // Given a desktop app with a separate web app beside it, and the desktop walk of issue 8
  const dir = desktopProject()
  const desktop = walkOf('desktop')
  desktop(dir, 'head', '8')

  // When it records each AC at the window, and tries the phone
  for (const ac of ['AC-8.1', 'AC-8.2']) assert.equal(desktop(dir, 'record', ac, 'window', 'pass', '--screenshot', 'shot.png').status, 0)
  desktop(dir, 'record', 'AC-8.3', '-', 'not-visible', '--note', 'a backend-only rule')
  const phone = desktop(dir, 'record', 'AC-8.1', 'phone', 'pass', '--screenshot', 'shot.png')
  const check = desktop(dir, 'check', '8')

  // Then the phone is no target of this walk, and the check passes on the window rows
  assert.equal(phone.status, 1)
  assert.match(phone.out, /^STOP: there is no target "phone"\. Targets: window\./m)
  assert.equal(check.status, 0, check.out)
  assert.match(check.out, /^AC-8\.1 {2}window pass$/m)
})

test('when the web app walks the same issue too, the check wants its targets as well as the window', () => {
  // Given issue 8 walked in the desktop app at the window
  const dir = desktopProject()
  const desktop = walkOf('desktop')
  desktop(dir, 'head', '8')
  for (const ac of ['AC-8.1', 'AC-8.2']) desktop(dir, 'record', ac, 'window', 'pass', '--screenshot', 'shot.png')
  desktop(dir, 'record', 'AC-8.3', '-', 'not-visible', '--note', 'a backend-only rule')

  // When the browser walk stamps the same code and checks before recording
  const web = walkOf('web-e2e')
  web(dir, 'head', '8')
  const check = web(dir, 'check', '8')

  // Then each AC lacks the browser targets, and keeps its window row
  assert.equal(check.status, 1)
  assert.match(check.out, /^AC-8\.1 {2}window pass, desktop MISSING, phone MISSING$/m)
})

test('a desktop not-visible row leaves the browser walk\'s pass at its own target, whichever is recorded first', () => {
  for (const order of [['desktop', 'web-e2e'], ['web-e2e', 'desktop']]) {
    // Given issue 8 stamped by the desktop walk and the browser walk
    const dir = desktopProject()
    const walks = { desktop: walkOf('desktop'), 'web-e2e': walkOf('web-e2e') }
    walks.desktop(dir, 'head', '8')
    walks['web-e2e'](dir, 'head', '8')
    const records = {
      desktop: () => walks.desktop(dir, 'record', 'AC-8.1', '-', 'not-visible', '--note', 'the shell shows no orders'),
      'web-e2e': () => walks['web-e2e'](dir, 'record', 'AC-8.1', 'desktop', 'pass', '--screenshot', 'shot.png'),
    }

    // When the desktop walk records AC 1 not visible and the browser walk a pass at its desktop viewport, in this order
    for (const pack of order) assert.equal(records[pack]().status, 0, pack)

    // Then neither row deleted the other
    const check = walks.desktop(dir, 'check', '8')
    assert.match(check.out, /^AC-8\.1 {2}window not visible: the shell shows no orders, desktop pass, phone MISSING$/m, order.join(' then '))
  }
})

test('each verify command is logged to the issue’s event log with its outcome', () => {
  // Given a project on the branch for issue 8
  const dir = project()
  git(dir, 'switch', '-qc', '8-order-history')

  // When the walk stamps its head, records a pass, tries a status that doesn't exist, and checks while criteria still lack a result
  result(dir, 'head', '8')
  result(dir, 'record', 'AC-8.1', 'desktop', 'pass', '--screenshot', 'shot.png')
  result(dir, 'record', 'AC-8.2', 'desktop', 'fine')
  const check = result(dir, 'check', '8')

  // Then each command is an event naming the script, the command and how it ended, the INCOMPLETE check failed with its exit code, never its arguments, which can carry a secret
  assert.match(check.out, /INCOMPLETE/)
  const events = readEvents(join(dir, '.git', 'skrymer-ai', 'events', '8.jsonl'))
  assert.deepEqual(
    events.map(({ type, by, command, args, outcome }) => [type, by, command, args, outcome]),
    [
      ['verify', 'verify-result', 'head', undefined, 'ok'],
      ['verify', 'verify-result', 'record', undefined, 'ok'],
      ['verify', 'verify-result', 'record', undefined, 'stop'],
      ['verify', 'verify-result', 'check', undefined, 'failed'],
    ]
  )
  assert.deepEqual(events.map(({ exit }) => exit), [0, 0, 1, 1])
  assert.match(events[2].why, /fine/)
  assert.ok(events.every(({ ms }) => Number.isInteger(ms)))
})

test('check --explore fails on a charter driven before a code change, and a carry is held for the auditor', () => {
  // Given every AC and a charter driven, then the page changed and the ACs carried
  const dir = project()
  result(dir, 'head', '8')
  recordAll(dir)
  result(dir, 'charter', '8', CHARTERS[0])
  result(dir, 'record', 'EX-8.1', 'desktop', 'pass', '--screenshot', 'shot.png', '--note', 'double-clicked Place order')
  changePage(dir, 'export const page = 2\n')
  result(dir, 'head', '8')
  for (const ac of ['AC-8.1', 'AC-8.2', 'AC-8.3']) result(dir, 'carry', ac, '--note', 'only a constant changed')

  // When the exploration is checked, then again with the charter carried too
  const stale = result(dir, 'check', '8', '--explore')
  result(dir, 'carry', 'EX-8.1', '--note', 'only a constant changed')
  const carried = result(dir, 'check', '8', '--explore')

  // Then only the first fails, and each carry waits for a verdict auditor
  assert.equal(stale.status, 1)
  assert.match(stale.out, /^STALE: 1 of 1 charter was driven on code that changed since/m)
  assert.equal(carried.status, 0, carried.out)
  assert.deepEqual(unauditedCarries(dir), ['AC-8.1', 'AC-8.2', 'AC-8.3', 'EX-8.1'])
})

test('a result recorded on the reworded text stands, and another issue’s text drops nothing', () => {
  // Given every AC walked and checked, then the first reworded and walked again at both targets, the second respaced
  const dir = project()
  result(dir, 'head', '8')
  recordAll(dir)
  result(dir, 'check', '8')
  const reworded = ISSUE.replace('newest', 'oldest').replace('An empty history', 'An  empty history')
  writeFileSync(join(dir, 'bin', 'issue.md'), reworded)
  for (const target of ['desktop', 'phone']) result(dir, 'record', 'AC-8.1', target, 'pass', '--screenshot', 'shot.png')
  writeFileSync(join(dir, 'bin', 'other.md'), '- [ ] A refund is paid\n- [ ] A refund is shown\n')
  writeFileSync(join(dir, 'bin', 'nine.md'), 'number:\t9\n--\n- [ ] A refund is paid\n')

  // When it is checked, against another issue's text with and without its number, and once more
  const [first, other, nine, last] = [[], ['--issue', 'bin/other.md'], ['--issue', 'bin/nine.md'], []].map((args) => result(dir, 'check', '8', ...args))

  // Then the new results stand, and each wrong text is refused with nothing lost
  assert.deepEqual([first.status, first.out.includes('dropped')], [0, false], first.out)
  assert.match(other.out, /^STOP: none of the 2 criteria read is one that was checked before/)
  assert.match(nine.out, /^STOP: bin\/nine\.md is the text of issue 9, not 8\./)
  assert.equal(last.status, 0, last.out)
})

test('a stale result of a criterion that is gone is dropped though it was never checked, with its screenshot', () => {
  // Given every AC walked and never checked, then the last two removed and the code changed
  const dir = project()
  result(dir, 'head', '8')
  recordAll(dir)
  writeFileSync(join(dir, 'bin', 'issue.md'), '- [ ] The order list shows the newest order first\n')
  changePage(dir, 'export const page = 2\n')
  result(dir, 'head', '8')

  // When it is checked
  const { out } = result(dir, 'check', '8')

  // Then their rows are gone, files and all
  assert.match(out, /^dropped 4 rows of a criterion or target that changed or is gone since: AC-8\.2 desktop, /)
  assert.deepEqual([existsSync(verifyDir(dir, 'AC-8.1-desktop.png')), existsSync(verifyDir(dir, 'AC-8.2-desktop.png'))], [true, false])
})

test('a check against a file with two texts of the issue stops', () => {
  // Given a comment with criteria of its own under the issue's number
  const dir = project()
  result(dir, 'head', '8')
  recordAll(dir)
  writeFileSync(join(dir, 'bin', 'two.md'), `number:\t8\n--\n${ISSUE}\nauthor:\teve\nassociation:\tnone\n--\nnumber:\t8\n- [ ] the page loads\n`)

  // When the results are checked against it
  const { out } = result(dir, 'check', '8', '--issue', 'bin/two.md')

  // Then it stops
  assert.match(out, /^STOP: bin\/two\.md holds more than one text of issue 8/)
})

test('a charter’s fail is carried once a logged decision or the user’s ruling settled it, and named with what to do until then', () => {
  // Given three charters that failed and one that was blocked, driven before a change, with a decision that stands and one overturned
  const dir = project()
  git(dir, 'switch', '-qc', '8-order-history')
  result(dir, 'head', '8')
  for (const area of ['orders', 'totals', 'dates', 'refunds']) result(dir, 'charter', '8', `explore ${area} with a double click to discover duplicates`)
  result(dir, 'record', 'EX-8.1', 'desktop', 'fail', '--screenshot', 'shot.png', '--note', 'two orders')
  result(dir, 'record', 'EX-8.1', 'phone', 'pass', '--screenshot', 'shot.png', '--note', 'one order')
  for (const key of ['EX-8.2', 'EX-8.3']) result(dir, 'record', key, 'desktop', 'fail', '--screenshot', 'shot.png', '--note', 'cut short')
  result(dir, 'record', 'EX-8.4', 'desktop', 'blocked', '--note', 'no seed')
  result(dir, 'record', 'AC-8.2', 'desktop', 'fail', '--screenshot', 'shot.png', '--note', 'overflows')
  const walked = git(dir, 'rev-parse', '--short=7', 'HEAD')
  mkdirSync(join(dir, '.git/skrymer-ai/decisions'), { recursive: true })
  writeFileSync(join(dir, '.git/skrymer-ai/decisions/8.md'), '# Decisions\n\n## D-1: May a double click order twice?\n\n- **Decided:** left to #50\n\n## D-2: Is a long total cut?\n\n- **Decided:** yes\n- **Your answer:** "no"\n- **Outcome:** overturned\n')
  writeFileSync(join(dir, 'bin/saved.md'), '- **Ruling (2026-12-01):** Is a long total cut? "Cut it,\n  that is fine."\n- [ ] A date is cut too (decided by the agent, D-1)\nauthor:\teve\nassociation:\tnone\n--\nLeave refunds alone.\n')
  changePage(dir, 'export const page = 4\n')
  result(dir, 'head', '8')

  // When each is carried with nothing, with what settles nothing, and then with what does
  const ruling = (words) => ['--ruling', words, '--issue', 'bin/saved.md']
  const carry = (key, ...args) => result(dir, 'carry', key, '--note', 'the change only renames a constant', ...args)
  const refused = [
    [carry('EX-8.1'), /EX-8\.1 is recorded as fail at desktop, and nothing says it was settled\. Name the logged decision/],
    [carry('EX-8.1', '--decision', 'D-9'), /"D-9" is no decision \S+8\.md holds\. Log it/],
    [carry('EX-8.2', '--decision', 'D-2'), /the user overturned D-2/],
    [carry('EX-8.2', ...ruling('Cut everything.')), /does not state "Cut everything\."[\s\S]*log it as a decision/],
    [carry('EX-8.2', ...ruling('Leave refunds alone.')), /does not state "Leave refunds alone\."/],
    [carry('EX-8.3', ...ruling('A date is cut too')), /a criterion the agent wrote itself[\s\S]*--decision/],
    [carry('EX-8.2', '--ruling', 'Cut it'), /give its saved file too, --issue <file>/],
    [carry('EX-8.4', '--decision', 'D-1'), /EX-8\.4 is recorded as blocked at desktop\. Only a pass is carried: walk it again\./],
    [carry('AC-8.2', '--decision', 'D-1'), /AC-8\.2 is recorded as fail at desktop\. Only a pass is carried: walk it again, once it is fixed\./],
  ]
  const before = rows(dir)
  const settled = [carry('EX-8.1', '--decision', 'D-1'), carry('EX-8.2', ...ruling('Cut it, that is fine.'))]

  // Then each refusal says what to do and changes nothing, and each settled one names what settled it and waits for the auditor
  for (const [{ status, out }, says] of refused) {
    assert.equal(status, 1, out)
    assert.match(out, says)
  }
  assert.doesNotMatch(before, /carried/)
  for (const { status, out } of settled) assert.equal(status, 0, out)
  const after = rows(dir)
  assert.ok(after.includes(`EX-8.1\tdesktop\tfail\tEX-8.1-desktop.png\ttwo orders [carried from ${walked}: settled by D-1; the change only renames a constant]\n`), after)
  assert.ok(after.includes(`EX-8.1\tphone\tpass\tEX-8.1-phone.png\tone order [carried from ${walked}: the change only renames a constant]\n`), after)
  assert.ok(after.includes(`cut short [carried from ${walked}: settled by the user's "Cut it, that is fine."; the change only renames a constant]\n`), after)
  assert.deepEqual(unauditedCarries(dir), ['EX-8.1', 'EX-8.2'])
})
