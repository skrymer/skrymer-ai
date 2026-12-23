import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { eventsFile, logEvent, readEvents } from './events.mjs'
import { GIT_ENV, git, gitProject, runScript, writeFiles } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'
import { hold } from './turn-end.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const HOOK = join(HERE, 'turn-end.mjs')
const SIGN_OFF = join(HERE, 'sign-off.mjs')

/** A project on a branch of issue 42, whose session sess-1 logged [events] there, each `type` or `[type, fields, session]`. */
function signingOff(events = [], branch = '42-cart-total') {
  const dir = gitProject({ 'README.md': 'acme\n' })
  git(dir, 'switch', '-qc', branch)
  log(dir, ...events)
  return dir
}

const log = (dir, ...events) => {
  for (const event of events) {
    const [type, fields = {}, session = 'sess-1'] = [event].flat()
    logEvent(type, fields, { by: 'test', cwd: dir, session })
  }
}

const PLAN = ['sign-off-plan', { gates: ['mutation', 'code-review'], ends: true }]

/** What the hook answers when sess-1's turn ends in [dir], its input with [extra]: the reason it refuses with, or null. */
function endTurn(dir, extra = {}) {
  const input = { hook_event_name: 'Stop', session_id: 'sess-1', cwd: dir, stop_hook_active: false, background_tasks: [], session_crons: [], ...extra }
  const { status, stdout, stderr } = spawnSync('node', [HOOK], { input: JSON.stringify(input), cwd: tempDir('turn-end-'), encoding: 'utf8', env: { ...process.env, ...GIT_ENV } })
  assert.deepEqual([status, stderr], [0, ''])
  if (!stdout) return null
  const { decision, reason } = JSON.parse(stdout)
  assert.equal(decision, 'block')
  return reason
}

test('a turn that ends between two gates with nothing running is refused, naming the last step, the gates and the two ways out', () => {
  // Given a sign-off whose last step was the backend's check
  const dir = signingOff([PLAN, ['check', { stack: 'kotlin-spring (api)' }]])

  // When its turn ends
  const reason = endTurn(dir)

  // Then it is told why, to go on, and how to pause or finish, by commands it can run
  assert.match(reason, /would end with nothing running, so it would sit idle until the user noticed/)
  assert.match(reason, /last step it logged is the check of kotlin-spring \(api\); its gates, in order, are mutation, code-review\. Go on with the next step now\./)
  assert.match(reason, /If the user said to pause or stop, or a question only they can answer blocks every step left, run `node '?\/\S+sign-off\.mjs'? pause "<why>"`, tell them the sign-off is paused, on what, and which step is next/)
  assert.match(reason, /If the sign-off is over, run `node '?\/\S+sign-off\.mjs'? done`/)
})

test('the plan the script itself logs holds the turn', () => {
  // Given a project whose sign-off was planned by the script, as the conductor runs it
  const dir = signingOff()
  writeFiles(dir, { '.claude/skrymer-ai.config.mjs': 'export default { stacks: {} }\n' })
  const planned = runScript(SIGN_OFF, dir, [], { CLAUDE_CODE_SESSION_ID: 'sess-1' })
  assert.equal(planned.status, 0, planned.out)

  // When its turn ends
  // Then it is refused
  assert.match(endTurn(dir) ?? '', /The last step it logged is the plan/)
})

test('a session whose own sign-off is over is held in the next one it takes over', () => {
  // Given a session that finished its own sign-off, and another session's plan after it
  const dir = signingOff([PLAN, 'sign-off-done', ['sign-off-plan', { gates: [], ends: true }, 'sess-0']])

  // When its turn ends before and after it runs a gate of the new one
  // Then only the second is refused
  assert.equal(endTurn(dir), null)
  log(dir, ['brief', { name: 'adversary' }])
  assert.ok(endTurn(dir))
})

