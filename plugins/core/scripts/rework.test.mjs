import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gitProject, runScript } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'rework.mjs')
const SIGN_OFF = '<command-message>core:feature-sign-off</command-message>\n<command-name>/core:feature-sign-off</command-name>'

/** A line of a session transcript on [branch] at [time] on 2026-12-[day], with the uuid Claude Code gives it. */
const line = (branch, day, time, entry) => {
  const fields = { isSidechain: false, gitBranch: branch, timestamp: `2026-12-${day}T${time}.000Z`, ...entry }
  return `${JSON.stringify({ uuid: createHash('sha1').update(JSON.stringify(fields)).digest('hex'), ...fields })}\n`
}

/**
 * Issue [issue]'s session on [branch], its transcript of [entries] (each `[time, kind, value]`: a
 * prompt `said`, a turn's `took` in ms, a sign-off `check` call and its `failed` result) recorded
 * in the project's session ledger, and its workflow [events], each `[time, type, fields]`.
 */
function issue(dir, { issue: n, branch, day, entries, events }) {
  const session = `5e551011-0000-4000-8000-0000000000${n}`
  const path = join(tempDir('rework-session-'), `${session}.jsonl`)
  const kinds = {
    said: (text) => ({ type: 'user', message: { role: 'user', content: text } }),
    took: (ms) => ({ type: 'system', subtype: 'turn_duration', durationMs: ms }),
    check: (id) => ({ type: 'assistant', message: { id: `msg_${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'node /p/sign-off.mjs check' } }], usage: {} } }),
    failed: (id) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'exit 1', is_error: true }] } }),
  }
  writeFileSync(path, entries.map(([time, kind, value]) => line(branch, day, time, kinds[kind](value))).join(''))
  const common = join(dir, '.git', 'skrymer-ai')
  mkdirSync(join(common, 'sessions'), { recursive: true })
  mkdirSync(join(common, 'events'), { recursive: true })
  writeFileSync(join(common, 'sessions', `${n}.tsv`), `2026-12-${day}T08:59:00.000Z\tstart\tstartup\t${session}\t${branch}\t${path}\n`)
  writeFileSync(join(common, 'events', `${n}.jsonl`), events.map(([time, type, fields]) => `${JSON.stringify({ at: `2026-12-${day}T${time}.000Z`, session, issue: n, branch, by: 'test', type, ...fields })}\n`).join(''))
}

const row = (id, agent, kind, step, outcome) => ({ id, agent, class: kind, step, outcome })

/** Issue 12 signed off once: ten minutes building, five in the sign-off, two findings logged by one lint. */
const ONCE = {
  issue: '12',
  branch: '12-empty-cart',
  day: '15',
  entries: [
    ['09:00:00', 'said', 'Build issue 12.'],
    ['09:10:00', 'took', 600000],
    ['10:00:00', 'said', SIGN_OFF],
    ['10:05:00', 'took', 300000],
  ],
  events: [
    ['10:00:30', 'sign-off-plan', { gates: ['code-review'] }],
    ['10:04:00', 'findings', { rows: [row('CR-1', 'code-reviewer', 'edge-case', 'test', 'fixed'), row('CR-2', 'code-reviewer', 'design', 'own-review', 'other')] }],
  ],
}

/**
 * Issue 42 went round the sign-off: twenty minutes building, four in a sign-off whose check failed,
 * six of rework, three in the sign-off re-entered. The first sign-off's pack was linted twice, the
 * second time with the code reviewer's second round added; the re-entered one logged the adversary's.
 */
const ROUNDS = {
  issue: '42',
  branch: '42-cart-total',
  day: '16',
  entries: [
    ['09:00:00', 'said', 'Build issue 42.'],
    ['09:20:00', 'took', 1200000],
    ['10:00:00', 'said', SIGN_OFF],
    ['10:01:00', 'check', 'k1'],
    ['10:04:00', 'took', 240000],
    ['10:04:30', 'failed', 'k1'],
    ['10:05:00', 'said', 'Fix the cart.'],
    ['10:11:00', 'took', 360000],
    ['10:12:00', 'said', SIGN_OFF],
    ['10:15:00', 'took', 180000],
  ],
  events: [
    ['10:00:30', 'sign-off-plan', { gates: ['code-review'] }],
    ['10:03:00', 'findings', { rows: [row('CR-1', 'code-reviewer', 'edge-case', 'test', 'fixed')] }],
    ['10:03:30', 'findings', { rows: [row('CR-1', 'code-reviewer', 'edge-case', 'test', 'fixed'), row('CR2-1', 'code-reviewer-2', 'logic', 'tdd-red', 'fixed')] }],
    ['10:12:30', 'sign-off-plan', { gates: ['code-review'] }],
    ['10:14:00', 'findings', { rows: [row('AD-1', 'adversary', 'missing-behaviour', 'judge-only', 'fixed')] }],
  ],
}

/** The report's section headed [title], up to the next section. */
const section = (stdout, title) => {
  const from = stdout.indexOf(`--- ${title}\n`)
  const to = stdout.indexOf('\n---', from + 1)
  return stdout.slice(from, to === -1 ? undefined : to + 1)
}

test('an issue signed off once reports no re-entry, its time before and in the sign-off, and its findings by outcome', () => {
  // Given a project whose only recorded issue signed off once
  const dir = gitProject({ 'README.md': 'cart\n' })
  issue(dir, ONCE)

  // When the report runs
  const { status, stdout } = runScript(SCRIPT, dir)

  // Then the issue shows one entry, no rework, and one finding sent back against one dismissed
  assert.equal(status, 0, stdout)
  assert.equal(
    section(stdout, 'issue 12'),
    '--- issue 12\n' +
      'sign-off: entered once, re-entered 0 times\n' +
      'active: before the sign-off 10m 0s, the sign-off 5m 0s, rework 0s, re-entered 0s; rework and re-entered 0% of before\n' +
      'findings: 2, sent back 1 (fixed 1), other 1\n'
  )
})

test('an issue that went round the sign-off counts its re-entries, its rework against the build, and each gate round, from the last lint of each sign-off', () => {
  // Given a project whose issue re-entered the sign-off after a failed check, with a pack linted twice in its first sign-off
  const dir = gitProject({ 'README.md': 'cart\n' })
  issue(dir, ROUNDS)

  // When the report runs
  const { status, stdout } = runScript(SCRIPT, dir)

  // Then the re-entry, the rework's share of the build, the code reviewer's second round in the first sign-off and each finding once are reported
  assert.equal(status, 0, stdout)
  assert.equal(
    section(stdout, 'issue 42'),
    '--- issue 42\n' +
      'sign-off: entered 2 times, re-entered 1 time\n' +
      'active: before the sign-off 20m 0s, the sign-off 4m 0s, rework 6m 0s, re-entered 3m 0s; rework and re-entered 45% of before\n' +
      'findings: 3, sent back 3 (fixed 3)\n' +
      'rounds: code-reviewer 2 in sign-off 1\n'
  )
})

test('across issues the report totals the rework, tables findings by gate, class and step, and names a class recurring in two issues', () => {
  // Given a project with both issues recorded
  const dir = gitProject({ 'README.md': 'cart\n' })
  issue(dir, ONCE)
  issue(dir, ROUNDS)

  // When the report runs
  const { status, stdout } = runScript(SCRIPT, dir)

  // Then the totals, the table and the recurring edge case read across both
  assert.equal(status, 0, stdout)
  assert.equal(stdout.split('\n')[0], '--- rework across 2 issues: 12, 42')
  assert.equal(
    section(stdout, 'in total'),
    '--- in total\n' +
      'sign-offs re-entered: 1, in 1 of 2 issues with a session ledger\n' +
      'active: before the sign-off 30m 0s, the sign-off 9m 0s, rework 6m 0s, re-entered 3m 0s; rework and re-entered 30% of before\n' +
      'findings: 5, sent back 4 (fixed 4), other 1\n'
  )
  assert.equal(
    section(stdout, 'findings by gate, class and step'),
    '--- findings by gate, class and step\n' +
      '| gate | class | step | findings | sent back | issues |\n' +
      '| --- | --- | --- | --- | --- | --- |\n' +
      '| code-reviewer | edge-case | test | 2 | 2 | 12, 42 |\n' +
      '| adversary | missing-behaviour | judge-only | 1 | 1 | 42 |\n' +
      '| code-reviewer | design | own-review | 1 | 0 | 12 |\n' +
      '| code-reviewer | logic | tdd-red | 1 | 1 | 42 |\n'
  )
  assert.equal(section(stdout, 'recurring across issues'), '--- recurring across issues\nedge-case: 2 findings in issues 12, 42; by code-reviewer 2; catchable at test 2\n')
})

test('an issue with no session ledger still reports its findings, its time and re-entries as unavailable with why, and a project with no record says so', () => {
  // Given one project whose issue logged findings but kept no ledger, and one with nothing recorded
  const dir = gitProject({ 'README.md': 'cart\n' })
  mkdirSync(join(dir, '.git', 'skrymer-ai', 'events'), { recursive: true })
  writeFileSync(join(dir, '.git', 'skrymer-ai', 'events', '7.jsonl'), `${JSON.stringify({ at: '2026-12-14T10:00:00.000Z', issue: '7', type: 'findings', rows: [row('CR-1', 'code-reviewer', 'interface', 'lint', 'justified'), row('CR-2', 'code-reviewer', 'interface', 'lint', 'ruled'), row('CR-3', 'code-reviewer', 'interface', 'lint', 'decided')] })}\n`)
  const empty = gitProject({ 'README.md': 'cart\n' })

  // When the report runs on each
  const partial = runScript(SCRIPT, dir)
  const none = runScript(SCRIPT, empty)

  // Then the first names why its time is missing and counts the finding, and the second says nothing is recorded
  assert.equal(partial.status, 0, partial.stdout)
  assert.equal(
    section(partial.stdout, 'issue 7'),
    '--- issue 7\n' +
      'sign-off: unavailable: no session ledger\n' +
      `active: unavailable: no session ledger at ${join(dir, '.git', 'skrymer-ai', 'sessions', '7.tsv')}\n` +
      'findings: 3, sent back 0, justified 1, ruled 1, decided 1\n'
  )
  assert.equal(
    section(partial.stdout, 'in total'),
    '--- in total\nsign-offs re-entered: unavailable: no issue has a session ledger\nactive: unavailable: no issue has a session ledger\nfindings: 3, sent back 0, justified 1, ruled 1, decided 1\n'
  )
  assert.equal(section(partial.stdout, 'recurring across issues'), '--- recurring across issues\nnone: no finding class was recorded in more than one issue\n')
  assert.deepEqual([none.status, none.stdout], [0, `--- rework across 0 issues\nnothing recorded: no session ledger or event log under ${join(empty, '.git', 'skrymer-ai')}. Core's hooks record an issue only on a branch that names it. Its last path segment starts with the issue's number after \`issue-\` or \`gh-\`, or before a word (\`issue-42\`, \`42-cart-total\`), and the default branch names none.\n`])
})

test("an issue a session of which has lost its transcript says its time leaves that session out", () => {
  // Given issue 12 signed off once, with a second session recorded whose transcript is gone
  const dir = gitProject({ 'README.md': 'cart\n' })
  issue(dir, ONCE)
  appendFileSync(join(dir, '.git', 'skrymer-ai', 'sessions', '12.tsv'), `2026-12-15T11:00:00.000Z\tstart\tresume\t5e551011-0000-4000-8000-000000000099\t12-empty-cart\t${join(tempDir('rework-gone-'), 'gone.jsonl')}\n`)

  // When the report runs
  const { status, stdout } = runScript(SCRIPT, dir)

  // Then its time is the session it could read, and says the other is left out
  assert.equal(status, 0, stdout)
  assert.equal(section(stdout, 'issue 12').split('\n')[2], 'active: before the sign-off 10m 0s, the sign-off 5m 0s, rework 0s, re-entered 0s; rework and re-entered 0% of before (1 session with no transcript left out)')
})

test('a sign-off whose plan was run again before its pack was linted again counts each finding once', () => {
  // Given issue 42's first sign-off logging a second plan, as a resumed sign-off does, and its pack linted again after it
  const dir = gitProject({ 'README.md': 'cart\n' })
  const events = [...ROUNDS.events]
  events.splice(2, 0, ['10:03:10', 'sign-off-plan', { gates: ['code-review'] }])
  issue(dir, { ...ROUNDS, events })

  // When the report runs
  const { status, stdout } = runScript(SCRIPT, dir)

  // Then the transcript's two entries split the findings, so the first sign-off's pack counts once
  assert.equal(status, 0, stdout)
  assert.equal(section(stdout, 'issue 42').split('\n').slice(1, 4).join('\n'), 'sign-off: entered 2 times, re-entered 1 time\nactive: before the sign-off 20m 0s, the sign-off 4m 0s, rework 6m 0s, re-entered 3m 0s; rework and re-entered 45% of before\nfindings: 3, sent back 3 (fixed 3)')
})

test('a branch naming two issues counts its sign-off once in the totals and never as a class recurring across issues', () => {
  // Given issues 328 and 329 holding the same session and the same logged findings, as a branch naming both records them
  const dir = gitProject({ 'README.md': 'cart\n' })
  const both = { ...ROUNDS, branch: '328-329-cart' }
  issue(dir, { ...both, issue: '328' })
  for (const kind of ['sessions', 'events']) {
    const extension = kind === 'sessions' ? 'tsv' : 'jsonl'
    writeFileSync(join(dir, '.git', 'skrymer-ai', kind, `329.${extension}`), readFileSync(join(dir, '.git', 'skrymer-ai', kind, `328.${extension}`), 'utf8'))
  }

  // When the report runs
  const { status, stdout } = runScript(SCRIPT, dir)

  // Then each issue reads its own run, and the totals, the table and the recurring classes count the one run once, under both issues
  assert.equal(status, 0, stdout)
  assert.equal(section(stdout, 'issue 329').split('\n')[3], 'findings: 3, sent back 3 (fixed 3)')
  assert.equal(
    section(stdout, 'in total'),
    '--- in total\n' +
      'sign-offs re-entered: 1, in 1 of 1 issue with a session ledger (328 and 329 share their sessions, counted once)\n' +
      'active: before the sign-off 20m 0s, the sign-off 4m 0s, rework 6m 0s, re-entered 3m 0s; rework and re-entered 45% of before\n' +
      'findings: 3, sent back 3 (fixed 3)\n'
  )
  assert.match(section(stdout, 'findings by gate, class and step'), /\| code-reviewer \| edge-case \| test \| 1 \| 1 \| 328\+329 \|\n/)
  assert.equal(section(stdout, 'recurring across issues'), '--- recurring across issues\nnone: no finding class was recorded in more than one issue\n')
})

test('an issue a session of which lost one of its transcripts says its time counts that session in part', () => {
  // Given issue 12 signed off once, its session resumed into a second transcript that is gone
  const dir = gitProject({ 'README.md': 'cart\n' })
  issue(dir, ONCE)
  appendFileSync(join(dir, '.git', 'skrymer-ai', 'sessions', '12.tsv'), `2026-12-15T11:00:00.000Z\tstart\tresume\t5e551011-0000-4000-8000-000000000012\t12-empty-cart\t${join(tempDir('rework-gone-'), 'gone.jsonl')}\n`)

  // When the report runs
  const { status, stdout } = runScript(SCRIPT, dir)

  // Then its time says the session counts only in part
  assert.equal(status, 0, stdout)
  assert.equal(section(stdout, 'issue 12').split('\n')[2], 'active: before the sign-off 10m 0s, the sign-off 5m 0s, rework 0s, re-entered 0s; rework and re-entered 0% of before (1 session with a transcript gone counted in part)')
})

test('a findings row with no class, step or agent, or no row at all, reads as unrecorded rather than failing the report', () => {
  // Given two issues whose logs hold a row missing its step and agent, a null row and a row missing its class
  const dir = gitProject({ 'README.md': 'cart\n' })
  const events = join(dir, '.git', 'skrymer-ai', 'events')
  mkdirSync(events, { recursive: true })
  writeFileSync(join(events, '7.jsonl'), `${JSON.stringify({ at: '2026-12-14T10:00:00.000Z', type: 'findings', rows: [{ id: 'CR-1', class: 'logic', outcome: 'fixed' }, null, row('CR-2', 'code-reviewer', 'logic', 'test', 'fixed')] })}\n`)
  writeFileSync(join(events, '8.jsonl'), `${JSON.stringify({ at: '2026-12-15T10:00:00.000Z', type: 'findings', rows: [{ id: 'CR-1', agent: 'code-reviewer', step: 'lint', outcome: 'fixed' }, row('CR-2', 'code-reviewer', 'logic', 'lint', 'fixed')] })}\n`)

  // When the report runs
  const { status, stdout } = runScript(SCRIPT, dir)

  // Then the missing cells read unrecorded, the null row is skipped, and the recurring logic class tallies them
  assert.equal(status, 0, stdout)
  assert.equal(section(stdout, 'recurring across issues'), '--- recurring across issues\nlogic: 3 findings in issues 7, 8; by code-reviewer 2, unrecorded 1; catchable at lint 1, test 1, unrecorded 1\n')
})
