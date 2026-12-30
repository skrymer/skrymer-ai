import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gitProject, runScript, writeFiles } from './git-fixture.mjs'
import { fakeJournal } from './journal-fixture.mjs'
import { tempDir } from './temp-dir.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'rework.mjs')
// No report here asks a tracker for its bugs: escaped-bugs.test.mjs holds that.
process.env.SKRYMER_AI_GH = 'false'
// Nor does any read this computer's journal for its sleeps.
process.env.SKRYMER_AI_JOURNAL = fakeJournal()
const SIGN_OFF = '<command-message>core:feature-sign-off</command-message>\n<command-name>/core:feature-sign-off</command-name>'

/** A line of a session transcript on [branch] at [time] on 2026-12-[day], with the uuid Claude Code gives it. */
const line = (branch, day, time, entry) => {
  const fields = { isSidechain: false, gitBranch: branch, timestamp: `2026-12-${day}T${time}.000Z`, ...entry }
  return `${JSON.stringify({ uuid: createHash('sha1').update(JSON.stringify(fields)).digest('hex'), ...fields })}\n`
}

/**
 * Issue [issue]'s session on [branch], its transcript of [entries] (each `[time, kind, value]`: a
 * prompt `said`, what the conductor `wrote`, a response that `spent` output tokens (`[id, tokens, model]`), a `check`, `done`, `call`, `briefs` or `ask` tool call and its `returned` or
 * `failed` result, and a prompt `forwarded` to an agent) and of its [agents] (each `{ id, type, parent, description, entries }`), recorded in the project's
 * session ledger, and its workflow [events], each `[time, type, fields]`.
 */
