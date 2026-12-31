import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { logEvent } from './events.mjs'
import { git, gitProject, runScript } from './git-fixture.mjs'
import { codeNow, saveCheck } from './sign-off-state.mjs'
import { fakeJournal } from './journal-fixture.mjs'
import { tempDir } from './temp-dir.mjs'
import { BRANCH_RULE } from './session-ledger.mjs'
import { firstTime, iso } from './transcript.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'transcript.mjs')
// No summary here reads this computer's journal for its sleeps.
process.env.SKRYMER_AI_JOURNAL = fakeJournal()

const BRIEF = 'Repo: /work/acme (the main checkout; stay in it).\nWhat it does: The cart total starts at 1.\n'
const REPORT = '1. Strongest argument: none holds.\n3. Verdict: SHOULD MERGE'

/** A line of a session JSONL. */
const line = (entry) => `${JSON.stringify({ isSidechain: true, agentId: 'a1b2', ...entry })}\n`

/**
 * A subagent transcript as Claude Code writes it, with its meta file beside it: [brief] as the
 * first user message, a tool call, the hand-back through the SubagentHandback tool carrying
 * [report], and a closing text line. [agentType] goes in the meta, unless it is null.
 */
function transcript({ brief = BRIEF, report = REPORT, agentType = 'core:adversary', handback = true } = {}) {
  const dir = join(tempDir('transcript-session-'), 'subagents')
  mkdirSync(dir)
  const path = join(dir, 'agent-a1b2.jsonl')
  const assistant = (content) => line({ type: 'assistant', message: { role: 'assistant', content } })
  writeFileSync(
    path,
    line({ type: 'user', message: { role: 'user', content: brief } }) +
      assistant([{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'git diff' } }]) +
      line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'diff' }] } }) +
      (handback ? assistant([{ type: 'tool_use', id: 't2', name: 'SubagentHandback', input: { message: report } }]) : '') +
      assistant([{ type: 'text', text: 'Report delivered.' }])
  )
  if (agentType !== null) writeFileSync(join(dir, 'agent-a1b2.meta.json'), JSON.stringify({ agentType, description: 'Attack the change' }))
  return path
}

/** A git project holding the adversary brief the renderer saved. */
function project(saved = BRIEF) {
  const dir = tempDir('transcript-project-')
  git(dir, 'init', '-q', '-b', 'main')
  mkdirSync(join(dir, '.git', 'skrymer-ai', 'sign-off', 'briefs'), { recursive: true })
  writeFileSync(join(dir, '.git', 'skrymer-ai', 'sign-off', 'briefs', 'adversary.txt'), saved)
  return dir
}

test('the report prints the agent type, the brief it was sent and its hand-back, not its closing text', () => {
  // Given an adversary's transcript
  const path = transcript()

  // When it is reported
  const { status, stdout } = runScript(SCRIPT, project(), [path])

  // Then the type, the brief and the hand-back are printed, and the closing text line is not
  assert.equal(status, 0)
  assert.equal(stdout, `agent: core:adversary\ntranscript: ${path}\n--- brief\n${BRIEF}--- hand-back\n${REPORT}\n--- tool calls\nBash: git diff\nSubagentHandback\n`)
})

test('check passes an agent launched as its definition with the brief rendered for it', () => {
  // Given a transcript whose brief is the one the renderer saved
  const path = transcript()

  // When it is checked as the adversary
  const result = runScript(SCRIPT, project(), ['check', path, 'adversary'])

  // Then it passes
  assert.deepEqual([result.status, result.stdout], [0, `ok: ${path} ran as core:adversary with its rendered brief.\n`])
})

test('check takes a core agent with or without its prefix, and refuses another plugin’s', () => {
  // Given a transcript of the adversary, and one of a mutant triager
  const path = transcript()
  const triaged = transcript({ agentType: 'core:mutant-triager' })

  // When the adversary is checked by its prefixed name, the triager without its label, and the adversary as another plugin's
  const [prefixed, unlabelled, other] = [[path, 'core:adversary'], [triaged, 'core:mutant-triager'], [path, 'web-e2e:adversary']].map((args) => runScript(SCRIPT, project(), ['check', ...args]))

  // Then the first passes as the bare name does, the second is asked for its label, and the third is told the names it can be
  assert.deepEqual([prefixed.status, prefixed.stdout], [0, `ok: ${path} ran as core:adversary with its rendered brief.\n`])
  assert.match(unlabelled.stdout, /^STOP: each mutant triager settles one survivors file/)
  assert.deepEqual([other.status, other.stdout], [1, 'STOP: "web-e2e:adversary" isn\'t one of core\'s agents, and only those have a brief template. Name one as core:<agent> or <agent>, such as core:adversary.\n'])
})

test('check rejects a brief that differs from its template, showing the diff', () => {
  // Given a transcript whose brief gained a line of the author's defence
  const path = transcript({ brief: `${BRIEF}This is the correct fix for the rounding bug.\n` })

  // When it is checked
  const { status, stdout } = runScript(SCRIPT, project(), ['check', path, 'adversary'])

  // Then it is rejected with the line that differs
  assert.equal(status, 1)
  assert.match(stdout, /^REJECTED: .*agent-a1b2\.jsonl: the brief it was sent differs from the one rendered for adversary\.\n/)
  assert.match(stdout, /\n\+This is the correct fix for the rounding bug\.\n/)
})

test('check rejects a missing transcript, a fork, a general-purpose agent, and one with no hand-back', () => {
  // Given a transcript path that doesn't exist, a fork's, a general-purpose agent's, and one that never handed back
  const dir = project()
  const fork = transcript({ agentType: 'fork' })
  const general = transcript({ agentType: 'general-purpose' })
  const silent = transcript({ handback: false })

  // When each is checked as the adversary
  const results = [join(dir, 'gone.jsonl'), fork, general, silent].map((path) => runScript(SCRIPT, dir, ['check', path, 'adversary']))

  // Then each is rejected with why
  assert.deepEqual(
    results.map(({ status, stdout }) => [status, stdout]),
    [
      [1, `REJECTED: no transcript at ${join(dir, 'gone.jsonl')}. Every judging agent leaves one; re-run it.\n`],
      [1, `REJECTED: ${fork}: launched as a fork, not as core:adversary. A fork carries the author's conversation; re-run it as core:adversary.\n`],
      [1, `REJECTED: ${general}: launched as general-purpose, not as core:adversary. If the sign-off launched it, re-run it as core:adversary. It may be an agent a judge spawned inside its own run, which is no source: drop its row, since its findings reach the pack only through that judge's hand-back.\n`],
      [1, `REJECTED: ${silent}: it never handed back through SubagentHandback, so there is no report to judge.\n`],
    ]
  )
})

test('check passes a brief sent without the rendered brief’s final newline, which the Bash tool strips', () => {
  // Given a transcript whose brief is the rendered one less its trailing newline, as the conductor saw it
  const path = transcript({ brief: BRIEF.replace(/\n$/, '') })

  // When it is checked as the adversary
  const result = runScript(SCRIPT, project(), ['check', path, 'adversary'])

  // Then it passes, since only the invisible final newline differs
  assert.deepEqual([result.status, result.stdout], [0, `ok: ${path} ran as core:adversary with its rendered brief.\n`])
})

test('check finds the rendered brief when the project sits below its repo’s top', () => {
  // Given a repo whose project lives in app/, the brief saved in the repo's git dir
  const repo = project()
  const app = join(repo, 'app')
  mkdirSync(app)
  const path = transcript()

  // When the check runs from the project
  const result = runScript(SCRIPT, app, ['check', path, 'adversary'])

  // Then it finds the brief the renderer saved at the repo top's git dir
  assert.deepEqual([result.status, result.stdout], [0, `ok: ${path} ran as core:adversary with its rendered brief.\n`])
})

test('the report keeps every hand-back of an agent continued with a follow-up', () => {
  // Given a transcript with a second hand-back after a follow-up message
  const path = transcript()
  writeFileSync(path, readFileSync(path, 'utf8') + line({ type: 'user', message: { role: 'user', content: 'Test the null id too.' } }) + line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't3', name: 'SubagentHandback', input: { message: '4. Null ids: refused.' } }] } }))

  // When it is reported
  const { status, stdout } = runScript(SCRIPT, project(), [path])

  // Then both hand-backs are printed, in order
  assert.equal(status, 0)
  assert.match(stdout, new RegExp(`\n--- hand-back\n${REPORT}\n--- hand-back\n4\\. Null ids: refused\.\n--- tool calls\n`))
})

test('the report names the raw transcript and lists every tool call, so a read-only breach shows', () => {
  // Given a transcript whose agent ran git diff and then edited a file
  const path = transcript()
  writeFileSync(path, readFileSync(path, 'utf8') + line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't4', name: 'Edit', input: { file_path: '/work/acme/web/app/cart.ts', old_string: '0', new_string: '1' } }] } }))

  // When it is reported
  const { status, stdout } = runScript(SCRIPT, project(), [path])

  // Then the raw transcript's path and each call, the edit among them, are printed
  assert.equal(status, 0)
  assert.match(stdout, new RegExp(`^agent: core:adversary\\ntranscript: ${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n`))
  assert.match(stdout, /\n--- tool calls\nBash: git diff\nSubagentHandback\nEdit: \/work\/acme\/web\/app\/cart\.ts\n/)
})

/** An assistant line of API message [id] at [time], with its [usage] and [content]. */
const turn = (id, time, usage, content) =>
  line({ type: 'assistant', timestamp: `2026-12-15T${time}.000Z`, requestId: `req_${id}`, message: { id, role: 'assistant', content, usage: { input_tokens: usage[0], output_tokens: usage[1], cache_read_input_tokens: usage[2], cache_creation_input_tokens: usage[3] } } })

/** A user line at [time] carrying the result of tool call [id], [content] as given. */
const result = (id, time, content) => line({ type: 'user', timestamp: `2026-12-15T${time}.000Z`, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } })

/**
 * A timed transcript as Claude Code writes it: the brief at 09:00, the ledger read twice, a test
 * run that returns at 09:02, an attachment line, and the hand-back turn, which starts at 12:13
 * and hands back at 12:14. A response is logged once per content block, as Claude Code logs it,
 * each line with that response's usage.
 */
function timedTranscript(dir = join(tempDir('transcript-session-'), 'subagents')) {
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'agent-c3d4.jsonl')
  const ledger = 'x'.repeat(48000)
  writeFileSync(
    path,
    line({ type: 'user', timestamp: '2026-12-15T09:00:00.000Z', message: { role: 'user', content: BRIEF } }) +
      turn('msg_1', '09:00:02', [3, 5, 0, 1000], [{ type: 'thinking', thinking: '' }]) +
      turn('msg_1', '09:00:03', [3, 40, 0, 1000], [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/work/src/ledger.ts' } }]) +
      result('t1', '09:00:04', ledger) +
      turn('msg_2', '09:00:10', [2, 30, 1000, 12000], [{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: '/work/src/ledger.ts' } }]) +
      result('t2', '09:00:11', ledger) +
      turn('msg_3', '09:00:20', [2, 20, 13000, 50], [{ type: 'tool_use', id: 't3', name: 'Bash', input: { command: 'npm test' } }]) +
      result('t3', '09:02:00', [{ type: 'text', text: 'pass\n'.repeat(100) }]) +
      line({ type: 'attachment', timestamp: '2026-12-15T09:02:30.000Z', attachment: { type: 'mcp_instructions_delta' } }) +
      turn('msg_4', '12:13:00', [1, 8, 13050, 400], [{ type: 'thinking', thinking: '' }]) +
      turn('msg_4', '12:14:00', [1, 300, 13050, 400], [{ type: 'tool_use', id: 't4', name: 'SubagentHandback', input: { message: REPORT } }])
  )
  writeFileSync(join(dir, 'agent-c3d4.meta.json'), JSON.stringify({ agentType: 'core:code-reviewer' }))
  return path
}