test('a sign-off whose retro miner returned is held until it is recorded as over', () => {
  // Given a miner that returned, with its lessons and the report still to come
  const dir = signingOff([PLAN, ['agent-end', { agent: 'core:retro-miner' }]])

  // When the turn ends before and after the sign-off is done
  // Then only the first is refused
  assert.ok(endTurn(dir))
  log(dir, 'sign-off-done')
  assert.equal(endTurn(dir), null)
})

test('every step that holds a turn is named in words', () => {
  // Given each event a gate logs, after the plan
  const steps = { 'the plan': PLAN, 'the brief of adversary-2': ['brief', { agent: 'adversary', name: 'adversary-2' }], 'the test weakening check': 'test-weakening', 'the pack lint': ['findings', { rows: [] }], 'the mutation sweep of react (web)': ['mutation', { stack: 'react (web)' }], "verify's verify-stack up": ['verify', { command: 'verify-stack up' }] }
  for (const [words, event] of Object.entries(steps)) {
    // When the turn ends after it
    const reason = endTurn(signingOff([PLAN, event]))

    // Then the reason names it
    assert.ok(reason?.includes(`last step it logged is ${words};`), `${words}: ${reason}`)
  }
})

test('a turn that something will wake may end', () => {
  // Given a running sign-off
  const dir = signingOff([PLAN])

  // When its turn ends with a background task, or a scheduled wakeup, or lists Claude Code couldn't give
  const waits = [{ background_tasks: [{ id: 'a1', type: 'subagent' }] }, { session_crons: [{ id: 'c1' }] }, { background_tasks: undefined }, { session_crons: undefined }]

  // Then each may end
  for (const wait of waits) assert.equal(endTurn(dir, wait), null, JSON.stringify(wait))
})

test('a turn is refused again after work went on, and not when nothing did, whatever stop_hook_active says', () => {
  // Given a sign-off whose turn was refused once
  const dir = signingOff([PLAN])
  assert.ok(endTurn(dir))

  // When it ends again at once, then after each kind of work
  // Then only the turn after work is refused
  assert.equal(endTurn(dir), null)
  for (const event of ['check', 'mutation', 'brief', 'test-weakening', 'findings', 'gate', 'verify', 'agent-start', 'agent-end']) {
    log(dir, [event, { stack: 'x', name: 'x', agent: 'core:adversary' }])
    assert.ok(endTurn(dir, { stop_hook_active: true }), event)
    assert.equal(endTurn(dir, { stop_hook_active: true }), null, event)
  }
})

test('a pause lets one turn end, and the sign-off is held again after it', () => {
  // Given a sign-off paused for a question
  const dir = signingOff([PLAN])
  const paused = runScript(SIGN_OFF, dir, ['pause', 'which currency?'], { CLAUDE_CODE_SESSION_ID: 'sess-1' })
  assert.equal(paused.status, 0, paused.out)

  // When its turn ends, the user answers, and the next turn ends without a pause
  const [first, second] = [endTurn(dir), endTurn(dir)]

  // Then the first may end and the second is refused
  assert.equal(first, null)
  assert.ok(second)
  assert.equal(readEvents(eventsFile(join(dir, '.git'), '42')).find(({ type }) => type === 'sign-off-pause').why, 'which currency?')
})

test('a pause taken on a refusal lets that turn end, and the next is held', () => {
  // Given a refused turn that the conductor then pauses, as the refusal says to
  const dir = signingOff([PLAN])
  assert.ok(endTurn(dir))
  log(dir, ['sign-off-pause', { why: 'which currency?' }])

  // When it ends, and the turn after the user's answer ends without going on
  // Then only the second is refused
  assert.equal(endTurn(dir), null)
  assert.ok(endTurn(dir))
})

test('a judge that returns doesn’t void a pause, and work the conductor does after it does', () => {
  // Given a pause taken while an agent ran, which then wrote a file and returned
  const dir = signingOff([PLAN, ['agent-start', { agent: 'core:adversary' }], ['sign-off-pause', { why: 'the user said so' }], ['gate', { gate: 'tdd-gate', agentId: 'a1' }], ['agent-end', { agent: 'core:adversary' }]])

  // When the turn it woke ends
  // Then it may, and not once the conductor itself wrote after a pause
  assert.equal(endTurn(dir), null)
  log(dir, ['sign-off-pause', { why: 'again' }], ['gate', { gate: 'tdd-gate' }])
  assert.ok(endTurn(dir))
})

