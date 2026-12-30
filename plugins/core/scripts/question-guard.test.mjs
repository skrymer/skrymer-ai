import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { eventsFile, readEvents } from './events.mjs'
import { git, gitProject } from './git-fixture.mjs'
import { saveRound } from './sign-off-state.mjs'
import { tempDir } from './temp-dir.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const HOOK = join(HERE, 'question-guard.mjs')
const REFERENCES = join(HERE, '..', 'skills', 'feature-sign-off', 'references')
const DECISIONS = join(REFERENCES, 'decisions.md')
const NO_ISSUE = join(REFERENCES, 'no-issue.md')

const typed = (text) => ({ type: 'user', message: { role: 'user', content: text } })
const slash = (skill) => typed(`<command-name>/${skill}</command-name>`)
const skill = (name) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: name, name: 'Skill', input: { skill: name } }] } })

const SIGNING = [slash('core:feature-sign-off'), skill('core:sign-off-judging')]
const PLAIN = 'Should a cart hold more than 999 of one product?'

/** What the hook answers a call that asks [questions] after [entries], on issue 12's branch: its refusal's reason, or null, and the project; [extra] is added to the payload, and [prepare] sets the project up. */
function ask(entries, questions, extra = {}, prepare = () => {}) {
  const dir = gitProject({ 'a.txt': 'a\n' })
  git(dir, 'switch', '-qc', '12-cart')
  prepare(dir)
  const transcript = join(tempDir('question-guard-session-'), 'session.jsonl')
  writeFileSync(transcript, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(''))
  const { status, stdout } = spawnSync('node', [HOOK], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', session_id: 's1', tool_input: { questions: questions.map((question) => ({ question, header: 'Cart', options: [] })) }, cwd: dir, transcript_path: transcript, ...extra }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
    encoding: 'utf8',
  })
  assert.equal(status, 0)
  if (!stdout) return { dir, reason: null }
  const out = JSON.parse(stdout).hookSpecificOutput
  assert.equal(out.permissionDecision, 'deny')
  return { dir, reason: out.permissionDecisionReason }
}

/** The stop cases a refusal lists, in the words a question gives them. */
const casesIn = (reason) => [...reason.matchAll(/^- (Only you can answer this: .+)$/gm)].map((match) => match[1])

test('a question that names no stop case is refused while the sign-off runs, saying which there are and how to decide instead, and is logged', () => {
  // Given a running sign-off
  // When it asks a question it could decide
  const { dir, reason } = ask(SIGNING, [PLAIN])

  // Then it is refused with the question, the command that logs a decision and the cases, and the event log has it
  assert.match(reason, /^A sign-off is running, and "Should a cart hold more than 999 of one product\?" doesn't say why only the user can answer it\./)
  assert.match(reason, /node '?\S+decisions\.mjs'? write/)
  assert.equal(casesIn(reason).length, 6)
  const [{ type, session, questions }] = readEvents(eventsFile(join(dir, '.git'), '12'))
  assert.deepEqual([type, session, questions], ['question-refused', 's1', [PLAIN]])
})

test('a question is refused after a review of decisions typed during the sign-off, and after another skill once the next judge is briefed', () => {
  // Given a sign-off whose user typed /core:review-decisions, and one whose user typed another skill before the conductor briefed the adversary
  const briefed = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'node /p/scripts/brief.mjs adversary' } }] } }

  // When each asks a question it could decide
  const reasons = [[...SIGNING, slash('core:review-decisions')], [...SIGNING, slash('core:diagnose'), briefed]].map((entries) => ask(entries, [PLAIN]).reason)

  // Then both are refused
  for (const reason of reasons) assert.match(reason ?? '', /^A sign-off is running, /)
})

