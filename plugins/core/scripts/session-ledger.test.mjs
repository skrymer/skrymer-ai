import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GIT_ENV, git, gitProject } from './git-fixture.mjs'
import { issuesOfBranch, readLedger } from './session-ledger.mjs'
import { tempDir } from './temp-dir.mjs'

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'session-ledger.mjs')
const TRANSCRIPT = '/home/dev/.claude/projects/-work-acme/5b1d0c2e.jsonl'

/** Runs the hook on [input], from a cwd that is not the project, so only the input's cwd can name it. */
function runHook(input) {
  const result = spawnSync('node', [HOOK], { input: typeof input === 'string' ? input : JSON.stringify(input), cwd: tempDir('ledger-elsewhere-'), encoding: 'utf8', env: { ...process.env, ...GIT_ENV } })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

/** The hook input of [event] for session [id] in [cwd]. */
const input = (cwd, event, extra = {}) => ({ hook_event_name: event, session_id: 'sess-1', transcript_path: TRANSCRIPT, cwd, ...extra })

/** A project on origin's default branch, switched to [branch] when given. */
function projectOn(branch) {
  const dir = gitProject({ 'README.md': 'acme\n' })
  if (branch) git(dir, 'switch', '-qc', branch)
  return dir
}

const ledger = (dir, issue) => join(dir, '.git', 'skrymer-ai', 'sessions', `${issue}.tsv`)

test('a branch names the issues its last segment starts with: after issue- or gh-, or before a word', () => {
  // Given branch names that name issues, and ones that only start with a number: a year, a version, a bot's update, a bare number, issue 0
  const names = {
    '42-cart-total': ['42'],
    'issue-42-cart-total': ['42'],
    'feat/42-cart-total': ['42'],
    'skrymer/gh-42': ['42'],
    'issue_42': ['42'],
    'issue-42': ['42'],
    '042-cart-total': ['42'],
    '328-329-retro': ['328', '329'],
    'issue-328-329-retro-visibility': ['328', '329'],
    'gh-7-8': ['7', '8'],
    'issue-2026-dates': ['2026'],
    '42': [],
    'hotfix/1': [],
    '2026-release': [],
    'release/2026-01': [],
    'dependabot/npm_and_yarn/lodash-4.17.21': [],
    'dependabot/github_actions/actions/checkout-3-x': [],
    'renovate/42-node': [],
    '0-day': [],
    'main': [],
    'feature': [],
    'v2-checkout': [],
    'release-2026': [],
    'HEAD': [],
    '': [],
  }

  // When each is read
  const issues = Object.fromEntries(Object.keys(names).map((name) => [name, issuesOfBranch(name)]))

  // Then only an explicit prefix, or numbers followed by a word, name issues, every one of them, without leading zeros
  assert.deepEqual(issues, names)
})

test('a session starting on an issue branch is recorded in that issue’s ledger, and the hook prints nothing', () => {
  // Given a project on the branch for issue 42
  const dir = projectOn('42-cart-total')

  // When a session starts there
  const { status, stdout } = runHook(input(dir, 'SessionStart', { source: 'startup' }))

  // Then one start row names the session, its source, the branch and the transcript, and no context is added
  assert.deepEqual([status, stdout], [0, ''])
  const rows = readLedger(ledger(dir, 42))
  assert.deepEqual(
    rows.map(({ at, ...row }) => row),
    [{ event: 'start', source: 'startup', session: 'sess-1', branch: '42-cart-total', transcript: TRANSCRIPT }]
  )
  assert.ok(!Number.isNaN(Date.parse(rows[0].at)))
})

test('a session on the default branch, on a branch naming no issue, or with no branch is not recorded', () => {
  // Given a project on main, one on a branch with no issue number, and one with a detached HEAD
  const main = projectOn()
  git(main, 'switch', '-q', 'main')
  const unnamed = projectOn('cart-total')
  const detached = projectOn()
  git(detached, 'switch', '-q', '--detach', 'main')

  // When a session starts and stops in each
  for (const dir of [main, unnamed, detached]) {
    runHook(input(dir, 'SessionStart', { source: 'startup' }))
    runHook(input(dir, 'Stop'))
  }

  // Then no ledger is written in any of them
  assert.deepEqual(
    [main, unnamed, detached].map((dir) => existsSync(join(dir, '.git', 'skrymer-ai', 'sessions'))),
    [false, false, false]
  )
})

test('a default branch whose name starts with a number is still not recorded', () => {
  // Given a repo whose origin's default branch is 2026-trunk, checked out
  const dir = projectOn('2026-trunk')
  git(dir, 'push', '-q', 'origin', '2026-trunk')
  git(dir, 'remote', 'set-head', 'origin', '2026-trunk')

  // When a session starts on it
  runHook(input(dir, 'SessionStart', { source: 'startup' }))

  // Then nothing is recorded under issue 2026
  assert.equal(existsSync(ledger(dir, 2026)), false)
})

test('every start is recorded, and a Stop only for a session and transcript the ledger lacks', () => {
  // Given a session on issue 42 that starts, stops twice, is compacted, resumed and stops again
  const dir = projectOn('42-cart-total')

  // When the hook sees each event
  runHook(input(dir, 'SessionStart', { source: 'startup' }))
  runHook(input(dir, 'Stop'))
  runHook(input(dir, 'Stop'))
  runHook(input(dir, 'SessionStart', { source: 'compact' }))
  runHook(input(dir, 'SessionStart', { source: 'resume' }))
  runHook(input(dir, 'Stop'))

  // Then each start has its row, and the stops add none, since the start already recorded the session
  assert.deepEqual(
    readLedger(ledger(dir, 42)).map(({ event, source }) => `${event} ${source}`),
    ['start startup', 'start compact', 'start resume']
  )
})

test('a session on a branch naming two issues is recorded, and its start logged, under each', () => {
  // Given a project on a branch that closes issues 328 and 329
  const dir = projectOn('issue-328-329-retro')

  // When a session starts there
  runHook(input(dir, 'SessionStart', { source: 'startup' }))

  // Then both issues' ledgers and event logs hold it, each event naming its own issue
  for (const issue of ['328', '329']) {
    assert.deepEqual(readLedger(ledger(dir, issue)).map(({ session, branch }) => [session, branch]), [['sess-1', 'issue-328-329-retro']])
    const events = readFileSync(join(dir, '.git', 'skrymer-ai', 'events', `${issue}.jsonl`), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    assert.deepEqual(events.map(({ type, issue: named, source }) => [type, named, source]), [['session-start', issue, 'startup']])
  }
})

test('a session that switches onto an issue branch is recorded by its first Stop there', () => {
  // Given a session started on main, which then switched to the branch for issue 7
  const dir = projectOn()
  git(dir, 'switch', '-q', 'main')
  runHook(input(dir, 'SessionStart', { source: 'startup' }))
  git(dir, 'switch', '-qc', '7-receipts')

  // When its turn ends
  runHook(input(dir, 'Stop'))

  // Then the issue's ledger holds the session
  assert.deepEqual(
    readLedger(ledger(dir, 7)).map(({ event, session, branch }) => [event, session, branch]),
    [['stop', 'sess-1', '7-receipts']]
  )
})

test('a session in a worktree is recorded in the repo’s common git dir, beside the main checkout’s', () => {
  // Given a worktree of the project on the branch for issue 42
  const dir = projectOn()
  const tree = join(tempDir('ledger-worktree-'), 'wt')
  git(dir, 'worktree', 'add', '-q', '-b', '42-cart-total', tree)

  // When a session starts in the worktree
  runHook(input(tree, 'SessionStart', { source: 'startup' }))

  // Then the row lands in the main checkout's .git, where every worktree's sessions of the issue meet
  assert.deepEqual(readLedger(ledger(dir, 42)).map(({ session }) => session), ['sess-1'])
})

test('the hook reads the branch from git’s files, running no git, from a folder inside the repo', () => {
  // Given a worktree of the project on the branch for issue 42, a folder inside it, and no git on the PATH
  const dir = projectOn()
  const tree = join(tempDir('ledger-nogit-'), 'wt')
  git(dir, 'worktree', 'add', '-q', '-b', '42-cart-total', tree)
  const inside = join(tree, 'src', 'cart')
  mkdirSync(inside, { recursive: true })

  // When a session starts in that folder
  const result = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input(inside, 'SessionStart', { source: 'startup' })), encoding: 'utf8', env: { PATH: tempDir('ledger-empty-path-') } })

  // Then the row is recorded, so a gate logging its decision spends no time spawning git
  assert.equal(result.status, 0)
  assert.deepEqual(readLedger(ledger(dir, 42)).map(({ session, branch }) => [session, branch]), [['sess-1', '42-cart-total']])
})