test('a commit is work: a turn refused before it is held again', () => {
  // Given a refused turn, and an edit no gate judges committed after it
  const dir = signingOff([PLAN])
  assert.ok(endTurn(dir))
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'Simplify')

  // When the turn ends twice with nothing after the commit
  // Then the first is refused
  assert.ok(endTurn(dir))
  assert.equal(endTurn(dir), null)
})

test('a sign-off left for rework holds no turn until its next gate', () => {
  // Given a sign-off the user left for a rework skill after its last gate
  const dir = signingOff([PLAN])
  const entry = (type, content, seconds) => ({ type, timestamp: new Date(Date.now() + seconds * 1000).toISOString(), message: { role: type, content } })
  const command = (name) => `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>`
  const path = join(tempDir('transcript-'), 't.jsonl')
  const transcript = (...entries) => writeFileSync(path, entries.map((each) => JSON.stringify(each)).join('\n'))
  const started = entry('user', command('core:feature-sign-off'), -20)

  // When a turn ends in the sign-off, in the rework, and after a gate that follows it
  // Then only the rework's may end
  transcript(started, entry('user', command('core:tdd'), 5))
  assert.equal(endTurn(dir, { transcript_path: path }), null)
  transcript(started, entry('user', command('core:tdd'), -10))
  log(dir, ['check', { stack: 'x' }])
  assert.ok(endTurn(dir, { transcript_path: path }))
  log(dir, ['check', { stack: 'x' }])
  transcript(started)
  assert.ok(endTurn(dir, { transcript_path: path }))
})

test('a sign-off paused overnight is held again in the morning', () => {
  // Given a gate in the evening, a pause used after it, and a judged write ten hours later
  const at = (hours) => new Date(Date.UTC(2026, 0, 1) + hours * 3_600_000).toISOString()
  const events = [{ type: 'sign-off-plan', ends: true, at: at(0) }, { type: 'sign-off-pause', at: at(1) }, { type: 'sign-off-paused', at: at(1) }, { type: 'gate', at: at(11) }].map((event) => ({ ...event, session: 's', branch: 'b' }))

  // When the turn after the write ends
  // Then it is refused
  assert.ok(hold(events, 's', 'b', { now: Date.parse(at(11)) }).reason)
})

test('a refusal that can’t be recorded isn’t given', { skip: process.getuid?.() === 0 && 'root writes a read-only file' }, () => {
  // Given a running sign-off whose log can be read and not written
  const dir = signingOff([PLAN])
  const file = eventsFile(join(dir, '.git'), '42')
  chmodSync(file, 0o444)

  // When its turn ends
  // Then it may, since the refusal would come again at every end
  assert.equal(endTurn(dir), null)
  chmodSync(file, 0o644)
  assert.ok(endTurn(dir))
})

test('a sign-off that is done holds no turn, until another starts', () => {
  // Given a sign-off recorded as over
  const dir = signingOff([PLAN])
  assert.equal(runScript(SIGN_OFF, dir, ['done'], { CLAUDE_CODE_SESSION_ID: 'sess-1' }).status, 0)

  // When a turn ends after it, and after a new plan
  // Then only the new sign-off's is refused
  assert.equal(endTurn(dir), null)
  log(dir, PLAN)
  assert.ok(endTurn(dir))
})

test('a pause with no reason is refused', () => {
  // Given a running sign-off
  const dir = signingOff([PLAN])

  // When it is paused without saying why
  const { status, stdout } = runScript(SIGN_OFF, dir, ['pause', ' '])

  // Then it stops, saying what is missing
  assert.equal(status, 1)
  assert.match(stdout, /^STOP: pause needs what the sign-off waits for/)
})

