import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gitProject, runScript, writeFiles } from './git-fixture.mjs'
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
 * prompt `said`, what the conductor `wrote`, a `check`, `done`, `call` or `ask` tool call and its `returned` or
 * `failed` result) and of its [agents] (each `{ id, type, parent, entries }`), recorded in the project's
 * session ledger, and its workflow [events], each `[time, type, fields]`.
 */
function issue(dir, { issue: n, branch, day, entries, agents = [], events }) {
  const session = `5e551011-0000-4000-8000-0000000000${n}`
  const path = join(tempDir('rework-session-'), `${session}.jsonl`)
  const use = (id, name, input) => ({ type: 'assistant', message: { id: `msg_${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }], usage: {} } })
  const result = (id, isError) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'exit', is_error: isError }] } })
  const kinds = {
    said: (text) => ({ type: 'user', message: { role: 'user', content: text } }),
    wrote: (text) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }], usage: {} } }),
    check: (id) => use(id, 'Bash', { command: 'node /p/sign-off.mjs check' }),
    done: (id) => use(id, 'Bash', { command: 'node /p/sign-off.mjs done' }),
    call: (id) => use(id, 'Bash', { command: 'pnpm test' }),
    ask: (id) => use(id, 'AskUserQuestion', {}),
    returned: (id) => result(id, false),
    failed: (id) => result(id, true),
  }
  const transcript = (lines) => lines.map(([time, kind, value]) => line(branch, day, time, kinds[kind](value))).join('')
  writeFileSync(path, transcript(entries))
  const beside = join(path.replace(/\.jsonl$/, ''), 'subagents')
  if (agents.length) mkdirSync(beside, { recursive: true })
  for (const { id, type, parent, entries: lines } of agents) {
    writeFileSync(join(beside, `agent-${id}.jsonl`), transcript(lines))
    writeFileSync(join(beside, `agent-${id}.meta.json`), JSON.stringify({ agentType: type, ...(parent && { parentAgentId: parent }) }))
  }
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
    ['09:10:00', 'wrote', 'Built.'],
    ['10:00:00', 'said', SIGN_OFF],
    ['10:05:00', 'wrote', 'Signed off.'],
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
    ['09:20:00', 'wrote', 'Built.'],
    ['10:00:00', 'said', SIGN_OFF],
    ['10:01:00', 'check', 'k1'],
    ['10:04:00', 'failed', 'k1'],
    ['10:05:00', 'said', 'Fix the cart.'],
    ['10:11:00', 'wrote', 'Fixed.'],
    ['10:12:00', 'said', SIGN_OFF],
    ['10:15:00', 'wrote', 'Signed off.'],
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

/** The report's gate rows for [signOff]. */
const gates = (stdout, signOff) => section(stdout, 'gates by sign-off').split('\n').filter((row) => row.startsWith(`| ${signOff} |`))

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
      "sign-off 1: 5m 0s from start to its last line, with no end recorded; nothing ran for 0s, 0s of it waiting for the user's answer\n" +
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
      "sign-off 1: 5m 0s from start to close; nothing ran for 1m 0s, 0s of it waiting for the user's answer\n" +
      "sign-off 2: 3m 0s from start to its last line, with no end recorded; nothing ran for 0s, 0s of it waiting for the user's answer\n" +
      'findings: 3, sent back 3 (fixed 3)\n'
  )
  assert.deepEqual(
    gates(stdout, '42.1'),
    ['| 42.1 | code-reviewer | 0 | 0s | 2 | 2 | 2 | 2 |']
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
      "3 sign-offs: 13m 0s together; nothing ran for 1m 0s, 0s of it waiting for the user's answer\n" +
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

  // Then the first names why its time is missing, in its gate row too, and counts the finding, and the second says nothing is recorded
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
  assert.deepEqual(gates(partial.stdout, '7.1'), ['| 7.1 | code-reviewer | unavailable | unavailable | 1 | 3 | 3 | 0 |'])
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
  assert.equal(section(stdout, 'issue 42').split('\n').at(-2), 'findings: 3, sent back 3 (fixed 3)')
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
  assert.equal(section(stdout, 'issue 329').split('\n').at(-2), 'findings: 3, sent back 3 (fixed 3)')
  assert.deepEqual([gates(stdout, '328+329.1').length, gates(stdout, '328+329.2').length], [1, 1])
  assert.equal(
    section(stdout, 'in total'),
    '--- in total\n' +
      'sign-offs re-entered: 1, in 1 of 1 issue with a session ledger (328 and 329 share their sessions, counted once)\n' +
      'active: before the sign-off 20m 0s, the sign-off 4m 0s, rework 6m 0s, re-entered 3m 0s; rework and re-entered 45% of before\n' +
      "2 sign-offs: 8m 0s together; nothing ran for 1m 0s, 0s of it waiting for the user's answer\n" +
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

/** Issue 55's sign-off, planned at 10:00 and done at 16:00, with [entries] between them and [agents]. */
const signedOff = ({ entries, agents, events = [] }) => ({
  issue: '55',
  branch: '55-cart-fees',
  day: '17',
  entries: [['10:00:00', 'said', SIGN_OFF], ['10:10:00', 'wrote', 'The judges are running.'], ...entries, ['15:59:00', 'said', 'Close it.'], ['15:59:30', 'done', 'd1'], ['16:00:00', 'returned', 'd1']],
  agents,
  events: [['10:01:00', 'sign-off-plan', { gates: ['code-review'] }], ...events],
})

test('a sign-off reports how much of its time nothing ran, and how much of that waited for the user, not a call an agent runs for hours', () => {
  // Given a sign-off of six hours: an agent's test run of two, a question asked at its end and answered an hour and a half later, and an hour's rest no question explains
  const dir = gitProject({ 'README.md': 'cart\n' })
  const agents = [{ id: 'a1', type: 'core:break-it-tester', entries: [['10:10:00', 'said', 'Break it.'], ['10:10:30', 'call', 't1'], ['12:10:30', 'returned', 't1'], ['12:11:00', 'wrote', 'Nothing broke.']] }]
  const entries = [
    ['12:11:00', 'said', 'What did it find?'],
    ['12:30:00', 'ask', 'q1'],
    ['14:00:00', 'returned', 'q1'],
    ['14:59:00', 'wrote', 'Fixed. Next is the sweep.'],
  ]
  issue(dir, signedOff({ entries, agents }))

  // When the report runs
  const { status, stdout } = runScript(SCRIPT, dir)

  // Then the agent's two hours count as running, the question's wait on its own, and the last hour as neither
  assert.equal(status, 0, stdout)
  assert.match(stdout, /^times: /m)
  assert.equal(section(stdout, 'issue 55').split('\n')[3], "sign-off 1: 6h 0m from start to close; nothing ran for 2h 30m, 1h 30m of it waiting for the user's answer")
  assert.equal(section(stdout, 'issue 55').split('\n')[2], 'active: before the sign-off 0s, the sign-off 3h 30m, rework 0s, re-entered 0s; rework and re-entered none of before')
})

test('a pause the sign-off recorded waits for the user until they next type, though its message asked nothing', () => {
  // Given a sign-off paused at 11:00 with a message that holds no question, and nothing until the user closed it
  const dir = gitProject({ 'README.md': 'cart\n' })
  issue(dir, signedOff({ entries: [['10:50:00', 'said', 'Stop there.'], ['11:00:00', 'wrote', 'Paused. Next is the sweep.']], agents: [], events: [['11:00:00', 'sign-off-pause', { why: 'the user said to stop' }]] }))

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then the wait runs from the pause to the user's next prompt, and the 40 minutes before it are only idle
  assert.equal(section(stdout, 'issue 55').split('\n')[3], "sign-off 1: 6h 0m from start to close; nothing ran for 5h 39m, 4h 59m of it waiting for the user's answer")
})

test('each gate has its runs, agent time, rounds, findings and fixes, by sign-off and in total, an agent another launched counted in its gate', () => {
  // Given a sign-off whose code reviewer ran twice, once resumed after its hand-back and once with an agent of its own, one brief of it rendered twice, and an adversary that found nothing
  const dir = gitProject({ 'README.md': 'cart\n' })
  const ran = (from, to) => [[from, 'said', 'Judge it.'], [to, 'wrote', 'Judged.']]
  const agents = [
    { id: 'r1', type: 'core:code-reviewer', entries: [...ran('10:10:00', '10:14:00'), ...ran('11:14:00', '11:15:00')] },
    { id: 'r2', type: 'core:code-reviewer', entries: ran('12:00:00', '12:03:00') },
    { id: 'n1', type: 'general-purpose', parent: 'r2', entries: ran('12:00:30', '12:02:30') },
    { id: 'a1', type: 'core:adversary', entries: ran('10:10:00', '10:11:00') },
    { id: 'late', type: 'core:adversary', entries: ran('17:00:00', '17:30:00') },
  ]
  const briefs = [['10:09:00', 'code-reviewer', 'code-reviewer'], ['10:09:10', 'code-reviewer', 'code-reviewer'], ['11:59:00', 'code-reviewer', 'code-reviewer-2'], ['10:09:30', 'adversary', 'adversary']]
  const events = [
    ...briefs.map(([time, agent, name]) => [time, 'brief', { agent, name }]),
    ['12:10:00', 'findings', { rows: [row('CR-1', 'code-reviewer', 'logic', 'test', 'fixed'), row('CR2-1', 'code-reviewer-2', 'design', 'lint', 'other')] }],
  ]
  issue(dir, signedOff({ entries: [], agents, events }))
  issue(dir, ONCE)

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then the reviewer's rest between hand-backs isn't its time, the nested agent adds time and no run, the one launched after the close is left out, and the totals take in issue 12's reviewer
  assert.deepEqual(gates(stdout, '55.1'), ['| 55.1 | code-reviewer | 2 | 10m 0s | 2 | 2 | 2 | 1 |', '| 55.1 | adversary | 1 | 1m 0s | 1 | 0 | 0 | 0 |'])
  assert.deepEqual(gates(stdout, 'all'), ['| all | code-reviewer | 2 | 10m 0s | 3 | 4 | 4 | 2 |', '| all | adversary | 1 | 1m 0s | 1 | 0 | 0 | 0 |'])
})

test('a finding with two remedies counts once, and so does a survivor or a weakened test a later run rowed again, but one fixed again is another', () => {
  // Given a pack whose review finding split into a dismissed and two fixed remedies, with one mutant judged in two sweeps, one fixed in both, one fixed in the first by a test the engine never runs, and one weakened test in two runs
  const dir = gitProject({ 'README.md': 'cart\n' })
  const about = (cells, subject) => ({ ...cells, subject })
  const rows = [
    row('CR-1.a', 'code-reviewer', 'design', 'lint', 'other'),
    row('CR-1.b', 'code-reviewer', 'logic', 'test', 'fixed'),
    row('CR-1.c', 'code-reviewer', 'logic', 'test', 'fixed'),
    about(row('MT-1', 'mutant-triager-web', 'test-gap', 'tdd-red', 'fixed'), 'm1'),
    about(row('MT-2', 'mutant-triager-web', 'test-gap', 'judge-only', 'other'), 'm2'),
    about(row('MT2-1', 'mutant-triager-web-2', 'test-gap', 'judge-only', 'other'), 'm2'),
    about(row('MT3-1', 'mutant-triager-api', 'test-gap', 'judge-only', 'other'), 'm3'),
    about(row('MT2-2', 'mutant-triager-web-2', 'test-gap', 'tdd-red', 'fixed'), 'm1'),
    about(row('MT-3', 'mutant-triager-web', 'test-gap', 'tdd-red', 'fixed'), 'm4'),
    about(row('MT2-3', 'mutant-triager-web-2', 'test-gap', 'judge-only', 'other'), 'm4'),
    about(row('TW-1', 'test-weakening', 'test-weakened', 'own-review', 'justified'), 't1'),
    about(row('TW2-1', 'test-weakening-2', 'test-weakened', 'own-review', 'justified'), 't1'),
  ]
  issue(dir, signedOff({ entries: [], events: [['12:00:00', 'findings', { rows }]] }))

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then the gates keep their twelve rows and count seven findings and each fix made, the triager's rounds are one stack's sweeps, and every count of findings agrees
  assert.deepEqual(gates(stdout, '55.1'), [
    '| 55.1 | mutant-triager | 0 | 0s | 2 | 7 | 5 | 3 |',
    '| 55.1 | code-reviewer | 0 | 0s | 1 | 3 | 1 | 2 |',
    '| 55.1 | test-weakening | 0 | 0s | 2 | 2 | 1 | 0 |',
  ])
  assert.equal(section(stdout, 'issue 55').split('\n').at(-2), 'findings: 7, sent back 4 (fixed 4), justified 1, other 2')
  assert.match(section(stdout, 'findings by gate, class and step'), /\| code-reviewer \| logic \| test \| 1 \| 1 \| 55 \|\n/)
})

test('findings a release never logged read as unavailable, in the issue, its gates and the totals, and a logged pack with none as 0', () => {
  // Given a sign-off with a briefed judge and no findings event, and another issue whose pack logged no row
  const dir = gitProject({ 'README.md': 'cart\n' })
  issue(dir, signedOff({ entries: [], events: [['10:09:00', 'brief', { agent: 'adversary', name: 'adversary' }]] }))
  issue(dir, { ...ONCE, events: [ONCE.events[0], ['10:04:00', 'findings', { rows: [] }]] })

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then the first says why its findings are unavailable, the second has none, and the total says what it leaves out
  assert.equal(section(stdout, 'issue 55').split('\n').at(-2), 'findings: unavailable: no pack lint logged any here. It ran a release from before they were logged, or never reached a clean lint')
  assert.deepEqual(gates(stdout, '55.1'), ['| 55.1 | adversary | 0 | 0s | 1 | unavailable | unavailable | unavailable |'])
  assert.equal(section(stdout, 'issue 12').split('\n').at(-2), 'findings: 0, sent back 0')
  assert.equal(section(stdout, 'in total').split('\n').at(-2), 'findings: 0, sent back 0; unavailable in 1 of 2 sign-offs')
  assert.doesNotMatch(stdout, /findings: none/)
})

test('a sign-off the transcript shows no start of runs from its plan to its recorded end', () => {
  // Given an issue whose sign-off was started on another branch, so only its plan and its end are on this one
  const dir = gitProject({ 'README.md': 'cart\n' })
  const entries = [['10:00:00', 'said', 'Carry on.'], ['10:30:00', 'wrote', 'Reviewed.']]
  issue(dir, { ...ONCE, entries, events: [['10:10:00', 'sign-off-plan', {}], ['10:40:00', 'sign-off-done', {}]] })

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then its time is measured between the two events
  assert.equal(section(stdout, 'issue 12').split('\n')[3], "sign-off 1: 30m 0s from its plan to close; nothing ran for 10m 0s, 0s of it waiting for the user's answer")
})

test('a sign-off with a session whose transcript is gone gives its idle time as the most it can be', () => {
  // Given issue 12 signed off once, with a second session recorded whose transcript is gone
  const dir = gitProject({ 'README.md': 'cart\n' })
  issue(dir, ONCE)
  appendFileSync(join(dir, '.git', 'skrymer-ai', 'sessions', '12.tsv'), `2026-12-15T11:00:00.000Z\tstart\tresume\t5e551011-0000-4000-8000-000000000099\t12-empty-cart\t${join(tempDir('rework-gone-'), 'gone.jsonl')}\n`)

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then nothing ran for at most the time the read transcripts leave
  assert.match(section(stdout, 'issue 12').split('\n')[3], /; nothing ran for at most 0s, at most 0s of it waiting/)
})

test('a sign-off closed and started again without leaving it is one, and the time between its runs is not its own', () => {
  // Given a sign-off done at 11:00 and started again at 15:00 for another hour, with rows of a triager logged before subjects were
  const dir = gitProject({ 'README.md': 'cart\n' })
  const entries = [
    ['10:00:00', 'said', SIGN_OFF],
    ['10:59:00', 'done', 'd1'],
    ['11:00:00', 'returned', 'd1'],
    ['15:00:00', 'said', SIGN_OFF],
    ['15:59:00', 'done', 'd2'],
    ['16:00:00', 'returned', 'd2'],
  ]
  const events = [['15:30:00', 'findings', { rows: [row('MT-1', 'mutant-triager-web', 'test-gap', 'judge-only', 'other')] }]]
  issue(dir, { ...ONCE, entries, events })

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then it was entered once, over two hours and not six, and the report says why its survivors may be counted again
  assert.deepEqual(section(stdout, 'issue 12').split('\n').slice(1, 4).filter((text) => text.startsWith('sign-off')), [
    'sign-off: entered once, re-entered 0 times',
    "sign-off 1: 2h 0m from start to close; nothing ran for 0s, 0s of it waiting for the user's answer",
  ])
  assert.match(section(stdout, 'gates by sign-off'), /^a mutant-triager row logged by a release that named no subject counts again/m)
})

test('a sign-off whose transcripts are all gone has no time and no runs, not none of them', () => {
  // Given an issue signed off once, whose only transcript was deleted
  const dir = gitProject({ 'README.md': 'cart\n' })
  issue(dir, ONCE)
  rmSync(readFileSync(join(dir, '.git/skrymer-ai/sessions/12.tsv'), 'utf8').trim().split('\t').at(-1))

  // When the report runs
  const { status, stdout } = runScript(SCRIPT, dir)

  // Then no time is claimed, and its gate's runs and time read unavailable beside its findings
  assert.equal(status, 0, stdout)
  assert.doesNotMatch(stdout, /^sign-off 1: /m)
  assert.match(stdout, /^\| 12\.1 \| code-reviewer \| unavailable \| unavailable \| 1 \| 2 \| 2 \| 1 \|$/m)
})

test('an agent whose meta file was cut short, and a transcript line that holds nothing, leave the report whole', () => {
  // Given a sign-off with an agent whose meta file is empty, and a line of null in the session
  const dir = gitProject({ 'README.md': 'cart\n' })
  issue(dir, { ...ONCE, agents: [{ id: 'a1', type: 'core:adversary', entries: [['10:01:00', 'said', 'Judge.'], ['10:02:00', 'wrote', 'None.']] }] })
  const path = readFileSync(join(dir, '.git/skrymer-ai/sessions/12.tsv'), 'utf8').trim().split('\t').at(-1)
  writeFileSync(join(path.replace(/\.jsonl$/, ''), 'subagents', 'agent-a1.meta.json'), '')
  appendFileSync(path, 'null\n')

  // When the report runs
  const { status, stdout } = runScript(SCRIPT, dir)

  // Then the agent counts under no known gate
  assert.equal(status, 0, stdout)
  assert.match(stdout, /^\| 12\.1 \| unknown \(no meta file\) \| 1 \| 1m 0s /m)
})

test('a question put while an agent still ran waits only once the agent is done', () => {
  // Given a question from 11:00 to 14:00, and an agent's test run until 13:00
  const dir = gitProject({ 'README.md': 'cart\n' })
  const agents = [{ id: 'a1', type: 'core:break-it-tester', entries: [['10:10:00', 'said', 'Break it.'], ['10:10:00', 'call', 't1'], ['13:00:00', 'returned', 't1']] }]
  issue(dir, signedOff({ entries: [['11:00:00', 'ask', 'q1'], ['14:00:00', 'returned', 'q1']], agents }))

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then the hour after it alone is the user's
  assert.match(stdout, /^sign-off 1: .* 1h 0m of it waiting for the user's answer$/m)
})

test('a session ledger that names no session reads as unavailable, not as no time', () => {
  // Given an issue whose ledger is empty, and a plan and a null in its event log
  const dir = gitProject({ 'a.md': 'a\n' })
  writeFiles(dir, { '.git/skrymer-ai/sessions/7.tsv': '', '.git/skrymer-ai/events/7.jsonl': 'null\n{"at":"2026-01-01T10:00:00Z","type":"sign-off-plan","gates":[]}\n' })

  // When the rework is reported
  const { status, stdout } = runScript(SCRIPT, dir)

  // Then no time is claimed
  assert.equal(status, 0)
  assert.match(stdout, /^sign-off: unavailable: no session ledger$/m)
  assert.doesNotMatch(stdout, /before the sign-off 0s/)
})