const TIMED_USAGE =
  'tokens: input 8, output 390, cache read 27,050, cache creation 13,450\n' +
  'turns: 4\n' +
  'largest tool results:\n  48,000 chars  Read: /work/src/ledger.ts\n  48,000 chars  Read: /work/src/ledger.ts\n  500 chars  Bash: npm test\n' +
  'span: 3h 14m, 2026-12-15T09:00:00Z to 2026-12-15T12:14:00Z\n' +
  'longest pause: 3h 11m, after Bash: npm test returned\n'

test('the run summary gives each agent’s usage and timing: tokens once per response, turns, largest results, span, pause and idle', () => {
  // Given a code reviewer's transcript whose responses are logged once per block, with an attachment line after its test run and a hand-back turn that began hours after its last tool call
  const path = timedTranscript()

  // When the run is summarised
  const { status, stdout } = runScript(SCRIPT, project(), ['run', path])

  // Then the usage counts each response once and ranks the tool results with their calls, and the idle time runs from the last tool result to the hand-back turn's start, skipping the attachment
  assert.equal(status, 0)
  assert.equal(stdout.slice(stdout.indexOf('--- agent usage'), stdout.indexOf('--- conductor')), `--- agent usage: code-reviewer, ${path}\n${TIMED_USAGE}idle before the hand-back turn: 3h 11m, after Bash: npm test returned\n`)
})

test('the report names an Agent call by the type it spawned and its description', () => {
  // Given a transcript whose agent spawned a subagent
  const path = transcript()
  writeFileSync(path, readFileSync(path, 'utf8') + line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't9', name: 'Agent', input: { subagent_type: 'Explore', description: 'Find the callers', prompt: 'Find every caller of total.' } }] } }))

  // When it is reported
  const { stdout } = runScript(SCRIPT, project(), [path])

  // Then the call names the subagent type and the description, not a bare Agent
  assert.match(stdout, /\nSubagentHandback\nAgent: Explore \(Find the callers\)\n$/)
})

/** A session dir holding the conductor's transcript [conductor], or none when null, and its subagents' transcripts, each [id, agentType, brief]. */
function session(agents, conductor = turn('msg_c', '08:30:00', [10, 200, 5000, 3000], [{ type: 'text', text: 'Signing off.' }])) {
  const root = tempDir('transcript-projects-')
  const id = 'c0ffee00-1111-2222-3333-444455556666'
  const dir = join(root, id, 'subagents')
  mkdirSync(dir, { recursive: true })
  if (conductor !== null) writeFileSync(join(root, `${id}.jsonl`), line({ type: 'user', timestamp: '2026-12-15T08:29:00.000Z', message: { role: 'user', content: 'sign off' } }) + conductor)
  const paths = agents.map(([agent, agentType, brief = BRIEF]) => {
    const path = join(dir, `agent-${agent}.jsonl`)
    writeFileSync(path, line({ type: 'user', message: { role: 'user', content: brief } }))
    writeFileSync(join(dir, `agent-${agent}.meta.json`), JSON.stringify({ agentType }))
    return path
  })
  return { conductor: join(root, `${id}.jsonl`), paths }
}

test('the run summary counts each gate’s rounds with the pack’s findings per round, and finds the conductor’s usage beside its subagents', () => {
  // Given a run that launched the code reviewer twice, the adversary once and two blind arbiters, and a pack naming the re-run with its label
  const { conductor, paths } = session([['a1', 'core:code-reviewer'], ['a2', 'core:adversary'], ['a3', 'core:code-reviewer'], ['a4', 'core:blind-arbiter'], ['a5', 'core:blind-arbiter']])
  const dir = project()
  writeFileSync(
    join(dir, 'pack.md'),
    '# Pack\n\n## Sources\n\n| agent | transcript | findings |\n| --- | --- | --- |\n| code-reviewer | a1.jsonl | 3 |\n| adversary | a2.jsonl | 0 |\n| code-reviewer-2 | a3.jsonl | 2 |\n\n## Resolutions\n\n| id | agent | finding | remedy | resolution | class | step |\n| --- | --- | --- | --- | --- | --- | --- |\n'
  )

  // When the run is summarised
  const { status, stdout } = runScript(SCRIPT, dir, ['run', '--pack', 'pack.md', ...paths])

  // Then each gate shows its rounds and findings per round, the arbiters their launches, and the conductor its session's usage
  assert.equal(status, 0)
  assert.equal(stdout.slice(0, stdout.indexOf('--- agent usage')), '--- rounds per gate\ncode-reviewer: 2 rounds (findings 3, 2)\nadversary: 1 round (findings 0)\nblind-arbiter: 2 launches, one per split\n')
  assert.equal((stdout.match(/^--- agent usage: /gm) ?? []).length, 5)
  assert.equal(
    stdout.slice(stdout.indexOf('--- conductor')),
    `--- conductor usage\nsession: ${conductor}\ntokens: input 10, output 200, cache read 5,000, cache creation 3,000\nturns: 1\nlargest tool results: none\nspan: 1m 0s, 2026-12-15T08:29:00Z to 2026-12-15T08:30:00Z\nlongest pause: 1m 0s, after a user message\n`
  )
})

test('the run summary of a pack counts no agent of an earlier sign-off in the same session, and none twice', () => {
  // Given a session whose first code reviewer ran for an earlier issue, before this one's sign-off was planned, and whose second ran after
  const { paths } = session([['a1', 'core:code-reviewer'], ['a2', 'core:code-reviewer']])
  const [old, own] = paths
  const planned = Date.now()
  for (const [path, at] of [[old, planned - 60_000], [own, planned + 60_000]]) writeFileSync(path, line({ type: 'user', timestamp: new Date(at).toISOString(), message: { role: 'user', content: BRIEF } }))
  const dir = project()
  git(dir, 'switch', '-qc', '12-cart-total')
  logEvent('sign-off-plan', { gates: ['code-review'], ends: true }, { by: 'sign-off', cwd: dir })
  writeFileSync(join(dir, 'pack.md'), '## Sources\n\n| agent | transcript | findings |\n| --- | --- | --- |\n| code-reviewer | a2.jsonl | 3 |\n')

  // When the run is summarised from both, this one's given twice, and from the earlier one alone
  const { status, stdout } = runScript(SCRIPT, dir, ['run', '--pack', 'pack.md', old, own, own])
  const none = runScript(SCRIPT, dir, ['run', '--pack', 'pack.md', old])

  // Then the earlier one is left out by name, this one is counted once, and the earlier one alone stops
  assert.equal(status, 0, stdout)
  assert.match(stdout, /^--- left out, launched before this sign-off was planned, \S+\n(\S+)\n--- rounds per gate\ncode-reviewer: 1 round \(findings 3\)\n/)
  assert.ok(stdout.includes(`Z\n${old}\n---`), stdout)
  assert.equal((stdout.match(/^--- agent usage: /gm) ?? []).length, 1)
  assert.match(none.stdout, /^STOP: every transcript is of an agent launched before this sign-off was planned/)
})

test('the run summary says the conductor’s usage is unavailable when its session transcript is not there', () => {
  // Given subagent transcripts whose session transcript is missing, and one kept outside any session
  const { conductor, paths } = session([['a1', 'core:adversary']], null)
  const loose = join(tempDir('transcript-loose-'), basename(paths[0]))
  writeFileSync(loose, readFileSync(paths[0], 'utf8'))

  // When each run is summarised
  const missing = runScript(SCRIPT, project(), ['run', ...paths])
  const outside = runScript(SCRIPT, project(), ['run', loose])

  // Then each names why the conductor's usage is unavailable
  assert.deepEqual(
    [missing.status, missing.stdout.slice(missing.stdout.indexOf('--- conductor'))],
    [0, `--- conductor usage\nunavailable: no session transcript at ${conductor}\n`]
  )
  assert.deepEqual(
    [outside.status, outside.stdout.slice(outside.stdout.indexOf('--- conductor'))],
    [0, `--- conductor usage\nunavailable: ${loose} is not in a session's subagents directory, so its session is unknown\n`]
  )
})

test('the run summary stops on a transcript that is not there and on a pack without its Sources table', () => {
  // Given a run whose transcript exists, and a pack with no Sources table
  const { paths } = session([['a1', 'core:adversary']])
  const dir = project()
  writeFileSync(join(dir, 'pack.md'), '# Pack\n')

  // When the run is summarised with a missing transcript, and with the pack
  const missing = runScript(SCRIPT, dir, ['run', ...paths, join(dir, 'gone.jsonl')])
  const tableless = runScript(SCRIPT, dir, ['run', '--pack', 'pack.md', ...paths])

  // Then each stops, naming what is wrong, with no stack trace
  assert.deepEqual([missing.status, missing.stdout], [1, `STOP: no transcript at ${join(dir, 'gone.jsonl')}.\n`])
  assert.deepEqual([tableless.status, tableless.stdout], [1, 'STOP: the pack has no "Sources" section with its table: | agent | transcript | findings |.\n'])
})

test('the run summary counts the pack’s rounds over relaunches, and reads the conductor only from its first agent’s launch', () => {
  // Given a code reviewer launched twice, once rejected and re-run, whose pack lists one round, and a conductor that worked an hour before its first agent
  const conductor = turn('msg_x', '07:00:00', [500, 9000, 90000, 40000], [{ type: 'text', text: 'Implemented.' }]) + turn('msg_y', '09:00:30', [10, 200, 5000, 3000], [{ type: 'text', text: 'Signing off.' }])
  const { paths } = session([['a1', 'core:code-reviewer'], ['a2', 'core:code-reviewer']], conductor)
  writeFileSync(paths[0], line({ type: 'user', timestamp: '2026-12-15T09:00:00.000Z', message: { role: 'user', content: BRIEF } }))
  const dir = project()
  writeFileSync(join(dir, 'pack.md'), '## Sources\n\n| agent | transcript | findings |\n| --- | --- | --- |\n| code-reviewer | a2.jsonl | 3 |\n')

  // When the run is summarised
  const { status, stdout } = runScript(SCRIPT, dir, ['run', '--pack', 'pack.md', ...paths])

  // Then the gate shows the pack's one round beside its two launches, and the conductor's usage starts at the first agent's launch
  assert.equal(status, 0)
  assert.match(stdout, /^--- rounds per gate\ncode-reviewer: 1 round \(findings 3\), 2 launches\n/)
  assert.match(stdout, /\nfrom: 2026-12-15T09:00:00Z, the first agent's launch\ntokens: input 10, output 200, cache read 5,000, cache creation 3,000\nturns: 1\n/)
})

test('idle before a hand-back counts from a follow-up message, not from the last tool result before it', () => {
  // Given a transcript handed back, then followed up nearly four hours later and handed back again without a tool call
  const path = timedTranscript()
  writeFileSync(
    path,
    readFileSync(path, 'utf8') +
      line({ type: 'user', timestamp: '2026-12-15T16:00:00.000Z', message: { role: 'user', content: 'Test the null id too.' } }) +
      turn('msg_5', '16:00:20', [1, 50, 13500, 100], [{ type: 'tool_use', id: 't5', name: 'SubagentHandback', input: { message: 'Null ids: refused.' } }])
  )

  // When the run is summarised
  const { stdout } = runScript(SCRIPT, project(), ['run', path])

  // Then the second hand-back's idle runs from the follow-up, and the wait for it shows as after a hand-back
  assert.match(stdout, /\nlongest pause: 3h 46m, after a hand-back\nidle before the hand-back turn: 3h 11m, after Bash: npm test returned\nidle before the hand-back turn: 20s, after a user message\n--- conductor/)
})

test('a gate’s rounds are its labelled re-runs, clean ones too, in label order, whatever prefix the pack gives the agent', () => {
  // Given a code reviewer re-run as code-reviewer-2, which found nothing and has no pack row, and a security reviewer whose pack rows run to a tenth round
  const second = `${BRIEF}Commit: after the fixes.\n`
  const { paths } = session([['a1', 'core:code-reviewer'], ['a2', 'core:code-reviewer', second]])
  const dir = project()
  writeFileSync(join(dir, '.git', 'skrymer-ai', 'sign-off', 'briefs', 'code-reviewer.txt'), BRIEF)
  writeFileSync(join(dir, '.git', 'skrymer-ai', 'sign-off', 'briefs', 'code-reviewer-2.txt'), second)
  writeFileSync(
    join(dir, 'pack.md'),
    '## Sources\n\n| agent | transcript | findings |\n| --- | --- | --- |\n| core:code-reviewer | a1.jsonl | 3 |\n| security-reviewer-10 | s10.jsonl | 1 |\n| security-reviewer | s1.jsonl | 4 |\n| security-reviewer-2 | s2.jsonl | 2 |\n'
  )

  // When the run is summarised
  const { status, stdout } = runScript(SCRIPT, dir, ['run', '--pack', 'pack.md', ...paths])

  // Then the clean re-run is a round with no findings, the security reviewer's rounds go 1, 2, 10, and each agent's usage names its round
  assert.equal(status, 0)
  assert.equal(stdout.slice(0, stdout.indexOf('--- agent usage')), '--- rounds per gate\ncode-reviewer: 2 rounds (findings 3, 0)\nsecurity-reviewer: 3 rounds (findings 4, 2, 1)\n')
  assert.match(stdout, new RegExp(`\n--- agent usage: code-reviewer-2, ${paths[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\n`))
})

const BRIEF_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'brief.mjs')