test('the hook fails open: bad input, no repo or no session id writes nothing and exits 0', () => {
  // Given input that isn't JSON, a cwd outside any repo, and input with no session id
  const outside = tempDir('ledger-no-repo-')
  const dir = projectOn('42-cart-total')

  // When the hook runs on each
  const results = [runHook('not json'), runHook(input(outside, 'SessionStart', { source: 'startup' })), runHook({ ...input(dir, 'SessionStart'), session_id: undefined })]

  // Then each exits 0 with no output and no ledger
  assert.deepEqual(
    results.map(({ status, stdout, stderr }) => [status, stdout, stderr]),
    [
      [0, '', ''],
      [0, '', ''],
      [0, '', ''],
    ]
  )
  assert.equal(existsSync(ledger(dir, 42)), false)
})

test('a tab or newline in a value cannot split a row', () => {
  // Given a transcript path holding a tab and a newline
  const dir = projectOn('42-cart-total')

  // When a session starts with it
  runHook(input(dir, 'SessionStart', { source: 'startup', transcript_path: '/tmp/a\tb\nc.jsonl' }))

  // Then the ledger holds one row of six fields
  const text = readFileSync(ledger(dir, 42), 'utf8')
  assert.deepEqual(
    text.split('\n').filter(Boolean).map((line) => line.split('\t').length),
    [6]
  )
})