test('only the session running the sign-off is held: one that took it over is, one beside it is not', () => {
  // Given a sign-off another session planned
  const dir = signingOff([['sign-off-plan', { gates: [], ends: true }, 'sess-0'], ['gate', { gate: 'tdd-gate' }]])

  // When this session's turn ends before and after it runs a gate of it
  // Then only the second is refused
  assert.equal(endTurn(dir), null)
  log(dir, ['brief', { name: 'adversary' }])
  assert.match(endTurn(dir), /the brief of adversary\. Go on/)
})

test('a turn outside a sign-off, on a branch with no issue, or whose log can’t be read, may end', () => {
  // Given a branch with work and no sign-off, one that names no issue, and a folder that is no repo
  const working = signingOff([['gate', { gate: 'tdd-gate' }], ['check', { stack: 'x' }]])

  // When a turn ends in each
  // Then each may
  assert.equal(endTurn(working), null)
  assert.equal(endTurn(signingOff([PLAN], 'cart-total')), null)
  assert.equal(endTurn(tempDir('no-repo-')), null)
  assert.equal(spawnSync('node', [HOOK], { input: 'not json', encoding: 'utf8' }).status, 0)
})

test('a sign-off that ended, or was left, holds no turn', () => {
  // Given one that is done, one planned before its end was recorded, and one on another branch of the issue
  const finished = signingOff([PLAN, 'sign-off-done'])
  const older = signingOff([['sign-off-plan', { gates: ['mutation'] }], ['brief', { name: 'adversary' }]])
  const next = signingOff([PLAN])
  git(next, 'switch', '-qc', '42-part-two')
  log(next, ['gate', { gate: 'tdd-gate' }])

  // When a turn ends in each
  // Then each may
  for (const dir of [finished, older, next]) assert.equal(endTurn(dir), null)
})

test('a sign-off whose last gate is hours old was left, and holds no turn', () => {
  // Given a plan, a gate an hour after it, and a judged write long after both
  const at = (hours) => new Date(Date.UTC(2026, 0, 1) + hours * 3_600_000).toISOString()
  const events = [{ type: 'sign-off-plan', ends: true, at: at(0) }, { type: 'check', stack: 'x', at: at(1) }, { type: 'gate', at: at(6) }].map((event) => ({ ...event, session: 's', branch: 'b' }))

  // When a turn ends six hours after the last gate, and a minute later
  const [soon, late] = [7, 7 + 1 / 60].map((hours) => hold(events, 's', 'b', { now: Date.parse(at(hours)) }).reason)

  // Then only the first is refused
  assert.ok(soon)
  assert.equal(late, null)
})

test('a mutation sweep neither starts nor revives a sign-off, since it also runs on its own', () => {
  // Given a sweep a month after a plan, by its session and by another, one after a rework began, and one of ten hours begun right after the plan
  const at = (hours) => new Date(Date.UTC(2026, 0, 1) + hours * 3_600_000).toISOString()
  const log = (...events) => events.map((event) => ({ session: 's', branch: 'b', ...event }))
  const plan = { type: 'sign-off-plan', ends: true, at: at(0) }
  const sweep = (hours, fields) => ({ type: 'mutation', stack: 'api', ms: 60_000, at: at(hours), ...fields })
  const reason = (events, hours, options) => hold(events, 's', 'b', { now: Date.parse(at(hours)), ...options }).reason

  // When the turn after each ends
  // Then only the sweep the sign-off was waiting on holds it
  assert.equal(reason(log(plan, sweep(720)), 720), null)
  assert.equal(reason(log({ ...plan, session: 'other' }, sweep(1)), 1), null)
  assert.equal(reason(log(plan, sweep(2)), 2, { leftAt: () => Date.parse(at(1)) }), null)
  assert.match(reason(log(plan, sweep(10, { ms: 9.9 * 3_600_000 })), 10) ?? '', /mutation sweep of api/)
})

test('plain talk is no work: an unnamed agent’s end, an injected skill or a session start doesn’t hold a refused turn again', () => {
  // Given a sign-off whose turn was refused once
  const dir = signingOff([PLAN])
  assert.ok(endTurn(dir))

  // When only those are logged, and by another session a gate
  log(dir, ['agent-end', { agent: '' }], 'skills-injected', 'session-start', 'preflight', ['check', { stack: 'x' }, 'sess-0'])

  // Then the turn may end
  assert.equal(endTurn(dir), null)
})