/** `--slot` for each of [slots], each `name=value`. */
const slotArgs = (...slots) => slots.flatMap((slot) => ['--slot', slot])

test('check passes a mutant triager and a break-it tester sent the brief the renderer printed', () => {
  // Given a committed change, and the brief the renderer printed for a triager of the react sweep and for a break-it tester
  const dir = gitProject({ 'web/cart.ts': 'export const total = 0\n' }, { 'web/cart.ts': 'export const total = 1\n' })
  git(dir, 'commit', '-qam', 'Change the total')
  const triager = runScript(BRIEF_SCRIPT, dir, ['mutant-triager', '--label', 'react-web', ...slotArgs('survivors=s.tsv', 'report=r.json', 'log=s.log', 'notes=n.md', 'standing=none', 'issue=none')])
  const tester = runScript(BRIEF_SCRIPT, dir, ['break-it-tester', ...slotArgs('what=w', 'issue=none', 'stack=s', 'verify=v', 'app=a', 'targets=t', 'driving=d', 'heuristics=h', 'inputs=i', 'claims=none')], { TMPDIR: tempDir('tester-tmp-') })
  assert.equal(triager.status, 0, triager.stdout)
  assert.equal(tester.status, 0, tester.stdout)

  // When each agent, sent its brief as printed, is checked
  const triaged = transcript({ brief: triager.stdout, agentType: 'core:mutant-triager' })
  const tested = transcript({ brief: tester.stdout, agentType: 'core:break-it-tester' })
  const results = [runScript(SCRIPT, dir, ['check', triaged, 'mutant-triager', '--label', 'react-web']), runScript(SCRIPT, dir, ['check', tested, 'break-it-tester'])]

  // Then both pass
  assert.deepEqual(
    results.map(({ status, stdout }) => [status, stdout]),
    [
      [0, `ok: ${triaged} ran as core:mutant-triager with its rendered brief.\n`],
      [0, `ok: ${tested} ran as core:break-it-tester with its rendered brief.\n`],
    ]
  )
})

/** A project whose sign-off has its verify walker briefed, and the transcript of the walker that was sent that brief. */
function walked() {
  const dir = gitProject({ 'src/cart.ts': 'export const total = 0\n', 'src/cart.test.ts': 'test\n', 'docs/notes.md': 'notes\n' }, { 'src/cart.ts': 'export const total = 1\n' })
  git(dir, 'commit', '-qam', 'Change the total')
  writeFileSync(join(dir, 'pack.md'), 'pack\n')
  saveCheck(dir, { passed: true, roots: [''], code: codeNow(dir, ['']) })
  const brief = runScript(BRIEF_SCRIPT, dir, ['verify-walker', ...slotArgs('what=w', 'issue=none', 'stacks=. by /web-e2e:verify', 'walk=all', 'values=none')])
  assert.equal(brief.status, 0, brief.stdout)
  const path = transcript({ brief: brief.stdout, agentType: 'core:verify-walker' })
  return { dir, path, check: (...args) => runScript(SCRIPT, dir, ['check', ...(args.length ? args : [path, 'verify-walker'])]) }
}

test('check passes a verify walker that left the checkout as it was, a doc the conductor keeps there untracked aside', () => {
  // Given a walker that returned, while the conductor wrote its pack at the repo's top
  const { dir, path, check } = walked()
  writeFileSync(join(dir, 'pack.md'), 'pack, with a row\n')

  // When it is checked
  const { status, stdout } = check()

  // Then it passes
  assert.deepEqual([status, stdout], [0, `ok: ${path} ran as core:verify-walker with its rendered brief.\n`])
})

test('check rejects a verify walker once a file of the repo changed or a commit was made since its brief, naming each', () => {
  // Given a walk after which a source file, a test, a tracked doc and a new file differ, one that committed, and one that deleted a file
  const edited = walked()
  for (const file of ['src/cart.ts', 'src/cart.test.ts', 'docs/notes.md', 'src/seed.ts']) writeFileSync(join(edited.dir, file), 'changed\n')
  const committed = walked()
  const before = git(committed.dir, 'rev-parse', '--short=7', 'HEAD')
  git(committed.dir, 'commit', '-q', '--allow-empty', '-m', 'Walk')
  const deleted = walked()
  rmSync(join(deleted.dir, 'src/cart.test.ts'))

  // When each is checked
  const results = [edited, committed, deleted].map(({ check }) => check())

  // Then each is rejected with what changed, and how to go on
  assert.deepEqual(results.map(({ status }) => status), [1, 1, 1])
  assert.match(results[0].stdout, /^REJECTED: .*: the repo is not as it was when this walk was briefed: docs\/notes\.md, src\/cart\.test\.ts, src\/cart\.ts, src\/seed\.ts changed\. A walker records results and changes nothing else/)
  assert.match(results[1].stdout, new RegExp(`: HEAD moved from ${before} to ${git(committed.dir, 'rev-parse', '--short=7', 'HEAD')}\\.`))
  assert.match(results[2].stdout, /: src\/cart\.test\.ts changed\./)
})

test('a verify walker that passed its check is not held to the checkout again, once the sign-off fixes what was found', () => {
  // Given a walker that passed as it returned, and a fix after it
  const { dir, path, check } = walked()
  assert.equal(check().status, 0)
  writeFileSync(join(dir, 'src', 'cart.ts'), 'export const total = 2\n')
  writeFileSync(join(dir, 'sources.md'), `## Sources\n\n| agent | transcript | findings |\n| --- | --- | --- |\n| verify-walker | ${path} | 0 |\n`)

  // When it is checked again, on its own and with the pack
  const results = [check(), check('--pack', 'sources.md')]

  // Then both pass
  assert.deepEqual(results.map(({ status }) => status), [0, 0])
})

test('check --pack rejects a verify walker whose repo was never compared as it returned, until its own check has done that', () => {
  // Given a pack whose walker left the repo as it was, though nobody checked it as it returned
  const { dir, path, check } = walked()
  mkdirSync(join(dir, 'docs'), { recursive: true })
  writeFileSync(join(dir, 'docs', 'sources.md'), `## Sources\n\n| agent | transcript | findings |\n| --- | --- | --- |\n| verify-walker | ${path} | 0 |\n`)

  // When the pack is checked, then the walker, then the pack again
  const [skipped, alone, after] = [check('--pack', 'docs/sources.md'), check(), check('--pack', 'docs/sources.md')]

  // Then the first is rejected with the check that was left out, and the last passes
  assert.equal(skipped.status, 1)
  assert.match(skipped.stdout, /^REJECTED: verify-walker: .*: the repo was never compared with how it was when this walk was briefed\. Run transcript\.mjs check <transcript> verify-walker/)
  assert.deepEqual([alone.status, after.status], [0, 0], after.stdout)
})

test('check --pack checks every judging source by its name, and says which are rejected and why beside those that pass', () => {
  // Given a pack whose adversary and arbiter were sent their rendered briefs, beside the weakening check, and one that also lists a reviewer sent a pointer
  const dir = project()
  const saved = (name, text) => writeFileSync(join(dir, '.git', 'skrymer-ai', 'sign-off', 'briefs', `${name}.txt`), text)
  const triaged = 'Survivors: react-web.\n'
  const reviewed = 'Review the cart.\n'
  saved('mutant-triager-react-web-2', triaged)
  saved('code-reviewer-2', reviewed)
  const adversary = transcript()
  const triager = transcript({ brief: triaged, agentType: 'core:mutant-triager' })
  const pointed = transcript({ brief: 'Your brief is the file briefs/code-reviewer-2.txt', agentType: 'core:code-reviewer' })
  const pack = (name, rows) => writeFileSync(join(dir, name), `## Sources\n\n| agent | transcript | findings |\n| --- | --- | --- |\n${rows.map((cells) => `| ${cells.join(' | ')} | 0 |\n`).join('')}`)
  const sound = [['test-weakening', 'tw.log'], ['adversary', adversary], ['mutant-triager-react-web-2', triager]]
  pack('sound.md', sound)
  pack('unsound.md', [['code-reviewer-2', pointed], ['blind-arbiter (split)', adversary], ...sound])
  pack('none.md', [['test-weakening', 'tw.log']])

  // When each is checked, and one with no judge among its sources
  const [passed, rejected, none] = ['sound.md', 'unsound.md', 'none.md'].map((name) => runScript(SCRIPT, dir, ['check', '--pack', name]))

  // Then a line per judge says how it went, and one rejected fails the whole
  const oks = [`ok: adversary: ${adversary} ran as core:adversary with its rendered brief.`, `ok: mutant-triager-react-web-2: ${triager} ran as core:mutant-triager with its rendered brief.`]
  assert.deepEqual([passed.status, passed.stdout.trimEnd().split('\n')], [0, oks])
  assert.equal(rejected.status, 1)
  assert.match(rejected.stdout, /^REJECTED: code-reviewer-2: .*: the brief it was sent differs from the one rendered for code-reviewer-2\.\n/)
  assert.match(rejected.stdout, /^REJECTED: blind-arbiter \(split\): a source is named as its brief was saved, blind-arbiter-<label>/m)
  assert.deepEqual(rejected.stdout.trimEnd().split('\n').slice(-2), oks)
  assert.deepEqual([none.status, none.stdout], [1, 'STOP: none.md lists no judging agent under Sources, so there is no transcript to check.\n'])
})

test('check stops on the usage, before reading the transcript, when an agent whose brief always takes a label has none', () => {
  // Given a mutant triager's transcript, and a path where none was written
  const path = transcript({ agentType: 'core:mutant-triager' })
  const absent = join(dirname(path), 'absent.jsonl')

  // When each is checked without the label its brief was rendered with
  const results = [path, absent].map((each) => runScript(SCRIPT, project(), ['check', each, 'mutant-triager']))

  // Then both stop on the usage, naming the label it needs, and neither verdict is a rejection of the agent
  const stop = 'STOP: each mutant triager settles one survivors file, so its check takes a --label naming it (its stack, as the survivors file is named: react-web for react-web.survivors.tsv).\n'
  assert.deepEqual(results.map(({ status, stdout }) => [status, stdout]), [[1, stop], [1, stop]])
})

test('the run summary counts mutant triagers as launches, one per survivors file, not as rounds', () => {
  // Given a run that triaged two stacks' survivors and a re-sweep of one
  const { paths } = session([['a1', 'core:mutant-triager'], ['a2', 'core:mutant-triager'], ['a3', 'core:mutant-triager']])
  const dir = project()
  writeFileSync(join(dir, 'react-web.survivors'), '')
  writeFileSync(
    join(dir, 'pack.md'),
    '## Sources\n\n| agent | transcript | findings |\n| --- | --- | --- |\n| mutant-triager-react-web | a1.jsonl | survivors react-web.survivors |\n| mutant-triager-api | a2.jsonl | survivors react-web.survivors |\n| mutant-triager-react-web-2 | a3.jsonl | survivors react-web.survivors |\n'
  )

  // When the run is summarised with a pack whose rows carry the triagers' labels
  const { status, stdout } = runScript(SCRIPT, dir, ['run', '--pack', 'pack.md', ...paths])

  // Then the triagers are launches, one per survivors file
  assert.equal(status, 0, stdout)
  assert.equal(stdout.slice(0, stdout.indexOf('--- agent usage')), '--- rounds per gate\nmutant-triager: 3 launches, one per survivors file\n')
})