test('a question that names a stop case goes through, each of them, however it is set', () => {
  // Given the cases the refusal lists, and one in bold over two lines with other capitals
  const cases = casesIn(ask(SIGNING, [PLAIN]).reason)
  const set = '**Only you can answer this:** It weakens\nsecurity or privacy. Allow any origin?'

  // When each is in the question asked
  // Then none is refused
  for (const each of [...cases.map((words) => `${PLAIN} ${words}.`), set]) assert.equal(ask(SIGNING, [each]).reason, null, each)
})

test('one question of several without a stop case refuses the call, naming that one', () => {
  // Given a call with a question that names a case and one that names none
  // When they are asked together
  const { reason } = ask(SIGNING, ['Drop the old table? Only you can answer this: it acts outside the repo or destroys data.', PLAIN])

  // Then the call is refused for the second
  assert.match(reason, /^A sign-off is running, and "Should a cart/)
  assert.doesNotMatch(reason, /Drop the old table/)
})

test('a question goes through outside a sign-off, once its close is loaded, from a subagent, and when the call can’t be read', () => {
  // Given no sign-off, one whose close is loaded, a subagent's call, a transcript that isn't there and a question that is no text
  const calls = [
    [[typed('fix the cart')], [PLAIN]],
    [[...SIGNING, skill('core:sign-off-close')], [PLAIN]],
    [SIGNING, [PLAIN], { agent_id: 'a1' }],
    [SIGNING, [PLAIN], { transcript_path: '/nowhere/session.jsonl' }],
    [SIGNING, [PLAIN], { tool_input: { questions: [{ question: 7 }] } }],
  ]

  // When each asks
  // Then none is refused
  assert.deepEqual(calls.map((args) => ask(...args).reason), calls.map(() => null))
})

test('the decisions reference gives the cases in the words the hook takes', () => {
  // Given the cases a refusal lists
  const cases = casesIn(ask(SIGNING, [PLAIN]).reason).map((words) => words.replace('Only you can answer this: ', ''))

  // When the reference an agent reads is searched for them
  const text = readFileSync(DECISIONS, 'utf8')

  // Then it holds each one, and the words they follow
  for (const each of ['Only you can answer this:', ...cases]) assert.ok(text.includes(each), each)
})

test('the hook runs before every question tool call', () => {
  // Given core's hooks
  const { hooks } = JSON.parse(readFileSync(join(HERE, '..', 'hooks', 'hooks.json'), 'utf8'))

  // When those of a question are looked up
  const own = hooks.PreToolUse.filter(({ matcher }) => new RegExp(matcher).test('AskUserQuestion'))

  // Then this one is there, alone
  assert.deepEqual(own.flatMap((each) => each.hooks.map(({ command }) => command)), ['node "${CLAUDE_PLUGIN_ROOT}/scripts/question-guard.mjs"'])
})

test('the offer to file an issue goes through before any gate runs, and is refused after', () => {
  // Given the offer in the words the plan prints, and the reference that says how to make it
  const offer = 'Should I file an issue for this change first? It would read: "Show the total with tax."'
  const started = [slash('core:feature-sign-off')]

  // When it is asked as the sign-off begins, beside another question, once simplify or the judging is loaded, and once a judge was briefed
  const atTheStart = ask(started, [offer]).reason
  const beside = ask(started, [offer, PLAIN]).reason
  const later = [[...started, skill('simplify')], SIGNING].map((entries) => ask(entries, [offer]).reason)
  const briefed = ask(started, [offer], {}, (dir) => saveRound(dir, 'code-reviewer', 'code-reviewer', git(dir, 'rev-parse', 'HEAD'))).reason

  // Then only the first goes through, and the reference asks in those words
  assert.equal(atTheStart, null)
  assert.match(beside, /Should a cart hold/)
  assert.doesNotMatch(beside, /file an issue/)
  for (const reason of [...later, briefed]) assert.match(reason, /Should I file an issue for this change first\?/)
  assert.match(readFileSync(NO_ISSUE, 'utf8'), /Should I file an issue for this change first\?/)
})