test('a pause is void once work goes on, and one session’s is not another’s', () => {
  // Given a pause during a background task, with a gate run after it, and a pause by another session
  const worked = signingOff([PLAN, ['sign-off-pause', { why: 'x' }]])
  assert.equal(endTurn(worked, { background_tasks: [{ id: 'a1', type: 'shell' }] }), null)
  log(worked, ['brief', { name: 'adversary' }])
  const others = signingOff([PLAN, ['sign-off-pause', { why: 'x' }, 'sess-0']])

  // When a turn ends in each with nothing running
  // Then each is refused
  assert.ok(endTurn(worked))
  assert.ok(endTurn(others))
})

test('another session’s plan doesn’t release the one running', () => {
  // Given two sessions that each planned a sign-off of the issue
  const dir = signingOff([PLAN, ['sign-off-plan', { gates: [], ends: true }, 'sess-0']])

  // When the first one's turn ends
  // Then it is refused
  assert.ok(endTurn(dir))
})

test('a turn that ends is logged only when it was refused or used a pause, by this hook', () => {
  // Given a sign-off that is refused once, and then left alone
  const dir = signingOff([PLAN])
  for (let i = 0; i < 3; i++) endTurn(dir)

  // When its log is read
  const mine = readEvents(eventsFile(join(dir, '.git'), '42')).filter(({ by }) => by === 'turn-end')

  // Then one refusal is there
  assert.deepEqual(mine.map(({ type }) => type), ['turn-refused'])
})

test('pause and done say when nothing was recorded, and pause takes its reason as given, cut to 300 characters', () => {
  // Given a branch with no issue, and a sign-off
  const nowhere = signingOff([], 'cart-total')
  const dir = signingOff([PLAN])

  // When each command runs, on the sign-off with a reason that starts with a dash, unquoted ones and a long one
  const lost = [['pause', 'x'], ['done']].map((args) => runScript(SIGN_OFF, nowhere, args))
  const paused = [['pause', '--base or main?'], ['pause', 'which', 'currency'], ['pause', 'y'.repeat(400)]].map((args) => runScript(SIGN_OFF, dir, args))

  // Then the first two say so, and the reasons are kept
  for (const { status, stdout } of lost) assert.deepEqual([status, stdout.startsWith('nothing was recorded: this checkout is on no branch that names an issue.')], [0, true], stdout)
  for (const { status, stdout } of paused) assert.deepEqual([status, stdout.startsWith('the sign-off is paused: this turn may end.')], [0, true], stdout)
  const pauses = readEvents(eventsFile(join(dir, '.git'), '42')).filter(({ type }) => type === 'sign-off-pause')
  assert.deepEqual(pauses.map(({ why, by }) => [why, by]), [['--base or main?', 'sign-off'], ['which currency', 'sign-off'], ['y'.repeat(300), 'sign-off']])
})

test('a line of the log that holds no event doesn’t turn the hook off', () => {
  // Given a log with a null, a number and a broken line in it
  const dir = signingOff([PLAN])
  appendFileSync(eventsFile(join(dir, '.git'), '42'), 'null\n3\n{"type":\n')

  // When a turn ends
  // Then it is still refused
  assert.ok(endTurn(dir))
})

test('core runs the hook at the end of every turn, beside the session ledger', () => {
  // Given core's hooks.json
  const { hooks } = JSON.parse(readFileSync(join(HERE, '..', 'hooks', 'hooks.json'), 'utf8'))

  // When its Stop hooks are read
  const commands = hooks.Stop.flatMap(({ hooks: each }) => each.map(({ command }) => command))

  // Then the ledger's and this one are there
  assert.deepEqual(commands.map((command) => /(\w[\w-]*)\.mjs/.exec(command)[1]), ['session-ledger', 'turn-end'])
})