/** A line of a session's own transcript at [day] and [time], on [branch] unless the entry names its own. */
const sessionLine = (day, time, entry, branch = '42-cart-total') => {
  const line = { isSidechain: false, gitBranch: branch, timestamp: `2026-12-${day}T${time}.000Z`, ...entry }
  // Claude Code gives each line a uuid, kept when a resumed or forked transcript copies the line.
  return `${JSON.stringify({ uuid: createHash('sha1').update(JSON.stringify(line)).digest('hex'), ...line })}\n`
}

/** A response [id] at [day] [time] with [usage] (input, output, cache read, cache creation) and [content]. */
const reply = (day, time, id, usage, content, branch) =>
  sessionLine(day, time, { type: 'assistant', message: { id, role: 'assistant', content, usage: { input_tokens: usage[0], output_tokens: usage[1], cache_read_input_tokens: usage[2], cache_creation_input_tokens: usage[3] } } }, branch)
const said = (day, time, content) => sessionLine(day, time, { type: 'user', message: { role: 'user', content } })
const returned = (day, time, id, content) => sessionLine(day, time, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } })
const took = (day, time, ms) => sessionLine(day, time, { type: 'system', subtype: 'turn_duration', durationMs: ms })
const bash = (id, command) => [{ type: 'tool_use', id, name: 'Bash', input: { command } }]

const SESSIONS = ['5e551011-0000-4000-8000-000000000001', '5e551011-0000-4000-8000-000000000002', '5e551011-0000-4000-8000-000000000003', '5e551011-0000-4000-8000-000000000004']

/**
 * Issue 42 worked over three sessions, then signed off, with a fourth session recorded whose
 * transcript is gone. The first started on main, moved to the issue's branch, ran the tdd skill
 * and two full test runs, and was compacted between them. The second was resumed five hours on,
 * and its transcript repeats a response of the first. The third ran the sign-off, which spawned a
 * code reviewer.
 */
function issueInstance() {
  const dir = project()
  const root = tempDir('transcript-instance-')
  const [s1, s2, s3, s4] = SESSIONS.map((id) => join(root, `${id}.jsonl`))
  const tests = 'x'.repeat(40000)
  const repeated = reply('15', '10:31:00', 'msg_a3', [5, 50, 1000, 8000], bash('t3', 'npm test'))
  writeFileSync(
    s1,
    reply('15', '09:00:00', 'msg_m0', [1000, 1000, 1000, 1000], [{ type: 'text', text: 'On main.' }], 'main') +
      said('15', '10:00:00', 'Build issue 42.') +
      reply('15', '10:00:05', 'msg_a1', [10, 40, 1000, 2000], [{ type: 'thinking', thinking: '' }]) +
      reply('15', '10:00:05', 'msg_a1', [10, 100, 1000, 2000], [{ type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'core:tdd' } }]) +
      returned('15', '10:00:06', 't1', 'Launching skill: core:tdd') +
      reply('15', '10:01:00', 'msg_a2', [5, 50, 3000, 500], bash('t2', 'npm test')) +
      returned('15', '10:03:00', 't2', tests) +
      took('15', '10:03:10', 190000) +
      sessionLine('15', '10:30:00', { type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'auto', preTokens: 180000 } }) +
      repeated +
      returned('15', '10:33:00', 't3', tests) +
      took('15', '10:33:10', 130000)
  )
  writeFileSync(
    s2,
    said('16', '09:00:00', 'Carry on with issue 42.') +
      repeated +
      reply('16', '09:00:10', 'msg_b1', [5, 50, 4000, 500], bash('t4', 'npm test')) +
      returned('16', '09:02:00', 't4', tests) +
      took('16', '09:02:05', 120000) +
      said('16', '14:00:00', 'continue') +
      reply('16', '14:00:20', 'msg_b2', [5, 50, 4000, 500], [{ type: 'text', text: 'Green.' }]) +
      took('16', '14:00:30', 30000)
  )
  writeFileSync(
    s3,
    said('17', '10:00:00', '<command-message>core:feature-sign-off</command-message>\n<command-name>/core:feature-sign-off</command-name>') +
      reply('17', '10:00:10', 'msg_c1', [10, 500, 6000, 4000], [{ type: 'tool_use', id: 't5', name: 'Agent', input: { subagent_type: 'core:code-reviewer', description: 'Review the change' } }]) +
      took('17', '10:10:00', 600000)
  )
  const agents = join(root, SESSIONS[2], 'subagents')
  mkdirSync(agents, { recursive: true })
  writeFileSync(
    join(agents, 'agent-r1.jsonl'),
    line({ type: 'user', timestamp: '2026-12-17T10:00:20.000Z', message: { role: 'user', content: BRIEF } }) +
      line({ type: 'assistant', timestamp: '2026-12-17T10:01:00.000Z', message: { id: 'msg_r1', role: 'assistant', content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: '/work/src/cart.ts' } }], usage: { input_tokens: 3, output_tokens: 300, cache_read_input_tokens: 20000, cache_creation_input_tokens: 10000 } } }) +
      line({ type: 'user', timestamp: '2026-12-17T10:01:01.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'r1', content: 'y'.repeat(30000) }] } }) +
      line({ type: 'assistant', timestamp: '2026-12-17T10:05:00.000Z', message: { id: 'msg_r2', role: 'assistant', content: [{ type: 'tool_use', id: 'r2', name: 'SubagentHandback', input: { message: REPORT } }], usage: { input_tokens: 1, output_tokens: 200, cache_read_input_tokens: 25000, cache_creation_input_tokens: 500 } } })
  )
  writeFileSync(join(agents, 'agent-r1.meta.json'), JSON.stringify({ agentType: 'core:code-reviewer' }))
  const row = (at, event, source, session, path) => `${at}\t${event}\t${source}\t${session}\t42-cart-total\t${path}\n`
  mkdirSync(join(dir, '.git', 'skrymer-ai', 'sessions'), { recursive: true })
  writeFileSync(
    join(dir, '.git', 'skrymer-ai', 'sessions', '42.tsv'),
    row('2026-12-15T09:59:00Z', 'start', 'startup', SESSIONS[0], s1) +
      row('2026-12-15T10:30:00Z', 'start', 'compact', SESSIONS[0], s1) +
      row('2026-12-16T09:00:00Z', 'start', 'startup', SESSIONS[1], s2) +
      row('2026-12-16T14:00:00Z', 'start', 'resume', SESSIONS[1], s2) +
      row('2026-12-17T10:00:00Z', 'start', 'startup', SESSIONS[2], s3) +
      row('2026-12-18T08:00:00Z', 'stop', '-', SESSIONS[3], s4)
  )
  return { dir, paths: [s1, s2, s3, s4], agent: join(agents, 'agent-r1.jsonl') }
}

test('run --issue sums every session of the issue once: tokens per response once, sessions, compactions, resumes and time', () => {
  // Given issue 42 worked over a compacted session, a resumed one and the sign-off's, with a fourth session's transcript gone
  const { dir, paths } = issueInstance()

  // When the instance is summarised
  const { status, stdout } = runScript(SCRIPT, dir, ['run', '--issue', '42'])

  // Then the totals count each response once, leave out the session's turns on main, and name the session that is unavailable
  assert.equal(status, 0)
  assert.equal(
    stdout.slice(0, stdout.indexOf('--- phases')),
    '--- instance: issue 42\n' +
      `ledger: ${join(dir, '.git', 'skrymer-ai', 'sessions', '42.tsv')}\n` +
      'sessions: 4 recorded, 1 unavailable\n' +
      'partial: 1 of 4 transcripts unavailable, so every total below leaves it out\n' +
      'starts: startup 3, resume 1, clear 0, compact 1, fork 0\n' +
      "compactions: 1, from the transcripts' compact boundaries\n" +
      'tokens: input 44, output 1,300, cache read 64,000, cache creation 26,000, total 91,344\n' +
      'turns: 8\n' +
      'span: 48h 10m, 2026-12-15T10:00:00Z to 2026-12-17T10:10:00Z\n' +
      "wall: 5h 43m, each session's own span summed\n" +
      "active: 12m 0s, when a session, its background commands or its agents ran; a question waiting for the user isn't active\n" +
      'subagents: 1, across 1 session\n' +
      '--- sessions\n' +
      `${SESSIONS[0]}: startup, compact · compactions 1 · tokens 15,720 · turns 3 · wall 33m 10s · active 5m 0s · subagents 0 · ${paths[0]}\n` +
      `${SESSIONS[1]}: startup, resume · compactions 0 · tokens 9,110 · turns 2 · wall 5h 0m · active 2m 10s · subagents 0 · ${paths[1]}\n` +
      `${SESSIONS[2]}: startup · compactions 0 · tokens 10,510 · turns 1 · wall 10m 0s · active 4m 50s · subagents 1 · ${paths[2]}\n` +
      `${SESSIONS[3]}: unavailable: no transcript at ${paths[3]}; Claude Code may have removed it (cleanupPeriodDays), or the session ran on another machine\n`
  )
})

test('run --issue leaves the time the computer was asleep out of the active times, and says when sleep is unknown', () => {
  // Given issue 42's instance, whose computer slept for a minute of the first session's test run and two of the code reviewer's response
  const { dir } = issueInstance()
  const at = (time, message) => [`2026-12-${time}.000Z`, message, 'b1']
  const journal = fakeJournal([
    at('01T00:00:00', 'Linux version 6.17.0'),
    at('15T10:01:30', 'PM: suspend entry (s2idle)'),
    at('15T10:02:30', 'PM: suspend exit'),
    at('17T10:02:00', 'PM: suspend entry (s2idle)'),
    at('17T10:04:00', 'PM: suspend exit'),
  ])

  // When the instance is summarised with that journal, and with none that can be read
  const [slept, unknown] = [journal, 'false'].map((SKRYMER_AI_JOURNAL) => runScript(SCRIPT, dir, ['run', '--issue', '42'], { SKRYMER_AI_JOURNAL }).stdout)

  // Then the sleeps are out of the total, the sessions, the phases and the conductor's own time, and only the second says sleep is unknown
  assert.match(slept, /^active: 9m 0s, /m)
  assert.deepEqual([...slept.matchAll(/· active (.+?) ·/g)].map(([, time]) => time), ['4m 0s', '2m 10s', '2m 50s'])
  assert.match(slept, /^before the sign-off: .*, active 6m 10s$/m)
  assert.match(slept, /^the sign-off: .*, active 2m 50s, from /m)
  assert.match(slept, /conductor, session \S+1: .*, active 4m 0s$/m)
  assert.doesNotMatch(slept, /^sleep: /m)
  assert.match(unknown, /^active: 12m 0s, .*\nsleep: unknown, /m)
  assert.equal(unknown.match(/^sleep: /gm).length, 1)
})

test('run --issue names each missing transcript of a session it could read, and says the totals are partial', () => {
  // Given issue 42's instance, whose first session also resumed into a transcript that is gone
  const { dir, paths } = issueInstance()
  const gone = join(dirname(paths[0]), 'resumed-elsewhere.jsonl')
  appendFileSync(join(dir, '.git', 'skrymer-ai', 'sessions', '42.tsv'), `2026-12-15T11:00:00Z\tstart\tresume\t${SESSIONS[0]}\t42-cart-total\t${gone}\n`)

  // When the instance is summarised
  const { stdout } = runScript(SCRIPT, dir, ['run', '--issue', '42'])

  // Then the header says two transcripts are left out, and the first session's line is followed by the missing one and why
  assert.match(stdout, /^partial: 2 of 5 transcripts unavailable, so every total below leaves them out$/m)
  assert.ok(
    stdout.includes(
      `${SESSIONS[0]}: startup, compact, resume · compactions 1 · tokens 15,720 · turns 3 · wall 33m 10s · active 5m 0s · subagents 0 · ${paths[0]}, ${gone}\n` +
        `  unavailable: no transcript at ${gone}; Claude Code may have removed it (cleanupPeriodDays), or the session ran on another machine\n`
    ),
    stdout
  )
})