function issue(dir, { issue: n, branch, day, entries, agents = [], events }) {
  const session = `5e551011-0000-4000-8000-0000000000${n}`
  const path = join(tempDir('rework-session-'), `${session}.jsonl`)
  const use = (id, name, input) => ({ type: 'assistant', message: { id: `msg_${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }], usage: {} } })
  const result = (id, isError, content = 'exit') => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } })
  const kinds = {
    said: (text) => ({ type: 'user', message: { role: 'user', content: text } }),
    wrote: (text) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }], usage: {} } }),
    spent: ([id, tokens, model = 'claude-opus-5-6']) => ({ type: 'assistant', message: { id, model, role: 'assistant', content: [{ type: 'text', text: 'Done.' }], usage: { output_tokens: tokens } } }),
    check: (id) => use(id, 'Bash', { command: 'node /p/sign-off.mjs check' }),
    done: (id) => use(id, 'Bash', { command: 'node /p/sign-off.mjs done' }),
    call: (id) => use(id, 'Bash', { command: 'pnpm test' }),
    briefs: (id) => use(id, 'Bash', { command: 'node /p/brief.mjs code-reviewer' }),
    ask: (id) => use(id, 'AskUserQuestion', {}),
    returned: (id) => result(id, false),
    failed: (id) => result(id, true),
    cut: (id) => result(id, true, "[Tool call interrupted: the session ended before this call's result was recorded, so its outcome is unknown.]"),
    handback: (message) => use('back', 'SubagentHandback', { message }),
    forwarded: (prompt) => ({ type: 'attachment', attachment: { type: 'queued_command', prompt, forwardedIntent: true } }),
  }
  const transcript = (lines) => lines.map(([time, kind, value]) => line(branch, day, time, kinds[kind](value))).join('')
  writeFileSync(path, transcript(entries))
  const beside = join(path.replace(/\.jsonl$/, ''), 'subagents')
  if (agents.length) mkdirSync(beside, { recursive: true })
  for (const { id, type, parent, description, entries: lines } of agents) {
    writeFileSync(join(beside, `agent-${id}.jsonl`), transcript(lines))
    writeFileSync(join(beside, `agent-${id}.meta.json`), JSON.stringify({ agentType: type, description, ...(parent && { parentAgentId: parent }) }))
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
    ['10:04:00', 'findings', { rows: [row('CR-1', 'code-reviewer', 'edge-case', 'test', 'fixed'), row('CR-2', 'code-reviewer', 'design', 'settling', 'other')] }],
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
      'size of sign-off 1: unavailable: its plan is from a release that logged none\n' +
      'speed: unavailable: no lines were logged for 12-empty-cart\n' +
      'decisions: unavailable: its release logged none\n' +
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
      'size of sign-off 1: unavailable: its plan is from a release that logged none\n' +
      'size of sign-off 2: unavailable: its plan is from a release that logged none\n' +
      'speed: unavailable: no lines were logged for 42-cart-total\n' +
      'decisions: unavailable: its release logged none\n' +
      'findings: 3, sent back 3 (fixed 3)\n'
  )
  assert.deepEqual(
    gates(stdout, '42.1'),
    ['| 42.1 | code-reviewer | 0 | 0s | 2 | 2 | 2 | 2 | - |']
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
      'speed: unavailable: no issue has one\n' +
      'decisions: unavailable: their releases logged none\n' +
      "escaped bugs: unavailable: gh couldn't list the bugs: no output\n" +
      'findings: 5, sent back 4 (fixed 4), other 1\n'
  )
  assert.equal(
    section(stdout, 'findings by gate, class and step'),
    '--- findings by gate, class and step\n' +
      '| gate | class | step | findings | sent back | issues |\n' +
      '| --- | --- | --- | --- | --- | --- |\n' +
      '| code-reviewer | edge-case | test | 2 | 2 | 12, 42 |\n' +
      '| adversary | missing-behaviour | judge-only | 1 | 1 | 42 |\n' +
      '| code-reviewer | design | settling | 1 | 0 | 12 |\n' +
      '| code-reviewer | logic | tdd-red | 1 | 1 | 42 |\n'
  )
  assert.equal(section(stdout, 'recurring across issues'), '--- recurring across issues\nedge-case: 2 findings in issues 12, 42; by code-reviewer 2; catchable at test 2\n')
})

test('an issue with no session ledger still reports its findings, its time and re-entries as unavailable with why, and a project with no record says so', () => {
  // Given one project whose issue logged findings but kept no ledger, and one with nothing recorded
  const dir = gitProject({ 'README.md': 'cart\n' })
  mkdirSync(join(dir, '.git', 'skrymer-ai', 'events'), { recursive: true })
  writeFileSync(join(dir, '.git', 'skrymer-ai', 'events', '7.jsonl'), `${JSON.stringify({ at: '2026-12-14T10:00:00.000Z', issue: '7', type: 'findings', rows: [row('CR-1', 'code-reviewer', 'interface', 'lint', 'justified'), row('CR-2', 'code-reviewer', 'interface', 'lint', 'ruled'), row('CR-3', 'code-reviewer', 'interface', 'lint', 'decided'), row('CR-4', 'code-reviewer', 'interface', 'lint', 'deferred')] })}\n`)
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
      'size of sign-off 1: unavailable: no plan was logged\n' +
      'speed: unavailable: no lines were logged\n' +
      'decisions: unavailable: its release logged none\n' +
      'findings: 4, sent back 0, justified 1, ruled 1, decided 1, deferred 1\n'
  )
  assert.equal(
    section(partial.stdout, 'in total'),
    '--- in total\nsign-offs re-entered: unavailable: no issue has a session ledger\nactive: unavailable: no issue has a session ledger\nspeed: unavailable: no issue has one\ndecisions: unavailable: its release logged none\nescaped bugs: unavailable: gh couldn\'t list the bugs: no output\nfindings: 4, sent back 0, justified 1, ruled 1, decided 1, deferred 1\n'
  )
  assert.deepEqual(gates(partial.stdout, '7.1'), ['| 7.1 | code-reviewer | unavailable | unavailable | 1 | 4 | 4 | 0 | unavailable |'])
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
      'speed: unavailable: no issue has one\n' +
      'decisions: unavailable: their releases logged none\n' +
      "escaped bugs: unavailable: gh couldn't list the bugs: no output\n" +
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

test('a sign-off whose user typed a review of decisions, or another skill before the next brief, is one run with its later agents, time and cost', () => {
  // Given sign-offs of six hours that launched a code reviewer at 13:00, after the user typed /core:review-decisions at 11:00, or /core:diagnose there and the conductor briefed the reviewer at 12:30
  const command = (name) => `<command-name>/${name}</command-name>`
  const agents = [{ id: 'a1', type: 'core:code-reviewer', entries: [['13:00:00', 'said', 'Review it.'], ['13:20:00', 'spent', ['r1', 1000]]] }]
  const after = (name, ...entries) => {
    const dir = gitProject({ 'README.md': 'cart\n' })
    issue(dir, signedOff({ entries: [['11:00:00', 'said', command(name)], ['11:10:00', 'wrote', 'Noted.'], ...entries], agents }))
    return runScript(SCRIPT, dir).stdout
  }

  // When the report runs on each
  const reports = [after('core:review-decisions'), after('core:diagnose', ['12:30:00', 'briefs', 'b1'], ['12:31:00', 'returned', 'b1'])]

  // Then each is one sign-off from 10:00 to its close, never re-entered, holding the reviewer's run, time and cost, and only the ten minutes of the other skill are rework
  for (const stdout of reports) {
    assert.match(stdout, /^sign-off: entered once, re-entered 0 times$/m)
    assert.match(stdout, /^sign-off 1: 6h 0m from start to close; /m)
    assert.match(stdout, /^\| 55\.1 \| code-reviewer \| 1 \| 20m 0s \|/m)
    assert.match(stdout, /^\| 55\.1 \| code-reviewer \| unavailable \| \$0\.0[1-9] \|/m)
  }
  assert.deepEqual(reports.map((stdout) => /, rework (.+?), /.exec(stdout)[1]), ['0s', '10m 0s'])
})

/** A journal line at [time] on 2026-12-[day], and one that begins the journal well before. */
const kernelSaid = (day, time, message, boot = 'b2') => [`2026-12-${day}T${time}.000Z`, message, boot]
const BEGINS = kernelSaid('01', '00:00:00', 'Linux version 6.17.0', 'b1')

test('the time the computer was asleep is in no active time, agent time or speed, and the time nothing ran says how much it was', () => {
  // Given a sign-off of six hours in which the computer slept twice in its agent's call of two, once for 30 minutes and once for 20 to a new boot, for 40 minutes while nothing ran, and for two hours after its close
  const dir = gitProject({ 'README.md': 'cart\n' })
  const agents = [{ id: 'a1', type: 'core:break-it-tester', entries: [['10:10:00', 'said', 'Break it.'], ['10:10:30', 'call', 't1'], ['12:10:30', 'returned', 't1'], ['12:11:00', 'wrote', 'Nothing broke.']] }]
  const spec = signedOff({ entries: [], agents, events: [['10:02:00', 'brief', { name: 'break-it-tester', agent: 'break-it-tester', sha256: 'x' }], ['10:03:00', 'brief', { name: 'break-it-tester-2', agent: 'break-it-tester', sha256: 'y' }]] })
  Object.assign(spec.events[0][2], { ends: true, size: 'full', lines: 1000 })
  issue(dir, spec)
  const journal = fakeJournal([
    BEGINS,
    kernelSaid(spec.day, '10:30:00', 'PM: suspend entry (s2idle)', 'b1'),
    kernelSaid(spec.day, '11:00:00', 'PM: suspend exit', 'b1'),
    kernelSaid(spec.day, '11:20:00', 'PM: suspend entry (s2idle)', 'b1'),
    kernelSaid(spec.day, '11:40:00', 'Linux version 6.17.0'),
    kernelSaid(spec.day, '14:00:00', 'PM: hibernation: hibernation entry (platform)'),
    kernelSaid(spec.day, '14:40:00', 'PM: hibernation: hibernation exit'),
    kernelSaid(spec.day, '17:00:00', 'PM: suspend entry (s2idle)'),
    kernelSaid(spec.day, '19:00:00', 'PM: suspend exit'),
  ])

  // When the report runs with no sleep known, and with that journal
  const [awake, slept] = [{}, { SKRYMER_AI_JOURNAL: journal }].map((env) => runScript(SCRIPT, dir, [], env).stdout)

  // Then the active time, the agent's time in both tables and the speed lose the 50 minutes, and the idle time gains them and says 1h 30m was sleep
  const line = (stdout, start) => stdout.split('\n').find((each) => each.startsWith(start))
  const figures = (stdout) => [line(stdout, 'active: '), line(stdout, 'sign-off 1: '), line(stdout, '1 sign-off: '), line(stdout, 'speed: '), line(stdout, '| 55.1 | break-it-tester | 1 |'), section(stdout, 'rounds of a gate that had several').split('\n').find((each) => each.includes('unmatched'))]
  assert.deepEqual(figures(awake), [
    'active: before the sign-off 0s, the sign-off 2h 12m, rework 0s, re-entered 0s; rework and re-entered none of before',
    "sign-off 1: 6h 0m from start to close; nothing ran for 3h 48m, 0s of it waiting for the user's answer",
    "1 sign-off: 6h 0m together; nothing ran for 3h 48m, 0s of it waiting for the user's answer",
    'speed: 2h 12m active per 1,000 changed source lines, over 1,000',
    '| 55.1 | break-it-tester | 1 | 2h 1m | 2 | unavailable | unavailable | unavailable | unavailable |',
    '| 55.1 | break-it-tester | unmatched | 1 | 2h 1m | $0.00 | - | - |',
  ])
  assert.deepEqual(figures(slept), [
    'active: before the sign-off 0s, the sign-off 1h 22m, rework 0s, re-entered 0s; rework and re-entered none of before',
    "sign-off 1: 6h 0m from start to close; nothing ran for 4h 38m, 0s of it waiting for the user's answer, 1h 30m of it with the computer asleep",
    "1 sign-off: 6h 0m together; nothing ran for 4h 38m, 0s of it waiting for the user's answer, 1h 30m of it with the computer asleep",
    'speed: 1h 22m active per 1,000 changed source lines, over 1,000',
    '| 55.1 | break-it-tester | 1 | 1h 11m | 2 | unavailable | unavailable | unavailable | unavailable |',
    '| 55.1 | break-it-tester | unmatched | 1 | 1h 11m | $0.00 | - | - |',
  ])
})

test('the journal is read once however many issues the report covers, from their first line on, and what is unknown is said once', () => {
  // Given two issues, the first line of the earlier at 09:00 on the 15th, and a journal that begins a day later
  const dir = gitProject({ 'README.md': 'cart\n' })
  issue(dir, ONCE)
  issue(dir, ROUNDS)
  const journal = fakeJournal([kernelSaid('16', '09:00:00', 'usb 1-1: new device')])

  // When the report runs with that journal, and with none that can be read
  const [short, none] = [journal, 'false'].map((SKRYMER_AI_JOURNAL) => runScript(SCRIPT, dir, [], { SKRYMER_AI_JOURNAL }).stdout)

  // Then one call reads the sleeps, since that first line, and each report has one line on what is unknown
  const calls = readFileSync(`${journal.split(' ')[1]}.log`, 'utf8').trim().split('\n').map((call) => JSON.parse(call))
  assert.deepEqual(calls.filter((args) => args.includes('-g')).map((args) => args.find((arg) => arg.startsWith('--since'))), [`--since=@${Date.parse('2026-12-15T09:00:00Z') / 1000}`])
  assert.deepEqual([short, none].map((stdout) => stdout.split('\n').filter((each) => each.startsWith('sleep: ')).map((each) => each.split(',')[0])), [['sleep: unknown up to 2026-12-16T09:00:00Z'], ['sleep: unknown']])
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
  assert.deepEqual(gates(stdout, '55.1'), ['| 55.1 | code-reviewer | 2 | 10m 0s | 2 | 2 | 2 | 1 | 6.0 |', '| 55.1 | adversary | 1 | 1m 0s | 1 | 0 | 0 | 0 | 0.0 |'])
  assert.deepEqual(gates(stdout, 'all'), ['| all | code-reviewer | 2 | 10m 0s | 3 | 4 | 4 | 2 | 6.0 (1 of 2 sign-offs) |', '| all | adversary | 1 | 1m 0s | 1 | 0 | 0 | 0 | 0.0 |'])
})

/** The brief event of a brief whose text is [text], rendered at [time] for [agent] under [name]. */
const rendered = (time, agent, name, text) => [time, 'brief', { agent, name, sha256: createHash('sha256').update(text).digest('hex') }]
const costs = (stdout, signOff) => section(stdout, 'costs by sign-off').split('\n').filter((row) => row.startsWith(`| ${signOff} |`)).map((row) => row.split(' | ').slice(1, 5).join(' | '))

test('each gate has its cost and the cost of a fix, the main session what it spent in the sign-off, each response once and a nested agent in its gate', () => {
  // Given a sign-off whose session spent before and in it and whose reviewer launched an agent, one response held by two lines and one copied into the agent's transcript
  const dir = gitProject({ 'README.md': 'cart\n' })
  const agents = [
    { id: 'r1', type: 'core:code-reviewer', entries: [['10:10:00', 'said', 'Judge one.'], ['10:11:00', 'spent', ['m1', 100_000]], ['10:11:01', 'spent', ['m1', 100_000]]] },
    { id: 'n1', type: 'general-purpose', parent: 'r1', entries: [['10:11:00', 'said', 'Look.'], ['10:11:00', 'spent', ['m1', 100_000]], ['10:12:00', 'spent', ['m2', 50_000]]] },
  ]
  const events = [rendered('10:09:00', 'code-reviewer', 'code-reviewer', 'Judge one.'), ['12:10:00', 'findings', { rows: [row('CR-1', 'code-reviewer', 'logic', 'test', 'fixed'), row('CR-2', 'code-reviewer', 'logic', 'test', 'fixed'), row('V-1', 'verify', 'logic', 'test', 'fixed')] }]]
  issue(dir, signedOff({ entries: [['09:30:00', 'spent', ['b1', 1_000_000]], ['10:20:00', 'spent', ['s1', 200_000]]], agents, events }))

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then the session's 200,000 tokens and the reviewer's 150,000 are priced, and the walk, which is no agent, has no row
  assert.deepEqual(costs(stdout, '55.1'), ['main session | - | $4.00 | -', 'code-reviewer | 2 | $3.00 | $1.50'])
  assert.deepEqual(costs(stdout, 'all'), ['main session | - | $4.00 | -', 'code-reviewer | 2 | $3.00 | $1.50'])
})

test('the agents simplify and /code-review launched count to them, and the resolutions pass shows what it rejected in place of fixes', () => {
  // Given a sign-off with an agent of each skill, one no skill describes, a judge whose description names simplify, and a resolutions pass that rejected two of three rows
  const dir = gitProject({ 'README.md': 'cart\n' })
  const ran = (id, type, description) => ({ id, type, description, entries: [['10:10:00', 'said', 'Judge.'], ['10:11:00', 'spent', [`m-${id}`, 50_000]]] })
  const agents = [ran('s1', 'Explore', 'Simplify: reuse'), ran('c1', 'general-purpose', '/code-review high 7954a21'), ran('g1', 'general-purpose', 'Audit what /code-review and simplify did'), ran('a1', 'core:adversary', 'Simplify nothing')]
  const pass = ran('p1', 'core:resolutions', 'Judge the pack')
  pass.entries.push(['10:12:00', 'handback', '| id | verdict | why |\n| --- | --- | --- |\n| CR-1 | REJECTED | no red |\n| CR-2 | UPHELD | ruled |\n| AD-1 | REJECTED | open |'])
  issue(dir, signedOff({ entries: [], agents: [...agents, pass], events: [['12:10:00', 'findings', { rows: [] }]] }))

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then only the type of Claude Code's own that a skill describes goes to that skill
  assert.deepEqual(costs(stdout, '55.1').sort(), [
    '/code-review | - | $1.00 | -',
    'adversary | 0 | $1.00 | -',
    'general-purpose | 0 | $1.00 | -',
    'main session | - | $0.00 | -',
    'resolutions | 2 rejected | $1.00 | -',
    'simplify | - | $1.00 | -',
  ])
})

test('a cost that leaves something out is the least it can be, and no fix has a cost by it', () => {
  // Given a reviewer that ran partly on a model with no price in one sign-off, and one whose transcripts are gone in another
  const dir = gitProject({ 'README.md': 'cart\n' })
  const agents = [{ id: 'r1', type: 'core:code-reviewer', entries: [['10:10:00', 'said', 'Judge.'], ['10:11:00', 'spent', ['m1', 100_000]], ['10:12:00', 'spent', ['m2', 100_000, 'claude-next-9']]] }]
  const events = [rendered('10:09:00', 'code-reviewer', 'code-reviewer', 'Judge.'), ['12:10:00', 'findings', { rows: [row('CR-1', 'code-reviewer', 'logic', 'test', 'fixed')] }]]
  issue(dir, signedOff({ entries: [], agents, events }))
  issue(dir, ONCE)
  rmSync(readFileSync(join(dir, '.git/skrymer-ai/sessions/12.tsv'), 'utf8').trim().split('\t').at(-1))

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then the model is named, and the sign-off with no transcript is unavailable, not free
  assert.match(section(stdout, 'costs by sign-off'), /^no price for claude-next-9: its tokens count and its cost doesn't$/m)
  assert.ok(costs(stdout, '55.1').includes('code-reviewer | 1 | at least $2.00 | unavailable'), stdout)
  assert.deepEqual(costs(stdout, '12.1'), ['main session | - | unavailable | -', 'code-reviewer | 1 | unavailable | unavailable'])
  assert.ok(costs(stdout, 'all').includes('code-reviewer | 2 | at least $2.00 | unavailable'), stdout)
})

test('a sign-off that lost one of its two sessions gives each cost as the least it can be, in the totals too', () => {
  // Given a sign-off with a reviewer, whose issue had an earlier session with its transcript gone
  const dir = gitProject({ 'README.md': 'cart\n' })
  const agents = [{ id: 'r1', type: 'core:code-reviewer', entries: [['10:10:00', 'said', 'Judge.'], ['10:11:00', 'spent', ['m1', 100_000]]] }]
  issue(dir, signedOff({ entries: [['10:20:00', 'spent', ['s1', 50_000]]], agents, events: [rendered('10:09:00', 'code-reviewer', 'code-reviewer', 'Judge.'), ['12:10:00', 'findings', { rows: [row('CR-1', 'code-reviewer', 'logic', 'test', 'fixed')] }]] }))
  const ledger = join(dir, '.git/skrymer-ai/sessions/55.tsv')
  writeFileSync(ledger, `2026-12-17T08:00:00.000Z\tstart\tstartup\t5e551011-0000-4000-8000-000000000099\t55-cart-fees\t${join(dir, 'gone.jsonl')}\n${readFileSync(ledger, 'utf8')}`)

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then neither the session's cost nor the reviewer's reads as whole
  for (const signOff of ['55.1', 'all']) assert.deepEqual(costs(stdout, signOff), ['code-reviewer | 1 | at least $2.00 | unavailable', 'main session | - | at least $1.00 | -'])
})

test('a gate\'s total over a sign-off whose cost is whole and one whose cost is unknown is the least it can be', () => {
  // Given a reviewer whose sign-off has every transcript, and issue 12's, whose only transcript is gone
  const dir = gitProject({ 'README.md': 'cart\n' })
  const agents = [{ id: 'r1', type: 'core:code-reviewer', entries: [['10:10:00', 'said', 'Judge.'], ['10:11:00', 'spent', ['m1', 100_000]]] }]
  issue(dir, signedOff({ entries: [], agents, events: [rendered('10:09:00', 'code-reviewer', 'code-reviewer', 'Judge.'), ['12:10:00', 'findings', { rows: [row('CR-1', 'code-reviewer', 'logic', 'test', 'fixed')] }]] }))
  issue(dir, ONCE)
  rmSync(readFileSync(join(dir, '.git/skrymer-ai/sessions/12.tsv'), 'utf8').trim().split('\t').at(-1))

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then the one sign-off is whole, and the total isn't
  assert.ok(costs(stdout, '55.1').includes('code-reviewer | 1 | $2.00 | $2.00'), stdout)
  assert.ok(costs(stdout, 'all').includes('code-reviewer | 2 | at least $2.00 | $2.00 (1 of 2 sign-offs)'), stdout)
})

test('fixes an earlier entry\'s round found are not divided by a later entry\'s cost, though the pack still holds them', () => {
  // Given a sign-off entered twice whose tester ran in each, the pack linted in the second alone, and the weakening check rowed twice
  const dir = gitProject({ 'README.md': 'cart\n' })
  const ran = (id, from, to, brief) => ({ id, type: 'core:break-it-tester', entries: [[from, 'said', brief], [to, 'spent', [`m-${id}`, 50_000]]] })
  const rows = [row('EX-1', 'break-it-tester', 'logic', 'test', 'fixed'), row('EX-2', 'break-it-tester-2', 'logic', 'test', 'fixed'), row('TW-1', 'test-weakening', 'logic', 'test', 'restored'), row('TW2-1', 'test-weakening-2', 'logic', 'test', 'restored')]
  const events = [
    ['10:00:30', 'sign-off-plan', { gates: [] }],
    rendered('10:01:00', 'break-it-tester', 'break-it-tester', 'Break it.'),
    ['10:12:30', 'sign-off-plan', { gates: [] }],
    rendered('10:12:40', 'break-it-tester', 'break-it-tester-2', 'Again.'),
    ['10:14:30', 'findings', { rows }],
  ]
  issue(dir, { ...ROUNDS, agents: [ran('t1', '10:01:10', '10:03:00', 'Break it.'), ran('t2', '10:12:50', '10:14:00', 'Again.')], events })

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then no fix has a cost, the round of the first entry has none in the second, and a check that is a script has no round
  assert.ok(costs(stdout, '42.2').includes('break-it-tester | 2 | $1.00 | unavailable'), stdout)
  assert.ok(costs(stdout, 'all').includes('break-it-tester | 2 | $2.00 | unavailable'), stdout)
  assert.match(gates(stdout, '42.2').join('\n'), /\| break-it-tester \|.*\| unavailable \|$/m)
  assert.deepEqual(section(stdout, 'rounds of a gate that had several').split('\n').slice(3, -1), [
    '| 42.2 | break-it-tester | break-it-tester-2 | 1 | 1m 10s | $1.00 | 1 | 1 |',
    '| 42.2 | break-it-tester | break-it-tester | 0 | - | - | 1 | 1 |',
  ])
})

test('a gate with several rounds lists each by the brief its runs were sent, one relaunched on the same brief included', () => {
  // Given a tester's two rounds, the second launched twice, a run sent a brief the log doesn't hold, and a reviewer's only round
  const dir = gitProject({ 'README.md': 'cart\n' })
  const ran = (id, type, from, to, brief) => ({ id, type, entries: [[from, 'said', brief], [to, 'spent', [`m-${id}`, 50_000]]] })
  const agents = [
    ran('t1', 'core:break-it-tester', '10:10:00', '10:14:00', 'Break it.'),
    ran('t2', 'core:break-it-tester', '10:20:00', '10:21:00', 'Break it again.\n'),
    ran('t3', 'core:break-it-tester', '10:30:00', '10:32:00', 'Break it again.'),
    ran('t4', 'core:break-it-tester', '10:40:00', '10:41:00', 'Have a look.'),
    ran('r1', 'core:code-reviewer', '10:10:00', '10:11:00', 'Judge.'),
  ]
  const events = [
    rendered('10:09:00', 'break-it-tester', 'break-it-tester', 'Break it.'),
    rendered('10:09:30', 'code-reviewer', 'code-reviewer', 'Judge.'),
    rendered('10:19:00', 'break-it-tester', 'break-it-tester-2', 'Break it again.'),
    ['12:10:00', 'findings', { rows: [row('EX-1.1', 'break-it-tester', 'logic', 'test', 'fixed'), row('EX-1.2', 'break-it-tester', 'logic', 'test', 'fixed'), row('EX-2', 'break-it-tester-2', 'logic', 'test', 'other')] }],
  ]
  issue(dir, signedOff({ entries: [], agents, events }))

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then the reviewer isn't listed, and a finding with two remedies is one with two fixes
  assert.deepEqual(section(stdout, 'rounds of a gate that had several').split('\n').slice(3, -1), [
    '| 55.1 | break-it-tester | break-it-tester | 1 | 4m 0s | $1.00 | 1 | 2 |',
    '| 55.1 | break-it-tester | break-it-tester-2 | 2 | 3m 0s | $2.00 | 1 | 0 |',
    '| 55.1 | break-it-tester | unmatched | 1 | 1m 0s | $1.00 | - | - |',
  ])
})

test('an agent sent a prompt typed in an earlier sign-off counts in the one it ran in', () => {
  // Given issue 42's two sign-offs, and a code reviewer of the second whose transcript opens with a prompt typed in the first
  const dir = gitProject({ 'README.md': 'cart\n' })
  const agents = [{ id: 'r1', type: 'core:code-reviewer', entries: [['10:02:00', 'forwarded', 'Keep the label.'], ['10:13:00', 'said', 'Judge it.'], ['10:14:00', 'wrote', 'Judged.']] }]
  issue(dir, { ...ROUNDS, agents })

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then the second sign-off has its run and its time, and the first has neither
  assert.match(gates(stdout, '42.1').join('\n'), /\| code-reviewer \| 0 \| 0s \|/)
  assert.match(gates(stdout, '42.2').join('\n'), /\| code-reviewer \| 1 \| 1m 0s \|/)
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
    '| 55.1 | mutant-triager | 0 | 0s | 2 | 7 | 5 | 3 | - |',
    '| 55.1 | code-reviewer | 0 | 0s | 1 | 3 | 1 | 2 | - |',
    '| 55.1 | test-weakening | 0 | 0s | 2 | 2 | 1 | 0 | - |',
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
  assert.deepEqual(gates(stdout, '55.1'), ['| 55.1 | adversary | 0 | 0s | 1 | unavailable | unavailable | unavailable | unavailable |'])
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
  assert.match(stdout, /^\| 12\.1 \| code-reviewer \| unavailable \| unavailable \| 1 \| 2 \| 2 \| 1 \| unavailable \|$/m)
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

/** A sign-off plan at [time] with [fields], as a release that records a sign-off's end logs it. */
const planned = (time, fields) => [time, 'sign-off-plan', { gates: [], ends: true, ...fields }]
/** The line of [stdout]'s section [title] that starts with [start]. */
const lineOf = (stdout, title, start) => section(stdout, title).split('\n').find((each) => each.startsWith(start))
/** The decisions file of issue [n] in [dir], an entry for each of [entries], its fields. */
const decided = (dir, n, entries) => writeFiles(dir, { [`.git/skrymer-ai/decisions/${n}.md`]: entries.map((fields, i) => `## D-${i + 1}: Which?\n\n- **Decided:** this\n${Object.entries(fields).map(([name, value]) => `- **${name}:** ${value}\n`).join('')}\n`).join('') })

test('each sign-off has its size and lines, one that grew has both, and what was not logged is unavailable', () => {
  // Given a small sign-off, one grown to full and planned again, a full one whose lines could not be counted, one of an older release, and a small one given up with an end before a full one
  const dir = gitProject({ 'README.md': 'cart\n' })
  const events = {
    1: [planned('10:00:30', { size: 'small', lines: 1 })],
    2: [planned('10:00:30', { size: 'small', lines: 80 }), planned('10:02:00', { size: 'full', lines: 240, grown: true }), planned('10:03:00', { size: 'full', lines: 250 })],
    3: [planned('10:00:30', { size: 'full' })],
    4: [['10:00:30', 'sign-off-plan', { gates: [] }]],
    5: [planned('10:00:30', { size: 'small', lines: 80 }), ['10:01:00', 'sign-off-done', {}], planned('10:02:00', { size: 'full', lines: 300 })],
  }
  for (const [n, own] of Object.entries(events)) issue(dir, { ...ONCE, issue: n, branch: `${n}-cart`, events: own })

  // When the report runs
  const { status, stdout } = runScript(SCRIPT, dir)

  // Then each reads as it was planned
  assert.equal(status, 0, stdout)
  assert.deepEqual(
    Object.keys(events).map((n) => lineOf(stdout, `issue ${n}`, 'size of sign-off 1: ')),
    [
      'size of sign-off 1: small, 1 changed source line',
      'size of sign-off 1: small, 80 changed source lines, grown to full, 240 changed source lines',
      'size of sign-off 1: full, changed source lines unavailable',
      'size of sign-off 1: unavailable: its plan is from a release that logged none',
      'size of sign-off 1: full, 300 changed source lines',
    ]
  )
})

test('an issue’s speed is its sign-offs’ active time for the lines of every branch they ran on', () => {
  // Given an issue signed off in five active minutes on one branch, and an issue of two branches whose two sign-offs took eight between them
  const dir = gitProject({ 'README.md': 'cart\n' })
  issue(dir, { ...ONCE, events: [planned('10:00:30', { size: 'full', lines: 500 })] })
  issue(dir, { ...ROUNDS, events: [planned('10:00:30', { size: 'full', lines: 90 }), planned('10:01:00', { size: 'full', lines: 100 }), planned('10:12:30', { size: 'small', lines: 25 })] })
  const log = join(dir, '.git/skrymer-ai/events/42.jsonl')
  const [first, second, last] = readFileSync(log, 'utf8').trim().split('\n')
  writeFileSync(log, `${[first, second, last.replace('42-cart-total', '42-overturn')].join('\n')}\n`)

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then each branch counts its last plan's lines, and the total adds both issues up
  assert.equal(lineOf(stdout, 'issue 12', 'speed: '), 'speed: 10m 0s active per 1,000 changed source lines, over 500')
  assert.equal(lineOf(stdout, 'issue 42', 'speed: '), 'speed: 56m 0s active per 1,000 changed source lines, over 125')
  assert.equal(lineOf(stdout, 'in total', 'speed: '), 'speed: 19m 12s active per 1,000 changed source lines, over 625, in 2 of 2 issues')
})

test('an issue’s speed leaves out the hours its session was gone in the middle of a call', () => {
  // Given a sign-off of five active minutes whose last call was cut off, and answered when the session was resumed six hours on
  const dir = gitProject({ 'README.md': 'cart\n' })
  const entries = [...ONCE.entries, ['10:05:00', 'call', 'c1'], ['16:05:00', 'cut', 'c1']]
  issue(dir, { ...ONCE, entries, events: [planned('10:00:30', { size: 'full', lines: 500 })] })

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then only the five minutes count
  assert.equal(lineOf(stdout, 'issue 12', 'speed: '), 'speed: 10m 0s active per 1,000 changed source lines, over 500')
})

test('an issue whose speed would mislead has none, and says why', () => {
  // Given issues with only a small sign-off, with no source line changed, with a plan that logged no lines, and with no session ledger
  const dir = gitProject({ 'README.md': 'cart\n' })
  const cases = { 1: { size: 'small', lines: 5 }, 2: { size: 'full', lines: 0 }, 3: { size: 'full' }, 4: { size: 'full', lines: 200 } }
  for (const [n, fields] of Object.entries(cases)) issue(dir, { ...ONCE, issue: n, branch: `${n}-cart`, events: [planned('10:00:30', fields)] })
  rmSync(join(dir, '.git/skrymer-ai/sessions/4.tsv'))

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then none has a rate, nor has the total
  assert.deepEqual(
    [1, 2, 3, 4].map((n) => lineOf(stdout, `issue ${n}`, 'speed: ')),
    [
      'speed: none: only small sign-offs, whose cost is mostly fixed',
      'speed: none: no source line changed',
      'speed: unavailable: no lines were logged for 3-cart',
      'speed: unavailable: a sign-off has no time, as its session ledger or its transcripts are gone',
    ]
  )
  assert.equal(lineOf(stdout, 'in total', 'speed: '), 'speed: unavailable: no issue has one')
})

test('a speed with a transcript gone is the least it can be, and a branch naming two issues counts once in the total', () => {
  // Given a sign-off on a branch of two issues, a second session of which has lost its transcript
  const dir = gitProject({ 'README.md': 'cart\n' })
  issue(dir, { ...ONCE, issue: '328', branch: '328-329-cart', events: [planned('10:00:30', { size: 'full', lines: 500 })] })
  appendFileSync(join(dir, '.git/skrymer-ai/sessions/328.tsv'), `2026-12-15T11:00:00.000Z\tstart\tresume\t5e551011-0000-4000-8000-000000000099\t328-329-cart\t${join(tempDir('rework-gone-'), 'gone.jsonl')}\n`)
  for (const file of ['sessions/328.tsv', 'events/328.jsonl']) writeFileSync(join(dir, '.git/skrymer-ai', file.replace('328', '329')), readFileSync(join(dir, '.git/skrymer-ai', file), 'utf8'))
  decided(dir, 328, [{ 'Your answer': '"fine"', Outcome: 'kept' }])

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then both issues and the total read the same time, lines and decision
  for (const n of [328, 329]) {
    assert.equal(lineOf(stdout, `issue ${n}`, 'speed: '), 'speed: at least 10m 0s active per 1,000 changed source lines, over 500')
    assert.equal(lineOf(stdout, `issue ${n}`, 'decisions: '), 'decisions: 1 logged, 1 answered, 0 overturned')
  }
  assert.equal(lineOf(stdout, 'in total', 'speed: '), 'speed: at least 10m 0s active per 1,000 changed source lines, over 500, in 2 of 2 issues')
  assert.equal(lineOf(stdout, 'in total', 'decisions: '), 'decisions: 1 logged, 1 answered, 0 overturned')
})

test('decisions count as logged, answered and overturned, and none logged is told from a release that logged none', () => {
  // Given an issue with a decision waiting, one kept, one overturned with no commit yet, and two answered before outcomes were kept, one naming the commit that overturned it; one that logged none; and one of an older release
  const dir = gitProject({ 'README.md': 'cart\n' })
  const answer = { 'Your answer': '"so be it"' }
  issue(dir, { ...ONCE, issue: '1', branch: '1-cart', events: [planned('10:00:30', { size: 'full', lines: 200 })] })
  issue(dir, { ...ONCE, issue: '2', branch: '2-cart', events: [planned('10:00:30', { size: 'full', lines: 200 })] })
  issue(dir, { ...ONCE, issue: '3', branch: '3-cart' })
  decided(dir, 1, [{}, { ...answer, Outcome: 'kept' }, { ...answer, Outcome: 'overturned' }, { ...answer, 'Overturned by': '1a2b3c4' }, answer])

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then each says what is known
  assert.equal(lineOf(stdout, 'issue 1', 'decisions: '), 'decisions: 5 logged, 4 answered, 2 overturned; 1 answered with its outcome unavailable')
  assert.equal(lineOf(stdout, 'issue 2', 'decisions: '), 'decisions: none logged')
  assert.equal(lineOf(stdout, 'issue 3', 'decisions: '), 'decisions: unavailable: its release logged none')
  assert.equal(lineOf(stdout, 'in total', 'decisions: '), 'decisions: 5 logged, 4 answered, 2 overturned; 1 answered with its outcome unavailable; unavailable in 1 of 3 issues')
})

test('each gate has its fixes per hour of agent time, from sign-offs that have both', () => {
  // Given a sign-off whose reviewer ran half an hour for two fixes, one whose reviewer's half hour logged no findings, and one with a transcript gone
  const dir = gitProject({ 'README.md': 'cart\n' })
  const agents = [{ id: 'r1', type: 'core:code-reviewer', entries: [['10:10:00', 'said', 'Judge it.'], ['10:40:00', 'wrote', 'Judged.']] }]
  const findings = ['12:10:00', 'findings', { rows: [row('CR-1', 'code-reviewer', 'logic', 'test', 'fixed'), row('CR-2', 'code-reviewer', 'logic', 'test', 'fixed'), row('TW-1', 'test-weakening', 'test-weakened', 'own-review', 'restored')] }]
  const ran = (n, events) => issue(dir, { ...signedOff({ entries: [], agents, events }), issue: n, branch: `${n}-cart`, day: String(n - 40) })
  ran('55', [findings])
  ran('56', [])
  ran('57', [findings])
  appendFileSync(join(dir, '.git/skrymer-ai/sessions/57.tsv'), `2026-12-17T11:00:00.000Z\tstart\tresume\t5e551011-0000-4000-8000-000000000099\t57-cart\t${join(tempDir('rework-gone-'), 'gone.jsonl')}\n`)

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then a script's row has no rate, a rate missing a figure is unavailable, and the total is the first sign-off's
  const rates = (signOff) => gates(stdout, signOff).map((each) => each.split(' | ').filter((_, i) => i === 1 || i === 8).join(' ').replace(' |', ''))
  assert.deepEqual(rates('55.1'), ['code-reviewer 4.0', 'test-weakening -'])
  assert.deepEqual(rates('56.1'), ['code-reviewer unavailable'])
  assert.deepEqual(rates('57.1'), ['code-reviewer unavailable', 'test-weakening unavailable'])
  assert.deepEqual(rates('all'), ['code-reviewer 4.0 (1 of 3 sign-offs)', 'test-weakening -'])
})

test('with no start in a transcript, plans on one branch are one sign-off until its end, and another branch’s are another', () => {
  // Given plans on two branches of one issue, the first given up and then planned twice, and no transcript that shows a start
  const dir = gitProject({ 'README.md': 'cart\n' })
  const entries = [['10:00:00', 'said', 'Carry on.'], ['10:30:00', 'wrote', 'Reviewed.']]
  const events = [planned('10:01:00', { size: 'small', lines: 5 }), ['10:02:00', 'sign-off-done', {}], planned('10:03:00', { size: 'small', lines: 80 }), planned('10:04:00', { size: 'full', lines: 300 }), planned('10:05:00', { size: 'full', lines: 200, grown: true }), ['10:06:00', 'sign-off-done', {}]]
  issue(dir, { ...ONCE, entries, events })
  const log = join(dir, '.git/skrymer-ai/events/12.jsonl')
  writeFileSync(log, readFileSync(log, 'utf8').split('\n').map((each, i) => (i === 3 ? each.replace('12-empty-cart', '12-overturn') : each)).join('\n'))

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then there are three, and the one on the other branch isn't what the second grew to
  assert.deepEqual(section(stdout, 'issue 12').split('\n').filter((each) => each.startsWith('size of')), [
    'size of sign-off 1: small, 5 changed source lines',
    'size of sign-off 2: small, 80 changed source lines, grown to full, 200 changed source lines',
    'size of sign-off 3: full, 300 changed source lines',
  ])
})

/** Writes issue [n]'s event log in [dir] as [events], each `[time, type, fields]`, a field given in `fields` over its own. */
const logged = (dir, n, events) => writeFiles(dir, { [`.git/skrymer-ai/events/${n}.jsonl`]: events.map(([time, type, fields]) => `${JSON.stringify({ at: `2026-12-15T${time}.000Z`, issue: n, by: 'test', type, ...fields })}\n`).join('') })

test('a sign-off left open on one branch runs to its last line, though another branch planned one meanwhile', () => {
  // Given no transcript that shows a start, a branch planned at 10:00 and never ended, and another planned at 10:02 and ended at 10:10
  const dir = gitProject({ 'README.md': 'cart\n' })
  issue(dir, { ...ONCE, entries: [['10:00:00', 'said', 'Carry on.'], ['11:00:00', 'wrote', 'Reviewed.']], events: [] })
  logged(dir, 12, [planned('10:00:00', { branch: '12-b', size: 'full', lines: 400 }), planned('10:02:00', { branch: '12-c', size: 'full', lines: 100 }), ['10:10:00', 'sign-off-done', { branch: '12-c' }]])

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then the first takes the whole hour and says it has no end, and both count in the speed
  assert.match(stdout, /^sign-off 1: 1h 0m from its plan to its last line, with no end recorded;/m)
  assert.match(stdout, /^sign-off 2: 8m 0s from its plan to close;/m)
  assert.equal(lineOf(stdout, 'issue 12', 'speed: '), 'speed: 2h 16m active per 1,000 changed source lines, over 500')
})

test('the total speed keeps the time of an issue that shares one branch and has another of its own', () => {
  // Given issue 30, signed off for an hour on a branch of its own and one it shares with issue 31, whose own record holds only the shared one's half hour
  const dir = gitProject({ 'README.md': 'cart\n' })
  const entries = (end) => [['10:00:00', 'said', SIGN_OFF], [end, 'wrote', 'Signed off.']]
  issue(dir, { ...ONCE, issue: '30', branch: '30-31-x', entries: entries('11:00:00'), events: [] })
  issue(dir, { ...ONCE, issue: '31', branch: '30-31-x', entries: entries('10:30:00'), events: [] })
  const shared = planned('10:00:30', { branch: '30-31-x', size: 'full', lines: 300 })
  logged(dir, 30, [shared, planned('10:40:00', { branch: '30-y', size: 'full', lines: 200 })])
  logged(dir, 31, [shared])

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then the total is the hour over both branches
  assert.equal(lineOf(stdout, 'issue 30', 'speed: '), 'speed: 2h 0m active per 1,000 changed source lines, over 500')
  assert.equal(lineOf(stdout, 'issue 31', 'speed: '), 'speed: 1h 40m active per 1,000 changed source lines, over 300')
  assert.equal(lineOf(stdout, 'in total', 'speed: '), 'speed: 2h 0m active per 1,000 changed source lines, over 500, in 2 of 2 issues')
})

test('a small sign-off that grew gives its issue a speed, and a plan or an end of another branch is no part of it', () => {
  // Given a sign-off that grew, with another branch's end and small plan between its two plans
  const dir = gitProject({ 'README.md': 'cart\n' })
  issue(dir, { ...ONCE, events: [] })
  logged(dir, 12, [planned('10:00:30', { branch: '12-cart', size: 'small', lines: 80 }), ['10:01:00', 'sign-off-done', { branch: '12-other' }], planned('10:01:30', { branch: '12-other', size: 'small', lines: 20 }), planned('10:02:00', { branch: '12-cart', size: 'full', lines: 230, grown: true })])

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then it reads as grown, and its speed is over both branches
  assert.equal(lineOf(stdout, 'issue 12', 'size of'), 'size of sign-off 1: small, 80 changed source lines, grown to full, 230 changed source lines')
  assert.equal(lineOf(stdout, 'issue 12', 'speed: '), 'speed: 20m 0s active per 1,000 changed source lines, over 250')
})

test('lines that are no count read as unavailable, and a branch that is no name fails nothing', () => {
  // Given plans whose lines are text and null, and a log line whose branch is a number
  const dir = gitProject({ 'README.md': 'cart\n' })
  for (const [n, lines] of [['12', '250'], ['13', null]]) {
    issue(dir, { ...ONCE, issue: n, branch: `${n}-cart`, events: [] })
    logged(dir, n, [['09:00:00', 'check', { branch: 7 }], planned('10:00:30', { branch: `${n}-cart`, size: 'full', lines })])
  }

  // When the report runs
  const { status, stdout } = runScript(SCRIPT, dir)

  // Then neither has lines or a speed
  assert.equal(status, 0, stdout)
  for (const n of [12, 13]) {
    assert.equal(lineOf(stdout, `issue ${n}`, 'size of'), 'size of sign-off 1: full, changed source lines unavailable')
    assert.equal(lineOf(stdout, `issue ${n}`, 'speed: '), `speed: unavailable: no lines were logged for ${n}-cart`)
  }
})

test('decisions show for an issue with no sign-off, and a gate whose session lost one of its transcripts has no rate', () => {
  // Given an issue that holds only decisions and a brief, and one whose session's first transcript is gone
  const dir = gitProject({ 'README.md': 'cart\n' })
  logged(dir, 60, [['10:00:00', 'brief', { branch: '60-cart', agent: 'adversary', name: 'adversary' }]])
  decided(dir, 60, [{}])
  const agents = [{ id: 'r1', type: 'core:code-reviewer', entries: [['10:10:00', 'said', 'Judge it.'], ['10:40:00', 'wrote', 'Judged.']] }]
  issue(dir, signedOff({ entries: [], agents, events: [['12:10:00', 'findings', { rows: [row('CR-1', 'code-reviewer', 'logic', 'test', 'fixed')] }]] }))
  const ledger = join(dir, '.git/skrymer-ai/sessions/55.tsv')
  const [start] = readFileSync(ledger, 'utf8').split('\n')
  appendFileSync(ledger, `${[...start.split('\t').slice(0, -1), join(tempDir('rework-gone-'), 'gone.jsonl')].join('\t')}\n`)

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then the decision is counted, and the gate's rate is unavailable
  assert.equal(lineOf(stdout, 'issue 60', 'decisions: '), 'decisions: 1 logged, 0 answered, 0 overturned')
  assert.match(gates(stdout, '55.1')[0], /\| 1 \| 1 \| 1 \| unavailable \|$/)
})

test('a decision of the second issue’s own branch is no decision of the first', () => {
  // Given a branch of issues 328 and 329, and a decision logged on a branch of 329 alone
  const dir = gitProject({ 'README.md': 'cart\n' })
  for (const n of [328, 329]) logged(dir, n, [planned('10:00:00', { branch: '328-329-cart', size: 'full', lines: 200 })])
  decided(dir, 329, [{}])

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then only 329 shows it
  assert.equal(lineOf(stdout, 'issue 328', 'decisions: '), 'decisions: none logged')
  assert.equal(lineOf(stdout, 'issue 329', 'decisions: '), 'decisions: 1 logged, 0 answered, 0 overturned')
})

test('the total speed counts a shared sign-off once though the issue signed off a branch of its own first', () => {
  // Given issue 30, signed off for ten minutes on its own branch and then half an hour on one it shares with issue 31
  const dir = gitProject({ 'README.md': 'cart\n' })
  const run = (from, to, id) => [[from, 'said', SIGN_OFF], [to, 'done', id], [to, 'returned', id]]
  const second = run('10:00:00', '10:30:00', 'd2')
  issue(dir, { ...ONCE, issue: '30', branch: '30-31-x', entries: [...run('08:00:00', '08:10:00', 'd1'), ...second], events: [] })
  issue(dir, { ...ONCE, issue: '31', branch: '30-31-x', entries: second, events: [] })
  const shared = planned('10:00:30', { branch: '30-31-x', size: 'full', lines: 300 })
  logged(dir, 30, [planned('08:00:30', { branch: '30-y', size: 'full', lines: 200 }), shared])
  logged(dir, 31, [shared])

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then the total is issue 30's forty minutes, which hold issue 31's
  assert.equal(lineOf(stdout, 'issue 30', 'speed: '), 'speed: 1h 20m active per 1,000 changed source lines, over 500')
  assert.equal(lineOf(stdout, 'issue 31', 'speed: '), 'speed: 1h 40m active per 1,000 changed source lines, over 300')
  assert.equal(lineOf(stdout, 'in total', 'speed: '), 'speed: 1h 20m active per 1,000 changed source lines, over 500, in 2 of 2 issues')
})

test('an older release’s plan runs to the next one on its own branch', () => {
  // Given plans with no recorded end on two branches of one issue, and no transcript that shows a start
  const dir = gitProject({ 'README.md': 'cart\n' })
  issue(dir, { ...ONCE, entries: [['10:00:00', 'said', 'Carry on.'], ['11:00:00', 'wrote', 'Reviewed.']], events: [] })
  const old = (time, branch) => [time, 'sign-off-plan', { branch, gates: ['code-review'] }]
  logged(dir, 12, [old('10:00:00', '12-b'), old('10:10:00', '12-c'), old('10:40:00', '12-b')])

  // When the report runs
  const { stdout } = runScript(SCRIPT, dir)

  // Then the first runs past the other branch's plan
  assert.match(stdout, /^sign-off 1: 40m 0s from its plan to its next plan;/m)
  assert.match(stdout, /^sign-off 2: 50m 0s from its plan to its last line, with no end recorded;/m)
})
