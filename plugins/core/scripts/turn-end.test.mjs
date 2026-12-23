import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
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

test('only the end of this session’s own retro miner ends its sign-off', () => {
  // Given a miner that has only started, another session's that returned, and an agent named like it
  for (const event of [['agent-start', { agent: 'core:retro-miner' }], ['agent-end', { agent: 'core:retro-miner' }, 'sess-0'], ['agent-end', { agent: 'core:retro-miner-helper' }]]) {
    // When the turn ends
    // Then it is refused
    assert.ok(endTurn(signingOff([PLAN, event])), JSON.stringify(event))
  }
  // And one launched without the plugin's prefix ends it
  assert.equal(endTurn(signingOff([PLAN, ['agent-end', { agent: 'retro-miner' }]])), null)
})

test('every step that holds a turn is named in words', () => {
  // Given each event a gate logs, after the plan
  const steps = { 'the plan': PLAN, 'the brief of adversary-2': ['brief', { agent: 'adversary', name: 'adversary-2' }], 'the test weakening check': 'test-weakening', 'the pack lint': ['findings', { rows: [] }], "verify's verify-stack up": ['verify', { command: 'verify-stack up' }] }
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
  for (const event of ['check', 'brief', 'test-weakening', 'findings', 'gate', 'verify', 'agent-start', 'agent-end']) {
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
  // Given one whose retro miner returned, one planned before its end was recorded, and one on another branch of the issue
  const finished = signingOff([PLAN, ['agent-end', { agent: 'core:retro-miner' }]])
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
  const [soon, late] = [7, 7 + 1 / 60].map((hours) => hold(events, 's', 'b', Date.parse(at(hours))).reason)

  // Then only the first is refused
  assert.ok(soon)
  assert.equal(late, null)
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