test('run --issue splits the instance by phase and ranks its biggest costs by agent and by tool call', () => {
  // Given the same instance, whose sign-off began with the slash command in the third session
  const { dir, agent } = issueInstance()

  // When the instance is summarised
  const { stdout } = runScript(SCRIPT, dir, ['run', '--issue', '42'])

  // Then the phases split at the sign-off and by the skill running, and the costs rank the agents and the repeated test runs
  assert.equal(
    stdout.slice(stdout.indexOf('--- phases'), stdout.indexOf('--- events')),
    '--- phases\n' +
      'before the sign-off: tokens 24,830 (27%), active 7m 10s\n' +
      'the sign-off: tokens 66,514 (73%), active 4m 50s, from 2026-12-17T10:00:00Z\n' +
      'by skill:\n' +
      '  core:feature-sign-off: tokens 66,514 (73%), active 4m 50s\n' +
      '  core:tdd: tokens 15,720 (17%), active 4m 55s\n' +
      '  (no skill): tokens 9,110 (10%), active 2m 15s\n' +
      '--- biggest costs\n' +
      'by agent:\n' +
      `  core:code-reviewer, session ${SESSIONS[2]}: tokens 56,004 (61%), turns 2, span 4m 40s, ${agent}\n` +
      `  conductor, session ${SESSIONS[0]}: tokens 15,720 (17%), turns 3, active 5m 0s\n` +
      `  conductor, session ${SESSIONS[2]}: tokens 10,510 (12%), turns 1, active 10s\n` +
      `  conductor, session ${SESSIONS[1]}: tokens 9,110 (10%), turns 2, active 2m 10s\n` +
      'by tool call, the results landing in context:\n' +
      '  Bash: npm test: 3 calls, 120,000 chars\n' +
      '  Read: /work/src/cart.ts: 1 call, 30,000 chars\n' +
      '  Skill: core:tdd: 1 call, 25 chars\n'
  )
})

test('run --issue reports the instance unavailable when the issue has no ledger, and stops on transcripts given with it', () => {
  // Given a repo with no session ledger for issue 9
  const dir = project()

  // When the instance is summarised, and when transcripts are given beside --issue
  const missing = runScript(SCRIPT, dir, ['run', '--issue', '9'])
  const mixed = runScript(SCRIPT, dir, ['run', '--issue', '9', join(dir, 'a.jsonl')])

  // Then the first says why, and passes, and the second stops with the usage
  assert.deepEqual(
    [missing.status, missing.stdout],
    [
      0,
      `--- instance: issue 9\nunavailable: no session ledger at ${join(dir, '.git', 'skrymer-ai', 'sessions', '9.tsv')}. Core's SessionStart and Stop hook records a session there only on a branch that names it. ${BRANCH_RULE}\n` +
        `--- events\nunavailable: no event log at ${join(dir, '.git', 'skrymer-ai', 'events', '9.jsonl')}. Core's hooks and scripts log to it only on a branch that names it. ${BRANCH_RULE}\n`,
    ]
  )
  assert.equal(mixed.status, 1)
  assert.match(mixed.stdout, /^STOP: usage: /)
})

/** The workflow events of issue 42's instance, as core's hooks and scripts log them. */
function instanceEvents(dir) {
  const at = (time, type, fields) => JSON.stringify({ at: `2026-12-${time}Z`, session: SESSIONS[0], issue: '42', branch: '42-cart-total', by: fields.by ?? type, type, ...fields })
  const events = [
    at('15T10:00:00', 'session-start', { by: 'session-ledger', source: 'startup' }),
    at('15T10:00:01', 'skills-injected', { by: 'skill-injector', skills: ['core:tdd'], ms: 30 }),
    at('15T10:02:00', 'gate', { gate: 'tdd-gate', decision: 'deny', reason: 'No failing test covers src/cart.ts.\nWrite one first.', file: '/work/src/cart.ts', ms: 900 }),
    at('15T10:04:00', 'gate', { gate: 'tdd-gate', decision: 'deny', reason: 'No failing test covers src/cart.ts.\nWrite one first.', file: '/work/src/cart.ts', ms: 1100 }),
    at('15T10:06:00', 'gate', { gate: 'tdd-gate', decision: 'allow', file: '/work/src/cart.ts', ms: 1000 }),
    at('15T10:06:01', 'gate', { gate: 'skill-gate', decision: 'allow', file: '/work/src/cart.ts', ms: 12 }),
    at('15T10:30:00', 'session-start', { by: 'session-ledger', source: 'compact' }),
    at('16T09:00:01', 'skills-injected', { by: 'skill-injector', skills: ['core:tdd', 'invoicing-rules'], ms: 25 }),
    at('17T09:59:00', 'preflight', { by: 'preflight', ok: true }),
    at('17T10:00:05', 'sign-off-plan', { by: 'sign-off', gates: ['code-review'] }),
    at('17T10:00:06', 'check', { by: 'sign-off', stack: 'react (web)', command: 'pnpm test', exit: 1, ms: 60000 }),
    at('17T10:02:06', 'check', { by: 'sign-off', stack: 'react (web)', command: 'pnpm test', exit: 0, ms: 58000 }),
    at('17T10:02:07', 'check', { by: 'sign-off', stack: 'web-e2e (web)', command: 'playwright test', tests: 'none related' }),
    at('17T10:00:15', 'brief', { by: 'brief', agent: 'code-reviewer', name: 'code-reviewer' }),
    at('17T10:00:20', 'agent-start', { by: 'session-ledger', agent: 'core:code-reviewer', agentId: 'r1' }),
    at('17T10:00:21', 'agent-start', { by: 'session-ledger', agent: 'core:adversary' }),
    at('17T10:01:00', 'agent-end', { by: 'session-ledger', agent: 'core:adversary' }),
    at('17T10:02:00', 'agent-start', { by: 'session-ledger', agent: 'core:adversary' }),
    at('17T10:03:30', 'agent-end', { by: 'session-ledger', agent: 'core:adversary' }),
    at('17T10:05:00', 'agent-end', { by: 'session-ledger', agent: 'core:code-reviewer', agentId: 'r1', transcript: '/t/agent-r1.jsonl' }),
    at('17T10:06:00', 'verify', { by: 'verify-result', command: 'record', outcome: 'ok', ms: 80 }),
    at('17T10:07:00', 'verify', { by: 'verify-result', command: 'record', outcome: 'stop', why: 'no status "fine"', ms: 60 }),
    'not json',
  ]
  mkdirSync(join(dir, '.git', 'skrymer-ai', 'events'), { recursive: true })
  writeFileSync(join(dir, '.git', 'skrymer-ai', 'events', '42.jsonl'), `${events.join('\n')}\n`)
}

test('run --issue summarises the issue’s workflow events: gate decisions with their reasons, injected skills, steps, checks and verify', () => {
  // Given issue 42's instance and the events its hooks and scripts logged, one line of them unreadable and two rounds of one agent whose starts and ends carry no id to pair them by
  const { dir } = issueInstance()
  instanceEvents(dir)

  // When the instance is summarised
  const { stdout } = runScript(SCRIPT, dir, ['run', '--issue', '42'])

  // Then the events section counts each gate's decisions and deny reasons, the skills injected, the sign-off's steps, each check's exits and the verify commands
  assert.equal(
    stdout.slice(stdout.indexOf('--- events')),
    '--- events\n' +
      `log: ${join(dir, '.git', 'skrymer-ai', 'events', '42.jsonl')}\n` +
      'events: 22, 2026-12-15T10:00:00Z to 2026-12-17T10:07:00Z, 1 line unreadable\n' +
      'session starts: startup 1, compact 1\n' +
      'gate decisions:\n' +
      '  tdd-gate: 3 (deny 2, allow 1), 3s in all\n' +
      '    deny 2: No failing test covers src/cart.ts.\n' +
      '  skill-gate: 1 (allow 1), 12ms in all\n' +
      'skills injected: core:tdd 2, invoicing-rules 1\n' +
      'sign-off: planned 2026-12-17T10:00:05Z, gates code-review\n' +
      'checks:\n' +
      '  react (web) pnpm test: exit 1, exit 0, 1m 58s in all\n' +
      '  web-e2e (web) playwright test: left out, none related, 0ms in all\n' +
      'briefs: code-reviewer\n' +
      'agents:\n' +
      '  core:code-reviewer r1: 4m 40s, start to end\n' +
      '  core:adversary: 39s, start to end\n' +
      '  core:adversary: 1m 30s, start to end\n' +
      'verify:\n' +
      '  record: ok 1, stop 1 (no status "fine")\n' +
      'other events: preflight 1\n'
  )
})

test('run --issue counts a forked transcript’s copied history once: its results, compactions, turn times and old timestamps', () => {
  // Given issue 42's instance, summarised, and then the resumed session's transcript copying the first session's test run, compaction and turn time under their uuids
  const { dir, paths } = issueInstance()
  const before = runScript(SCRIPT, dir, ['run', '--issue', '42']).stdout
  appendFileSync(paths[1], returned('15', '10:03:00', 't2', 'x'.repeat(40000)) + took('15', '10:03:10', 190000) + sessionLine('15', '10:30:00', { type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'auto', preTokens: 180000 } }))

  // When the instance is summarised again
  const after = runScript(SCRIPT, dir, ['run', '--issue', '42']).stdout

  // Then nothing changes: no second test-run result, compaction or turn time, and no wall time stretched back to the first session's day
  assert.equal(after, before)
})

