import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, gitProject, runScript } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'transcript.mjs')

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
      [1, `REJECTED: ${general}: launched as general-purpose, not as core:adversary. Re-run it as core:adversary.\n`],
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
    '# Pack\n\n## Sources\n\n| agent | transcript | findings |\n| --- | --- | --- |\n| code-reviewer | a1.jsonl | 3 |\n| adversary | a2.jsonl | 0 |\n| code-reviewer-2 | a3.jsonl | 2 |\n\n## Resolutions\n\n| id | agent | finding | remedy | resolution |\n| --- | --- | --- | --- | --- |\n'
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
  const triager = runScript(BRIEF_SCRIPT, dir, ['mutant-triager', '--label', 'react-web', ...slotArgs('survivors=s.tsv', 'report=r.json', 'log=s.log', 'notes=n.md', 'standing=none')])
  const tester = runScript(BRIEF_SCRIPT, dir, ['break-it-tester', ...slotArgs('what=w', 'issue=none', 'stack=s', 'verify=v', 'app=a', 'targets=t', 'driving=d', 'heuristics=h', 'inputs=i', 'claims=none')])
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