test('run --issue counts subagents’ responses that carry no message id, each on its own', () => {
  // Given issue 42's instance, summarised, and then two more subagents of the sign-off whose one response each has no message id
  const { dir, agent } = issueInstance()
  const total = (stdout) => Number(/^tokens: .*total ([\d,]+)$/m.exec(stdout)[1].replaceAll(',', ''))
  const before = total(runScript(SCRIPT, dir, ['run', '--issue', '42']).stdout)
  for (const id of ['x1', 'x2'])
    writeFileSync(
      join(dirname(agent), `agent-${id}.jsonl`),
      line({ type: 'user', timestamp: '2026-12-17T10:00:30.000Z', message: { role: 'user', content: BRIEF } }) +
        line({ type: 'assistant', timestamp: '2026-12-17T10:00:40.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }], usage: { input_tokens: 1, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } })
    )

  // When the instance is summarised again
  const after = total(runScript(SCRIPT, dir, ['run', '--issue', '42']).stdout)

  // Then both responses count, neither taken for the other
  assert.equal(after - before, 202)
})

test('run --issue finds each issue of a branch naming two, with every turn on it', () => {
  // Given issue 42's instance, summarised, and then the same sessions on a branch closing issues 41 and 42, recorded in both ledgers
  const { dir, paths } = issueInstance()
  const total = (stdout) => /^tokens: .*$/m.exec(stdout)[0]
  const before = total(runScript(SCRIPT, dir, ['run', '--issue', '42']).stdout)
  for (const path of paths.slice(0, 3)) writeFileSync(path, readFileSync(path, 'utf8').replaceAll('"gitBranch":"42-cart-total"', '"gitBranch":"issue-41-42-cart-total"'))
  const sessions = join(dir, '.git', 'skrymer-ai', 'sessions')
  writeFileSync(join(sessions, '41.tsv'), readFileSync(join(sessions, '42.tsv'), 'utf8'))

  // When each issue's instance is summarised
  const [first, second] = ['41', '42'].map((issue) => total(runScript(SCRIPT, dir, ['run', '--issue', issue]).stdout))

  // Then both count every turn on the branch, as issue 42 alone did
  assert.deepEqual([first, second], [before, before])
})

test('run --instance reads the issue from the branch, and says unavailable on a branch naming none', () => {
  // Given issue 42's instance, first on main and then on the branch named for the issue with leading zeros
  const { dir } = issueInstance()
  const onMain = runScript(SCRIPT, dir, ['run', '--instance']).stdout
  git(dir, 'switch', '-qc', 'feat/issue-042-cart-total')

  // When the instance is summarised from the branch
  const onIssue = runScript(SCRIPT, dir, ['run', '--instance']).stdout

  // Then main names no issue, and the issue branch gives issue 42's summary, as --issue 42 does
  assert.match(onMain, /^--- instance\nunavailable: the branch names no issue\./)
  assert.equal(onIssue, runScript(SCRIPT, dir, ['run', '--issue', '42']).stdout)
  assert.match(onIssue, /^--- instance: issue 42\nledger: /)
})

test('run --instance on a branch naming two issues summarises the first and names the other', () => {
  // Given issue 42's instance on a branch that also closes issue 43
  const { dir } = issueInstance()
  git(dir, 'switch', '-qc', 'issue-42-43-cart-total')

  // When the instance is summarised from the branch
  const { stdout } = runScript(SCRIPT, dir, ['run', '--instance'])

  // Then it is issue 42's summary, once, ending by naming issue 43, whose ledger holds the same sessions
  assert.ok(stdout.startsWith(runScript(SCRIPT, dir, ['run', '--issue', '42']).stdout))
  assert.ok(stdout.endsWith('--- also\nthe branch also names issue 43; its ledger and event log hold the same sessions and events.\n'))
})

test('run --issue says the event log is unavailable when the issue has none', () => {
  // Given issue 42's instance with no event log
  const { dir } = issueInstance()

  // When the instance is summarised
  const { stdout } = runScript(SCRIPT, dir, ['run', '--issue', '42'])

  // Then the events section names the missing log and why
  assert.equal(
    stdout.slice(stdout.indexOf('--- events')),
    `--- events\nunavailable: no event log at ${join(dir, '.git', 'skrymer-ai', 'events', '42.jsonl')}. Core's hooks and scripts log to it only on a branch that names it. ${BRANCH_RULE}\n`
  )
})

const BY_SKILL = (stdout) => stdout.slice(stdout.indexOf('by skill:'), stdout.indexOf('--- biggest costs'))

test('run --issue gives a skill only its own span, and counts no built-in command or skill', () => {
  // Given issue 42's instance whose second session opened with /clear, called the built-in code-review skill, then the project's own invoicing-rules skill, and then took a new prompt
  const { dir, paths } = issueInstance()
  mkdirSync(join(dir, '.claude', 'skills', 'invoicing-rules'), { recursive: true })
  writeFileSync(join(dir, '.claude', 'skills', 'invoicing-rules', 'SKILL.md'), '---\nname: invoicing-rules\n---\n')
  const skill = (id, name) => ({ type: 'tool_use', id, name: 'Skill', input: { skill: name } })
  writeFileSync(
    paths[1],
    said('16', '08:59:00', '<command-name>/clear</command-name>\n<command-message>clear</command-message>') +
      said('16', '09:00:00', 'Carry on with issue 42.') +
      reply('16', '09:00:10', 'msg_b1', [5, 50, 4000, 500], [skill('c1', 'code-review'), ...bash('t4', 'npm test')]) +
      returned('16', '09:02:00', 't4', 'x'.repeat(40000)) +
      took('16', '09:02:05', 120000) +
      said('16', '14:00:00', 'continue') +
      reply('16', '14:00:20', 'msg_b2', [5, 50, 4000, 500], [skill('c2', 'invoicing-rules')]) +
      returned('16', '14:00:50', 'c2', 'Launching skill: invoicing-rules') +
      took('16', '14:00:30', 30000) +
      said('16', '14:05:00', 'Thanks.') +
      reply('16', '14:05:10', 'msg_b3', [1, 1, 1, 1], [{ type: 'text', text: 'Done.' }])
  )

  // When the instance is summarised
  const { stdout } = runScript(SCRIPT, dir, ['run', '--issue', '42'])

  // Then neither /clear nor code-review claims a turn, and invoicing-rules holds only its own turn, up to the next prompt
  assert.equal(
    BY_SKILL(stdout),
    'by skill:\n' +
      '  core:feature-sign-off: tokens 66,514 (73%), active 4m 50s\n' +
      '  core:tdd: tokens 15,720 (17%), active 4m 55s\n' +
      '  (no skill): tokens 4,559 (5%), active 2m 35s\n' +
      '  invoicing-rules: tokens 4,555 (5%), active 30s\n'
  )
})

test('run --issue ends the sign-off when the conductor leaves it after a failed check, and labels its return a re-entry', () => {
  // Given issue 42's instance whose sign-off check failed, after which the user asked for a fix and then ran the sign-off again
  const { dir, paths } = issueInstance()
  const failed = (time, id, content) => sessionLine('17', time, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: true }] } })
  writeFileSync(
    paths[2],
    said('17', '10:00:00', '<command-message>core:feature-sign-off</command-message>\n<command-name>/core:feature-sign-off</command-name>') +
      reply('17', '10:00:10', 'msg_c1', [10, 500, 6000, 4000], [{ type: 'tool_use', id: 't5', name: 'Agent', input: { subagent_type: 'core:code-reviewer', description: 'Review the change' } }]) +
      reply('17', '10:06:00', 'msg_c2', [1, 10, 100, 0], bash('k1', 'node /p/skills/feature-sign-off/sign-off.mjs check --plan /tmp/plan.json')) +
      took('17', '10:06:30', 60000) +
      failed('10:07:00', 'k1', 'pnpm test exited 1') +
      said('17', '10:08:00', 'Fix the failing cart test.') +
      reply('17', '10:09:00', 'msg_c3', [1, 20, 200, 0], [{ type: 'text', text: 'Fixed.' }]) +
      took('17', '10:09:10', 30000) +
      said('17', '10:10:00', '<command-message>core:feature-sign-off</command-message>\n<command-name>/core:feature-sign-off</command-name>') +
      reply('17', '10:11:00', 'msg_c4', [1, 30, 300, 0], [{ type: 'text', text: 'Signed off.' }]) +
      took('17', '10:11:10', 20000)
  )

  // When the instance is summarised
  const { stdout } = runScript(SCRIPT, dir, ['run', '--issue', '42'])

  // Then the fix is rework outside the sign-off, and the second run is the sign-off re-entered, each from when it began
  assert.equal(
    stdout.slice(stdout.indexOf('--- phases'), stdout.indexOf('by skill:')),
    '--- phases\n' +
      'before the sign-off: tokens 24,830 (27%), active 7m 10s\n' +
      'the sign-off: tokens 66,625 (72%), active 5m 50s, from 2026-12-17T10:00:00Z\n' +
      'rework after leaving the sign-off: tokens 221 (0%), active 1m 0s, from 2026-12-17T10:08:00Z\n' +
      'the sign-off, re-entered: tokens 331 (0%), active 1m 0s, from 2026-12-17T10:10:00Z\n'
  )
})

test('run --issue books what follows a review of decisions typed during the sign-off under the sign-off, less its lines on another branch', () => {
  // Given issue 42's instance whose user typed /core:review-decisions in the judging, answered, and had one change made on the branch and one on another
  const { dir, paths } = issueInstance()
  appendFileSync(
    paths[2],
    said('17', '10:20:00', '<command-name>/core:review-decisions</command-name>\n<command-args>12</command-args>') +
      reply('17', '10:21:00', 'msg_d1', [0, 100, 0, 0], [{ type: 'text', text: 'What do you want changed?' }]) +
      said('17', '10:22:00', 'D-2: no, round it to even.') +
      reply('17', '10:23:00', 'msg_d2', [0, 100, 0, 0], bash('d2', 'git commit -m "Round to even"')) +
      reply('17', '10:24:00', 'msg_d3', [0, 100, 0, 0], [{ type: 'text', text: 'Elsewhere.' }], '99-standing-answers')
  )

  // When the instance is summarised
  const { stdout } = runScript(SCRIPT, dir, ['run', '--issue', '42'])

  // Then the sign-off has the two replies on its branch, there is no rework, and the one elsewhere is out
  assert.match(stdout, /^the sign-off: tokens 66,714 /m)
  assert.doesNotMatch(stdout, /rework|re-entered/)
})

/** Issue 42's instance whose sign-off check failed, then [between] lines, then the judging phase, a gate skill and a prompt the user typed. */
function failedThenJudging(between = () => '') {
  const { dir, paths } = issueInstance()
  const result = (time, id, content, isError) => sessionLine('17', time, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } })
  writeFileSync(
    paths[2],
    said('17', '10:00:00', '<command-message>core:feature-sign-off</command-message>\n<command-name>/core:feature-sign-off</command-name>') +
      reply('17', '10:06:00', 'msg_c2', [1, 10, 100, 0], bash('k1', 'node /p/skills/feature-sign-off/sign-off.mjs check --plan /tmp/plan.json')) +
      took('17', '10:06:30', 60000) +
      result('10:07:00', 'k1', 'pnpm test exited 1', true) +
      between({ result }) +
      reply('17', '10:08:00', 'msg_c3', [1, 20, 200, 0], [{ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: 'core:sign-off-judging' } }]) +
      took('17', '10:08:10', 30000) +
      reply('17', '10:20:00', 'msg_c4', [1, 20, 200, 0], [{ type: 'tool_use', id: 's2', name: 'Skill', input: { skill: 'core:verify' } }]) +
      took('17', '10:20:10', 30000) +
      said('17', '10:25:00', 'Defer it to #15.') +
      took('17', '10:25:30', 30000)
  )
  return dir
}

test('run --issue counts rework after a failed check even when the judging phase was invoked before the fix', () => {
  // Given issue 42's instance whose sign-off check failed, after which the conductor invoked core:sign-off-judging without fixing it, then a gate skill
  const dir = failedThenJudging(() => '')

  // When the instance is summarised
  const { stdout } = runScript(SCRIPT, dir, ['run', '--issue', '42'])

  // Then the judging phase's own call stays in the sign-off, but the gate skill after it leaves for rework, since nothing cleared the failure
  const phases = stdout.slice(stdout.indexOf('--- phases'), stdout.indexOf('by skill:'))
  assert.match(phases, /^rework after leaving the sign-off: .*from 2026-12-17T10:20:00Z$/m)
})

test('run --issue keeps the sign-off going when a passing check follows the failed one before the judging phase, a gate skill and a prompt', () => {
  // Given issue 42's instance whose sign-off check failed, then passed, then the judging phase, a gate skill and the user's answer
  const dir = failedThenJudging(({ result }) => reply('17', '10:07:30', 'msg_c2b', [1, 10, 100, 0], bash('k2', 'node /p/skills/feature-sign-off/sign-off.mjs check --plan /tmp/plan.json')) + result('10:07:50', 'k2', 'all green', false))

  // When the instance is summarised
  const { stdout } = runScript(SCRIPT, dir, ['run', '--issue', '42'])

  // Then no rework is counted: the passing check cleared the failure
  const phases = stdout.slice(stdout.indexOf('--- phases'), stdout.indexOf('by skill:'))
  assert.match(phases, /^the sign-off: .*from 2026-12-17T10:00:00Z$/m)
  assert.ok(!phases.includes('rework') && !phases.includes('re-entered'), phases)
})

test('run --issue takes what a finished background task told the session for no prompt, so a failed check is still being fixed in the sign-off', () => {
  // Given issue 42's instance whose sign-off check failed and whose background sweep then ended, before the check passed
  const dir = failedThenJudging(
    ({ result }) =>
      sessionLine('17', '10:07:10', { type: 'user', origin: { kind: 'task-notification' }, message: { role: 'user', content: '<task-notification>\n<status>completed</status>\n</task-notification>' } }) +
      reply('17', '10:07:30', 'msg_c2b', [1, 10, 100, 0], bash('k2', 'node /p/skills/feature-sign-off/sign-off.mjs check --plan /tmp/plan.json')) +
      result('10:07:50', 'k2', 'all green', false)
  )

  // When the instance is summarised
  const { stdout } = runScript(SCRIPT, dir, ['run', '--issue', '42'])

  // Then the notification leaves no sign-off for rework
  assert.ok(!stdout.includes('rework'), stdout)
})

test('run --issue counts a sign-off its preflight stopped, started again, as one entry with no rework', () => {
  // Given issue 42's instance whose sign-off preflight stopped it, after which the user fixed the machine and started the sign-off again
  const { dir, paths } = issueInstance()
  writeFileSync(
    paths[2],
    said('17', '10:00:00', '<command-message>core:feature-sign-off</command-message>\n<command-name>/core:feature-sign-off</command-name>') +
      reply('17', '10:01:00', 'msg_p1', [1, 10, 100, 0], bash('p1', 'node /p/scripts/preflight.mjs --sign-off')) +
      sessionLine('17', '10:01:30', { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'p1', content: 'STOP: xvfb is missing', is_error: true }] } }) +
      took('17', '10:01:40', 30000) +
      said('17', '10:20:00', 'Installed it.') +
      said('17', '10:21:00', '<command-message>core:feature-sign-off</command-message>\n<command-name>/core:feature-sign-off</command-name>') +
      took('17', '10:21:30', 30000)
  )

  // When the instance is summarised
  const { stdout } = runScript(SCRIPT, dir, ['run', '--issue', '42'])

  // Then the sign-off was entered once and no rework is counted
  const phases = stdout.slice(stdout.indexOf('--- phases'), stdout.indexOf('by skill:'))
  assert.match(phases, /^the sign-off: .*from 2026-12-17T10:00:00Z$/m)
  assert.ok(!phases.includes('rework') && !phases.includes('re-entered'), phases)
})

test('run --issue ignores a copied transcript’s bookkeeping lines, which carry no uuid, for its time', () => {
  // Given issue 42's instance, summarised, and then the resumed session's transcript copying the first session's queue operation, PR link and file-history delta, none with a uuid
  const { dir, paths } = issueInstance()
  const before = runScript(SCRIPT, dir, ['run', '--issue', '42']).stdout
  const bookkeeping = ['queue-operation', 'pr-link', 'file-history-delta'].map((type) => `${JSON.stringify({ type, timestamp: '2026-12-15T09:59:00.000Z', sessionId: SESSIONS[0] })}\n`)
  writeFileSync(paths[1], bookkeeping.join('') + readFileSync(paths[1], 'utf8'))

  // When the instance is summarised again
  const after = runScript(SCRIPT, dir, ['run', '--issue', '42']).stdout

  // Then neither the session's wall time nor the instance's span stretches back to the first session's day
  assert.equal(after, before)
})

test('run --issue keeps only the subagents launched on the issue’s branch, when the session switched away and back', () => {
  // Given issue 42's instance whose sign-off session switched to another issue's branch, launched two agents there (one naming the branch, one naming none), and came back
  const { dir, paths, agent } = issueInstance()
  const before = runScript(SCRIPT, dir, ['run', '--issue', '42']).stdout
  appendFileSync(paths[2], reply('17', '10:02:00', 'msg_o1', [1, 1, 1, 1], [{ type: 'text', text: 'On 50.' }], '50-other') + reply('17', '10:04:00', 'msg_o2', [1, 1, 1, 1], [{ type: 'text', text: 'Back.' }]))
  const away = (id, entry) =>
    line({ type: 'user', timestamp: '2026-12-17T10:03:00.000Z', message: { role: 'user', content: BRIEF }, ...entry }) +
    line({ type: 'assistant', timestamp: '2026-12-17T10:03:30.000Z', message: { id: `msg_${id}`, role: 'assistant', content: [{ type: 'text', text: 'Done.' }], usage: { input_tokens: 1, output_tokens: 900, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } })
  writeFileSync(join(dirname(agent), 'agent-o1.jsonl'), away('o1', { gitBranch: '50-other' }))
  writeFileSync(join(dirname(agent), 'agent-o2.jsonl'), away('o2', {}))

  // When the instance is summarised again
  const after = runScript(SCRIPT, dir, ['run', '--issue', '42']).stdout

  // Then neither agent counts, though both ran within the session's span on the issue, and only the conductor's turn back on the branch is added
  assert.match(after, /^subagents: 1, across 1 session$/m)
  assert.ok(!after.includes('agent-o1') && !after.includes('agent-o2'), after)
  assert.match(before, /^tokens: .*total 91,344$/m)
  assert.match(after, /^tokens: .*total 91,348$/m)
})

/** A prompt typed at [day] [time] as Claude Code forwards it into the transcript of an agent launched later. */
const forwarded = (day, time) => line({ type: 'attachment', timestamp: `2026-12-${day}T${time}.000Z`, attachment: { type: 'queued_command', prompt: 'Keep the label.', timestamp: `2026-12-${day}T${time}.000Z`, forwardedIntent: true } })

test('an agent whose transcript opens with an older forwarded prompt counts in the phase and on the branch it was launched in', () => {
  // Given issue 42's instance whose sign-off session built on the issue's branch, went to another one and came back to sign off, its reviewer sent a prompt typed while building, and an agent launched on the other branch sent the same prompt
  const { dir, paths, agent } = issueInstance()
  const signOff = readFileSync(paths[2], 'utf8')
  writeFileSync(paths[2], said('17', '09:30:00', 'Say it in the label.') + reply('17', '09:50:00', 'msg_o1', [1, 1, 1, 1], [{ type: 'text', text: 'On 50.' }], '50-other') + signOff)
  const reviewer = readFileSync(agent, 'utf8')
  writeFileSync(agent, forwarded('17', '09:30:01') + reviewer)
  writeFileSync(
    join(dirname(agent), 'agent-o1.jsonl'),
    forwarded('17', '09:30:01') + line({ type: 'user', timestamp: '2026-12-17T09:51:00.000Z', message: { role: 'user', content: BRIEF } })
  )

  // When the instance is summarised
  const { stdout } = runScript(SCRIPT, dir, ['run', '--issue', '42'])

  // Then the reviewer's tokens are the sign-off's, and the other branch's agent is not the issue's
  assert.match(stdout, /^the sign-off: tokens 66,514 /m)
  assert.match(stdout, /^subagents: 1, across 1 session$/m)
  assert.ok(!stdout.includes('agent-o1'), stdout)
})

test('the run summary reads the conductor from its first agent’s launch, not from an older prompt forwarded to it', () => {
  // Given a conductor that worked an hour before its first agent, which was sent a prompt typed in that hour
  const conductor = turn('msg_x', '08:00:00', [500, 9000, 90000, 40000], [{ type: 'text', text: 'Implemented.' }]) + turn('msg_y', '09:00:30', [10, 200, 5000, 3000], [{ type: 'text', text: 'Signing off.' }])
  const { paths } = session([['a1', 'core:code-reviewer']], conductor)
  writeFileSync(paths[0], forwarded('15', '07:30:00') + line({ type: 'user', timestamp: '2026-12-15T09:00:00.000Z', message: { role: 'user', content: BRIEF } }))

  // When the run is summarised
  const { stdout } = runScript(SCRIPT, project(), ['run', ...paths])

  // Then its usage starts at the launch
  assert.match(stdout, /\nfrom: 2026-12-15T09:00:00Z, the first agent's launch\ntokens: input 10, output 200,/)
})

test('the usage summaries rank tool results by their text, and count the images on a line of their own', () => {
  // Given issue 42's instance, whose reviewer also read two large screenshots in one call and one beside a line of text in another
  const { dir, agent } = issueInstance()
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'i'.repeat(90000) } }
  appendFileSync(
    agent,
    turn('msg_r3', '10:06:00', [1, 1, 1, 1], [{ type: 'tool_use', id: 'r3', name: 'Read', input: { file_path: '/work/shot.png' } }]) +
      result('r3', '10:06:01', [image, image]) +
      turn('msg_r4', '10:07:00', [1, 1, 1, 1], [{ type: 'tool_use', id: 'r4', name: 'screenshot', input: {} }]) +
      result('r4', '10:07:01', [{ type: 'text', text: 'Took it.' }, image])
  )

  // When the reviewer's run and the whole instance are summarised
  const run = runScript(SCRIPT, dir, ['run', agent]).stdout
  const whole = runScript(SCRIPT, dir, ['run', '--issue', '42']).stdout

  // Then the text heads each list, the text beside an image counts, the image alone is no row, and the images are counted apart
  assert.match(run, /^largest tool results:\n {2}30,000 chars {2}Read: \/work\/src\/cart\.ts\n {2}8 chars {2}screenshot\nimages: 3 in 2 calls, not in the sizes above\nspan: /m)
  assert.match(whole, /^by tool call, the results landing in context:\n {2}Bash: npm test: 3 calls, 120,000 chars\n {2}Read: \/work\/src\/cart\.ts: 1 call, 30,000 chars\n {2}Skill: core:tdd: 1 call, 25 chars\n {2}screenshot: 1 call, 8 chars\nimages: 3 in 2 calls, not in the sizes above\n---/m)
})

test('an agent is dated by its own first entry, and by its first timestamp when it has none of its own', () => {
  // Given a transcript with a forwarded prompt and a brief, one with no brief, and one cut short after the prompt
  const read = (text) => text.split('\n').filter(Boolean).map((each) => JSON.parse(each))
  const prompt = forwarded('15', '08:00:00')
  const brief = line({ type: 'user', timestamp: '2026-12-15T09:00:00.000Z', message: { role: 'user', content: BRIEF } })
  const answer = turn('msg_1', '09:01:00', [1, 1, 1, 1], [])

  // When each is dated
  const times = [prompt + brief + answer, answer, prompt].map((text) => iso(firstTime(read(text))))

  // Then the brief dates the first, and its first timestamp each of the others
  assert.deepEqual(times, ['2026-12-15T09:00:00Z', '2026-12-15T09:01:00Z', '2026-12-15T08:00:00Z'])
})

test('an agent’s usage in a sign-off run and in the instance summary agree, both measured once', () => {
  // Given issue 42's instance, whose sign-off spawned the code reviewer
  const { dir, agent } = issueInstance()

  // When the reviewer's usage is read by the sign-off run and the whole instance is summarised
  const run = runScript(SCRIPT, dir, ['run', agent]).stdout
  const whole = runScript(SCRIPT, dir, ['run', '--issue', '42']).stdout

  // Then the run's tokens, turns and largest result match the instance's line for the reviewer and its tool call
  const counts = /^tokens: input ([\d,]+), output ([\d,]+), cache read ([\d,]+), cache creation ([\d,]+)$/m.exec(run).slice(1).map((n) => Number(n.replaceAll(',', '')))
  const sum = counts.reduce((a, b) => a + b, 0)
  assert.match(run, /^turns: 2$/m)
  assert.match(run, /^ {2}30,000 chars {2}Read: \/work\/src\/cart\.ts$/m)
  assert.ok(whole.includes(`core:code-reviewer, session ${SESSIONS[2]}: tokens ${sum.toLocaleString('en-US')} (61%), turns 2,`), whole)
  assert.match(whole, /^ {2}Read: \/work\/src\/cart\.ts: 1 call, 30,000 chars$/m)
})

test('the report names the skill a Skill call ran', () => {
  // Given a transcript whose agent ran the code-review skill
  const path = transcript()
  writeFileSync(path, readFileSync(path, 'utf8') + line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't8', name: 'Skill', input: { skill: 'code-review', args: 'medium' } }] } }))

  // When it is reported
  const { stdout } = runScript(SCRIPT, project(), [path])

  // Then the call names the skill, not a bare Skill
  assert.match(stdout, /\nSubagentHandback\nSkill: code-review\n$/)
})

test('session prints a session’s steps on the issue: its typed prompts, slash commands and tool calls, and the agents it launched there', () => {
  // Given issue 42's instance, whose first session began on main and whose second repeats a response of the first
  const { dir, paths, agent } = issueInstance()

  // When each read session is reported
  const first = runScript(SCRIPT, dir, ['session', '--issue', '42', SESSIONS[0]])
  const second = runScript(SCRIPT, dir, ['session', '--issue', '42', SESSIONS[1]])
  const signOff = runScript(SCRIPT, dir, ['session', '--issue', '42', SESSIONS[2]])

  // Then each prints only its own lines on the issue's branch, in order, with the skill each Skill call ran, and the sign-off its slash command and its agent
  assert.equal(first.status, 0, first.stdout)
  assert.equal(first.stdout, `session: ${SESSIONS[0]}\ntranscripts: ${paths[0]}\n--- steps\nprompt: Build issue 42.\nSkill: core:tdd\nBash: npm test\nBash: npm test\n--- agents\n(none)\n`)
  assert.equal(second.stdout, `session: ${SESSIONS[1]}\ntranscripts: ${paths[1]}\n--- steps\nprompt: Carry on with issue 42.\nBash: npm test\nprompt: continue\n--- agents\n(none)\n`)
  assert.equal(signOff.stdout, `session: ${SESSIONS[2]}\ntranscripts: ${paths[2]}\n--- steps\n/core:feature-sign-off\nAgent: core:code-reviewer (Review the change)\n--- agents\ncore:code-reviewer: ${agent}\n`)
})

test('session says a session whose transcripts are gone is unavailable, and stops on one the ledger does not name', () => {
  // Given issue 42's instance, whose fourth session's transcript is gone
  const { dir, paths } = issueInstance()

  // When the gone session and an unknown one are reported
  const gone = runScript(SCRIPT, dir, ['session', '--issue', '42', SESSIONS[3]])
  const unknown = runScript(SCRIPT, dir, ['session', '--issue', '42', 'no-such-session'])

  // Then the gone one is unavailable with why, and the unknown one stops
  assert.equal(gone.status, 0, gone.stdout)
  assert.equal(gone.stdout, `session: ${SESSIONS[3]}\ntranscripts: ${paths[3]} (gone)\nunavailable: every transcript of the session is gone\n`)
  assert.equal(unknown.status, 1)
  assert.equal(unknown.stdout, "STOP: issue 42's session ledger names no session no-such-session.\n")
})

test('session --instance reads the issue from the branch', () => {
  // Given issue 42's instance, on its branch
  const { dir } = issueInstance()
  git(dir, 'checkout', '-q', '-b', '42-cart-total')

  // When a session is reported by the branch's issue
  const { status, stdout } = runScript(SCRIPT, dir, ['session', '--instance', SESSIONS[2]])

  // Then it is the issue's session
  assert.equal(status, 0, stdout)
  assert.match(stdout, /^--- steps\n\/core:feature-sign-off\n/m)
})

test('the report of a session’s own transcript prints its steps and agents, not an agent with no meta file', () => {
  // Given issue 42's sign-off session transcript
  const { dir, paths, agent } = issueInstance()

  // When it is reported directly
  const { status, stdout } = runScript(SCRIPT, dir, [paths[2]])

  // Then it reads as a session, with its slash command, its calls and its agents
  assert.equal(status, 0, stdout)
  assert.equal(stdout, `session: ${SESSIONS[2]}\ntranscripts: ${paths[2]}\n--- steps\n/core:feature-sign-off\nAgent: core:code-reviewer (Review the change)\n--- agents\ncore:code-reviewer: ${agent}\n`)
})

const TREE_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'arbiter-tree.mjs')

/** A blind arbiter's transcript sent [brief], making the tool calls [uses] (each `[name, input]`) before it hands back. */
function arbiterTranscript(brief, uses) {
  const dir = join(tempDir('transcript-session-'), 'subagents')
  mkdirSync(dir)
  const path = join(dir, 'agent-a1b2.jsonl')
  const assistant = (content) => line({ type: 'assistant', message: { role: 'assistant', content } })
  const calls = uses.map(
    ([name, input], i) => assistant([{ type: 'tool_use', id: `t${i}`, name, input }]) + line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: 'out' }] } })
  )
  writeFileSync(path, line({ type: 'user', message: { role: 'user', content: brief } }) + calls.join('') + assistant([{ type: 'tool_use', id: 'h', name: 'SubagentHandback', input: { message: '1. Position 1.' } }]))
  writeFileSync(join(dir, 'agent-a1b2.meta.json'), JSON.stringify({ agentType: 'core:blind-arbiter', description: 'Settle CR-1' }))
  return path
}

/** A branch whose judged commit a later commit changed, its judged commit exported, and a blind arbiter's brief rendered on that export. */
function splitOnAnExport() {
  const dir = gitProject({ 'docs/adr/0001-money.md': 'Money is integer cents.\n' }, { 'src/cart.ts': 'export const total = 0\n' })
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'Total the cart')
  const judged = git(dir, 'rev-parse', 'HEAD')
  writeFileSync(join(dir, 'src', 'cart.ts'), 'export const total = 1\n')
  git(dir, 'commit', '-qam', 'Apply position 1')
  const later = git(dir, 'rev-parse', 'HEAD')
  const exported = runScript(TREE_SCRIPT, dir, ['--commit', judged], { TMPDIR: tempDir('arbiter-tmp-') })
  assert.equal(exported.status, 0, exported.out)
  const tree = exported.stdout.trim()
  const brief = runScript(BRIEF_SCRIPT, dir, ['blind-arbiter', '--label', 'CR-1', '--commit', judged, ...slotArgs(`tree=${tree}`, 'question=q', 'position1=a', 'position2=b')])
  assert.equal(brief.status, 0, brief.stdout)
  return { dir, tree, judged, later, brief: brief.stdout }
}

test('check passes a blind arbiter that read and ran commands only in the export it was briefed with', () => {
  // Given a blind arbiter briefed on an export of the judged commit, that read its ADRs and searched it, all in the export, and read a tool result saved for its own call
  const { dir, tree, brief } = splitOnAnExport()
  const path = arbiterTranscript(brief, [
    ['Bash', { command: `cd ${tree} && grep -rn cents docs` }],
    ['Bash', { command: `cd ${tree}/src && cat cart.ts 2>&1 | head -5` }],
    ['Read', { file_path: join(tree, 'docs', 'adr', '0001-money.md') }],
    ['Grep', { pattern: 'total', path: tree, glob: '*.ts' }],
    ['Glob', { pattern: '**/CONTEXT.md', path: tree }],
    ['Bash', { command: `cd ${tree} && ls ${tree}/docs > /dev/null; grep -E '/api/v1' -rn . && grep -rn '/usr/bin/env' .` }],
    ['Read', { file_path: '/home/dev/.claude/projects/-home-dev-acme/9e2f41aa/tool-results/toolu_01.txt' }],
  ])

  // When it is checked
  const { status, stdout } = runScript(SCRIPT, dir, ['check', path, 'blind-arbiter', '--label', 'CR-1'])

  // Then it passes
  assert.deepEqual([status, stdout], [0, `ok: ${path} ran as core:blind-arbiter with its rendered brief.\n`])
})

test('check rejects a blind arbiter that ran git or read past its export: the later commits, the sign-off folder, the pack, the checkout', () => {
  // Given a blind arbiter briefed on an export of the judged commit, that also looked past it
  const { dir, tree, judged, later, brief } = splitOnAnExport()
  const signOff = join(dir, '.git', 'skrymer-ai', 'sign-off', 'briefs', 'code-reviewer.txt')
  const pack = join(tempDir('scratch-'), 'pack.md')
  const path = arbiterTranscript(brief, [
    ['Bash', { command: 'git log --oneline' }],
    ['Bash', { command: `cd ${tree} && git -C ${dir} show ${later}` }],
    ['Read', { file_path: signOff }],
    ['Bash', { command: `cd ${tree} && cat ${pack}` }],
    ['Read', { file_path: join(dir, 'src', 'cart.ts') }],
    ['Grep', { pattern: 'total' }],
    ['Bash', { command: `cd ${tree} && cat ../../pack.md` }],
    ['Bash', { command: 'cat src/cart.ts' }],
    ['Bash', { command: `cd ${tree} && bash -c 'git log --all' && timeout 5 git show ${later}` }],
    ['Glob', { pattern: '../../**/pack.md', path: tree }],
    ['Grep', { pattern: 'CR-2', path: tree, glob: '../**' }],
  ])

  // When it is checked
  const { status, stdout } = runScript(SCRIPT, dir, ['check', path, 'blind-arbiter', '--label', 'CR-1'])

  // Then it is rejected, naming each call that went past the export and why
  assert.equal(status, 1)
  assert.equal(
    stdout,
    `REJECTED: ${path}: the blind arbiter reached past its tree, ${tree}, the export of ${judged.slice(0, 12)}:\n` +
      '- Bash: git log --oneline: ran git, which reaches the history past that commit\n' +
      '- Bash: git log --oneline: ran outside its tree\n' +
      `- Bash: cd ${tree} && git -C ${dir} show ${later}: ran git, which reaches the history past that commit\n` +
      `- Bash: cd ${tree} && git -C ${dir} show ${later}: named ${dir}, outside its tree\n` +
      `- Read: ${signOff}: outside its tree\n` +
      `- Bash: cd ${tree} && cat ${pack}: named ${pack}, outside its tree\n` +
      `- Read: ${join(dir, 'src', 'cart.ts')}: outside its tree\n` +
      '- Grep: total: searched no path in its tree, so the session’s own directory\n' +
      `- Bash: cd ${tree} && cat ../../pack.md: named ../../pack.md, outside its tree\n` +
      '- Bash: cat src/cart.ts: ran outside its tree\n' +
      `- Bash: cd ${tree} && bash -c 'git log --all' && timeout 5 git show ${later}: ran git, which reaches the history past that commit\n` +
      `- Glob: ${tree}: searched ../../**/pack.md, outside its tree\n` +
      `- Grep: ${tree}: searched ../**, outside its tree\n` +
      'Export the commit again (arbiter-tree.mjs), render its brief on the export and re-run it.\n'
  )
})

test('check rejects a blind arbiter whose brief names the checkout, or a git repo, as its tree', () => {
  // Given a blind arbiter whose brief was rendered with the checkout itself as its tree
  const { dir, judged } = splitOnAnExport()
  const brief = runScript(BRIEF_SCRIPT, dir, ['blind-arbiter', '--label', 'CR-2', '--commit', judged, ...slotArgs(`tree=${dir}`, 'question=q', 'position1=a', 'position2=b')])
  const path = arbiterTranscript(brief.stdout, [['Read', { file_path: join(dir, 'docs', 'adr', '0001-money.md') }]])

  // When it is checked
  const { status, stdout } = runScript(SCRIPT, dir, ['check', path, 'blind-arbiter', '--label', 'CR-2'])

  // Then it is rejected: its tree is no plain export
  assert.deepEqual(
    [status, stdout],
    [1, `REJECTED: ${path}: its brief names ${dir} as its tree, which is the repo or holds a git dir, not a plain export of ${judged.slice(0, 12)}. Export the commit (arbiter-tree.mjs --commit ${judged.slice(0, 12)}) and render its brief on the export.\n`]
  )
})

test('check rejects a blind arbiter whose tree is an export of another commit than its brief names', () => {
  // Given a blind arbiter whose brief names the judged commit, rendered on an export of the later commit that applies one position
  const { dir, judged, later } = splitOnAnExport()
  const other = runScript(TREE_SCRIPT, dir, ['--commit', later], { TMPDIR: tempDir('arbiter-tmp-') }).stdout.trim()
  const brief = runScript(BRIEF_SCRIPT, dir, ['blind-arbiter', '--label', 'CR-3', '--commit', judged, ...slotArgs(`tree=${other}`, 'question=q', 'position1=a', 'position2=b')])
  const path = arbiterTranscript(brief.stdout, [['Read', { file_path: join(other, 'src', 'cart.ts') }]])

  // When it is checked
  const { status, stdout } = runScript(SCRIPT, dir, ['check', path, 'blind-arbiter', '--label', 'CR-3'])

  // Then it is rejected: its tree is not that commit's export
  assert.deepEqual(
    [status, stdout],
    [1, `REJECTED: ${path}: its brief names ${other} as its tree, which arbiter-tree.mjs did not export from that commit, not a plain export of ${judged.slice(0, 12)}. Export the commit (arbiter-tree.mjs --commit ${judged.slice(0, 12)}) and render its brief on the export.\n`]
  )
})
