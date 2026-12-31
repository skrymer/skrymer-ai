import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, chmodSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, runScript, writeFiles } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'
import { GATES } from './config.mjs'
import { AGENT_STEP, RANK, SKILL_STEP } from './conformance.mjs'
import { eventsFile, readEvents } from './events.mjs'
import { BRANCH_RULE } from './session-ledger.mjs'
import { savePlan, saveRound } from './sign-off-state.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SCRIPT = join(HERE, 'transcript.mjs')
const VERIFY = join(HERE, 'verify-result.mjs')

const SESSION = '5e551011-0000-4000-8000-000000000031'
const BRANCH = '42-cart-total'
const ISSUE = '## Acceptance criteria\n\n- [ ] The cart total starts at 1\n- [ ] An empty cart says so\n'
/** The judges the sign-off launched, each by its brief's name and agent, at its time. */
const JUDGES = [
  { name: 'code-reviewer', agent: 'code-reviewer', time: '10:05:10' },
  { name: 'adversary', agent: 'adversary', time: '10:05:11' },
  { name: 'acceptance-ledger', agent: 'acceptance-ledger', time: '10:05:12' },
  { name: 'resolutions', agent: 'resolutions', time: '10:20:10' },
]

const brief = (agent) => `Repo: /work/acme (the main checkout; stay in it).\nBrief for ${agent}: the cart total starts at 1.\n`
const sha = (text) => createHash('sha256').update(text.replace(/\n+$/, '')).digest('hex')
/** What Claude Code answers a tool call the user rejected at the permission prompt. */
const REJECTED = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed."
const at = (time) => `2026-12-17T${time}.000Z`

/** A line of the conductor's transcript at [time], on the issue's branch, with a uuid as Claude Code gives each line. */
const sessionLine = (time, entry) => {
  const line = { isSidechain: false, gitBranch: BRANCH, sessionId: SESSION, timestamp: at(time), ...entry }
  return `${JSON.stringify({ uuid: createHash('sha1').update(JSON.stringify(line)).digest('hex'), ...line })}\n`
}
const call = (time, id, name, input) => sessionLine(time, { type: 'assistant', message: { id: `msg_${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } })
const answered = (time, id, content, error = false) => sessionLine(time, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...(error && { is_error: true }) }] } })
const typed = (time, content) => sessionLine(time, { type: 'user', message: { role: 'user', content } })

/** A stub `gh` printing [ISSUE] as issue 42's body, as `verify-result.mjs check` reads it. */
const GH = `#!/usr/bin/env node
const args = process.argv.slice(2)
if (args.slice(0, 3).join(' ') !== 'issue view 42') { console.error('GraphQL: Could not resolve to an issue'); process.exit(1) }
process.stdout.write(${JSON.stringify(ISSUE)})
`

/**
 * Issue 42's workflow instance as core's hooks, scripts and Claude Code leave it, one session that
 * built the change under TDD and then signed off in core's order: the preflight, the plan
 * (simplify, code-review and verify selected), simplify, the judging phase skill, the test weakening check, the judging message (code reviewer,
 * adversary, acceptance ledger), the resolutions pass, verify's walk-through, which recorded
 * every AC at both targets, and the close phase skill. Each judge was sent the brief rendered for it, each Write and Edit
 * of a gated file was judged by the TDD and skill gates, and the only Bash command ran the tests.
 * Each option makes one step deviate, but [forwarded], when the user typed a prompt that Claude Code
 * forwards to the top of every agent's transcript.
 */
function instance({ simplifyAt = '10:01:00', adversaryBrief, skipRow = false, bashWrite = false, ungatedEdit = false, without = [], judges = JUDGES.filter(({ name }) => !without.includes(name)), size, fixed, fixedAt = '10:20:00', grown, extra = [], gates = ['simplify', 'code-review', 'verify'], preflight = '10:00:05', weakening = '10:04:00', failedEdit = false, worktreeBash = false, walked = true, audit, forwarded, judgingAt = '10:03:00', closeAt = '10:32:00' } = {}) {
  const dir = realpathSync(tempDir('conform-project-'))
  writeFiles(dir, {
    '.claude/skrymer-ai.config.mjs': "export default { stacks: { 'web-e2e': { roots: ['web'] } }, tdd: { files: ['web/src/**'] }, skills: { files: [{ id: 'cart', path: '^web/src/', skills: ['cart-rules'], why: 'The cart follows its rules.' }] } }\n",
    'web/src/cart.ts': 'export const total = 1\n',
    '.gitignore': 'bin/\nshot.png\n',
    'shot.png': 'png',
    'bin/gh': GH,
  })
  chmodSync(join(dir, 'bin', 'gh'), 0o755)
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'base')
  git(dir, 'switch', '-qc', BRANCH)
  const env = { PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}` }
  const verify = (...args) => assert.equal(runScript(VERIFY, dir, args, env).status, 0)
  if (walked) {
    verify('head', '42')
    for (const [ac, target] of [['AC-42.1', 'desktop'], ['AC-42.1', 'phone'], ['AC-42.2', 'desktop'], ['AC-42.2', 'phone']]) {
      if (!(skipRow && ac === 'AC-42.2' && target === 'phone')) verify('record', ac, target, 'pass', '--screenshot', 'shot.png')
    }
  }
  const worktree = join(dir, '.claude', 'worktrees', 'x')
  if (worktreeBash) git(dir, 'worktree', 'add', '-q', '-b', `${BRANCH}-x`, worktree)

  // Each agent launched: its brief's name, its type, when it started, the brief it was sent, whether its brief was rendered and whether it handed back.
  const agents = [...judges, ...extra].map((judge) => ({
    type: `core:${judge.agent}`,
    sent: judge.name === 'adversary' && adversaryBrief !== undefined ? adversaryBrief : brief(judge.name),
    rendered: true,
    handback: true,
    ...judge,
  }))
  const root = tempDir('conform-sessions-')
  const conductor = join(root, `${SESSION}.jsonl`)
  const cart = join(dir, 'web', 'src', 'cart.ts')
  const spec = join(dir, 'web', 'src', 'cart.test.ts')
  const guard = 'Project convention: web/src/cart.ts is TDD-gated, and Probity judges only Write and Edit, so write it with Edit/Write, not a shell command.'
  writeFileSync(
    conductor,
    typed('09:00:00', 'Build issue 42.') +
      call('09:01:00', 'w1', 'Write', { file_path: spec, content: 'test' }) +
      answered('09:01:03', 'w1', 'File created') +
      call('09:05:00', 'w2', 'Edit', { file_path: cart, old_string: '0', new_string: '1' }) +
      answered('09:05:04', 'w2', 'File edited') +
      call('09:06:00', 'b1', 'Bash', { command: 'npm test' }) +
      answered('09:06:30', 'b1', 'pass') +
      (bashWrite ? call('09:07:00', 'b2', 'Bash', { command: "cat > web/src/cart.ts <<'EOF'\nexport const total = 2\nEOF" }) + answered('09:07:01', 'b2', ...({ refused: [guard, true], rejected: [REJECTED, true] }[bashWrite] ?? [''])) : '') +
      (failedEdit ? call('09:08:00', 'w3', 'Edit', { file_path: cart, old_string: 'nope', new_string: '2' }) + answered('09:08:01', 'w3', '<tool_use_error>String to replace not found in file.</tool_use_error>', true) : '') +
      (worktreeBash ? sessionLine('09:09:00', { cwd: worktree, type: 'assistant', message: { id: 'msg_b3', role: 'assistant', content: [{ type: 'tool_use', id: 'b3', name: 'Bash', input: { command: "sed -i 's/1/2/' web/src/cart.ts" } }] } }) + answered('09:09:01', 'b3', '') : '') +
      typed('10:00:00', '<command-message>core:feature-sign-off</command-message>\n<command-name>/core:feature-sign-off</command-name>') +
      call(simplifyAt, 's1', 'Skill', { skill: 'simplify' }) +
      answered(simplifyAt, 's1', 'Launching skill: simplify') +
      (judgingAt ? call(judgingAt, 'p1', 'Skill', { skill: 'core:sign-off-judging' }) + answered(judgingAt, 'p1', 'Launching skill: core:sign-off-judging') : '') +
      agents.map(({ name, type, time, sent }) => call(time, `a-${name}`, 'Agent', { subagent_type: type, description: name, prompt: sent })).join('') +
      (walked ? call('10:05:30', 'v1', 'Skill', { skill: 'web-e2e:verify' }) + answered('10:05:30', 'v1', 'Launching skill: web-e2e:verify') : '') +
      (closeAt ? call(closeAt, 'p2', 'Skill', { skill: 'core:sign-off-close' }) + answered(closeAt, 'p2', 'Launching skill: core:sign-off-close') : '')
  )
  const subagents = join(root, SESSION, 'subagents')
  mkdirSync(subagents, { recursive: true })
  const paths = {}
  for (const { name, type, time, sent, handback, empty, parent } of agents) {
    paths[name] = join(subagents, `agent-${name}.jsonl`)
    const line = (entry) => `${JSON.stringify({ isSidechain: true, agentId: name, gitBranch: BRANCH, timestamp: at(time), ...entry })}\n`
    writeFileSync(
      paths[name],
      empty ? '' : (forwarded ? line({ type: 'attachment', timestamp: at(forwarded), attachment: { type: 'queued_command', prompt: 'Keep the label.', timestamp: at(forwarded), forwardedIntent: true } }) : '') +
        line({ type: 'user', message: { role: 'user', content: sent } }) +
        (handback ? line({ type: 'assistant', message: { id: `msg_${name}`, role: 'assistant', content: [{ type: 'tool_use', id: `h-${name}`, name: 'SubagentHandback', input: { message: name === 'resolutions' ? '| CR-1 | UPHELD | read |\n| TW-1 | UPHELD | read |' : 'No findings.' } }] } }) : '')
    )
    writeFileSync(join(subagents, `agent-${name}.meta.json`), JSON.stringify({ agentType: type, ...(parent && { parentAgentId: parent }) }))
  }

  const skrymer = join(dir, '.git', 'skrymer-ai')
  const rendered = agents.filter((agent) => agent.rendered)
  writeFiles(skrymer, {
    'sessions/42.tsv': `2026-12-17T09:00:00Z\tstart\tstartup\t${SESSION}\t${BRANCH}\t${conductor}\n`,
    ...Object.fromEntries(rendered.map(({ name }) => [`sign-off/briefs/${name}.txt`, brief(name)])),
  })
  const event = (time, type, fields) => JSON.stringify({ at: `2026-12-17T${time}Z`, session: SESSION, issue: '42', branch: BRANCH, by: type, type, ...fields })
  const judged = (time, file) => [event(time, 'gate', { by: 'tdd-gate', gate: 'tdd-gate', decision: 'allow', file, ms: 900 }), event(time, 'gate', { by: 'skill-gate', gate: 'skill-gate', decision: 'allow', file, ms: 10 })]
  writeFiles(skrymer, {
    'events/42.jsonl': `${[
      ...judged('09:01:02', spec),
      ...(ungatedEdit ? [] : judged('09:05:03', cart)),
      ...(preflight ? [event(preflight, 'preflight', { mode: 'sign-off', outcome: 'ready', lacking: [], checks: 3, ms: 400 })] : []),
      event('10:00:10', 'sign-off-plan', { by: 'sign-off', gates, audit, ...(size && { size }) }),
      ...(grown ? [event(grown, 'sign-off-plan', { by: 'sign-off', gates, audit, size: 'full', grown: true })] : []),
      ...(fixed ? [event(fixedAt, 'findings', { rows: [{ id: 'CR-1', agent: 'code-reviewer', outcome: fixed }] })] : []),
      ...(weakening ? [event(weakening, 'test-weakening', { files: 1, findings: 0 })] : []),
      ...rendered.map(({ name, agent, time }) => event(time, 'brief', { agent, name, sha256: sha(brief(name)) })),
    ].join('\n')}\n`,
  })
  return { dir, conductor, paths }
}

/** Runs the conformance check of issue 42 in [dir], with the stub `gh` first on the PATH. */
const conform = (dir, ...args) => runScript(SCRIPT, dir, ['conform', '--issue', '42', ...args], { PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}` })
const deviations = (stdout) => stdout.slice(stdout.indexOf('--- deviations'))

/** The Sources rows of what every sign-off runs, each with nothing found or rejected, given the transcripts' [paths]. */
const alwaysRun = (paths) => ['test-weakening', 'adversary', 'acceptance-ledger', 'resolutions'].map((agent) => `| ${agent} | ${paths[agent] ?? paths.adversary} | 0 |\n`).join('')

test('conform finds no deviation in an instance that followed every step’s text', () => {
  // Given issue 42's instance, built under the gates and signed off in core's order with rendered briefs
  const { dir, conductor } = instance()

  // When its conformance is checked
  const { status, stdout } = conform(dir)

  // Then every mechanical rule was checked and none was broken, with each session's transcript named for the auditor to read
  assert.equal(status, 0, stdout)
  assert.equal(
    stdout,
    '--- conformance: issue 42\n' +
      `ledger: ${join(dir, '.git', 'skrymer-ai', 'sessions', '42.tsv')}\n` +
      'sessions: 1 read, 0 unavailable\n' +
      `  ${SESSION}: ${conductor}\n` +
      'sign-off: started 2026-12-17T10:00:00Z, gates selected: simplify, code-review, verify\n' +
      '--- checked\n' +
      "order and presence: preflight, plan, simplify, sign-off-judging, test-weakening, code-review, adversary, acceptance-ledger, verify, resolutions, sign-off-close, in core's order\n" +
      '  pending: conformance, retro, which run after this check\n' +
      'briefs and agent types: 4 judges, each launched as its definition with its rendered brief\n' +
      'required artifacts: the ledger; the verify results (2 ACs, every one with a result.); the pack not checked (no --pack given); the retro pending\n' +
      'skills before edits: 2 writes to gated files, each judged by its gates; 1 Bash command, none writing a gated file\n' +
      'who recorded the verify results: 0 by the conductor itself\n' +
      '--- deviations: none\n'
  )
})

test('conform reports a gate that ran out of core’s order, with where each step ran', () => {
  // Given an instance whose simplify ran after the judging message had launched
  const { dir, conductor, paths } = instance({ simplifyAt: '10:10:00' })

  // When its conformance is checked
  const { status, stdout } = conform(dir)

  // Then the judging phase, the test weakening check and each judge launched before simplify are named, with their evidence and simplify's call
  assert.equal(status, 0, stdout)
  const log = join(dir, '.git', 'skrymer-ai', 'events', '42.jsonl')
  assert.equal(
    deviations(stdout),
    '--- deviations: 6\n' +
      `1. order: sign-off-judging ran at 2026-12-17T10:03:00Z, before simplify at 2026-12-17T10:10:00Z, which core runs first\n   evidence: Skill core:sign-off-judging (tool call p1) in ${conductor}\n   evidence: Skill simplify (tool call s1) in ${conductor}\n` +
      `2. order: test-weakening ran at 2026-12-17T10:04:00Z, before simplify at 2026-12-17T10:10:00Z, which core runs first\n   evidence: the test-weakening event at 2026-12-17T10:04:00Z in ${log}\n   evidence: Skill simplify (tool call s1) in ${conductor}\n` +
      `3. order: code-review ran at 2026-12-17T10:05:10Z, before simplify at 2026-12-17T10:10:00Z, which core runs first\n   evidence: ${paths['code-reviewer']}\n   evidence: Skill simplify (tool call s1) in ${conductor}\n` +
      `4. order: adversary ran at 2026-12-17T10:05:11Z, before simplify at 2026-12-17T10:10:00Z, which core runs first\n   evidence: ${paths.adversary}\n   evidence: Skill simplify (tool call s1) in ${conductor}\n` +
      `5. order: acceptance-ledger ran at 2026-12-17T10:05:12Z, before simplify at 2026-12-17T10:10:00Z, which core runs first\n   evidence: ${paths['acceptance-ledger']}\n   evidence: Skill simplify (tool call s1) in ${conductor}\n` +
      `6. order: verify ran at 2026-12-17T10:05:30Z, before simplify at 2026-12-17T10:10:00Z, which core runs first\n   evidence: Skill web-e2e:verify (tool call v1) in ${conductor}\n   evidence: Skill simplify (tool call s1) in ${conductor}\n`
  )
})

test('conform dates an agent by its brief, not by an older prompt forwarded into its transcript', () => {
  // Given a prompt typed as the sign-off began, forwarded into every judge's transcript, in an instance in core's order and in one whose resolutions pass was launched before the judging phase
  const inOrder = instance({ forwarded: '10:00:20' })
  const early = instance({ forwarded: '10:00:20', judges: JUDGES.map((judge) => (judge.name === 'resolutions' ? { ...judge, time: '10:02:00' } : judge)) })

  // When the conformance of each is checked
  const [kept, broken] = [inOrder, early].map(({ dir }) => deviations(conform(dir).stdout))

  // Then the first has no deviation, and the second's early agent is still one, at the time it was launched
  assert.equal(kept, '--- deviations: none\n')
  assert.match(broken, /^1\. order: resolutions ran at 2026-12-17T10:02:00Z, before sign-off-judging at 2026-12-17T10:03:00Z, which core runs first$/m)
  assert.doesNotMatch(broken, /(?:code-review|adversary|acceptance-ledger) ran at/)
})

test('conform reports a sign-off whose test weakening check never ran, or ran after the judges', () => {
  // Given one instance with no test weakening run, and one that ran it after the judging message launched
  const never = instance({ weakening: null })
  const late = instance({ weakening: '10:06:00' })

  // When each one's conformance is checked
  const missing = conform(never.dir).stdout
  const after = conform(late.dir).stdout

  // Then the first names the check as never run, and the second names each judge launched before it
  assert.match(deviations(missing), /^--- deviations: 1\n1\. presence: test-weakening runs in every sign-off, and never ran\n/)
  const log = join(late.dir, '.git', 'skrymer-ai', 'events', '42.jsonl')
  assert.equal(
    deviations(after),
    '--- deviations: 4\n' +
      `1. order: code-review ran at 2026-12-17T10:05:10Z, before test-weakening at 2026-12-17T10:06:00Z, which core runs first\n   evidence: ${late.paths['code-reviewer']}\n   evidence: the test-weakening event at 2026-12-17T10:06:00Z in ${log}\n` +
      `2. order: adversary ran at 2026-12-17T10:05:11Z, before test-weakening at 2026-12-17T10:06:00Z, which core runs first\n   evidence: ${late.paths.adversary}\n   evidence: the test-weakening event at 2026-12-17T10:06:00Z in ${log}\n` +
      `3. order: acceptance-ledger ran at 2026-12-17T10:05:12Z, before test-weakening at 2026-12-17T10:06:00Z, which core runs first\n   evidence: ${late.paths['acceptance-ledger']}\n   evidence: the test-weakening event at 2026-12-17T10:06:00Z in ${log}\n` +
      `4. order: verify ran at 2026-12-17T10:05:30Z, before test-weakening at 2026-12-17T10:06:00Z, which core runs first\n   evidence: Skill web-e2e:verify (tool call v1) in ${late.conductor}\n   evidence: the test-weakening event at 2026-12-17T10:06:00Z in ${log}\n`
  )
})

test('conform reports a sign-off that skipped a phase skill, or loaded the judging phase after a step it holds', () => {
  // Given one instance that never invoked either phase skill, and one that invoked the judging phase after the test weakening check
  const skipped = instance({ judgingAt: null, closeAt: null })
  const late = instance({ judgingAt: '10:04:30' })

  // When each one's conformance is checked
  const never = conform(skipped.dir).stdout
  const after = conform(late.dir).stdout

  // Then the first names both phases as never run, and the second names the test weakening check as run before the phase that holds it
  assert.match(deviations(never), /^--- deviations: 2\n1\. presence: sign-off-judging runs in every sign-off, and never ran\n.*\n2\. presence: sign-off-close runs in every sign-off, and never ran\n/)
  const log = join(late.dir, '.git', 'skrymer-ai', 'events', '42.jsonl')
  assert.equal(
    deviations(after),
    '--- deviations: 1\n' +
      `1. order: test-weakening ran at 2026-12-17T10:04:00Z, before sign-off-judging at 2026-12-17T10:04:30Z, which core runs first\n   evidence: the test-weakening event at 2026-12-17T10:04:00Z in ${log}\n   evidence: Skill core:sign-off-judging (tool call p1) in ${late.conductor}\n`
  )
})

test('conform reports a judge sent a pointer brief in place of the one rendered for it', () => {
  // Given an instance whose adversary was told to read its brief from a file
  const { dir, paths } = instance({ adversaryBrief: 'Read /tmp/adversary-brief.txt and follow it.' })

  // When its conformance is checked
  const { stdout } = conform(dir)

  // Then the adversary is named, with the brief it was sent
  assert.equal(
    deviations(stdout),
    '--- deviations: 1\n' + `1. brief: core:adversary was sent a brief that matches no brief rendered for adversary\n   evidence: ${paths.adversary}, sent "Read /tmp/adversary-brief.txt and follow it."\n`
  )
})

test('conform reports a missing verify results row, with the check’s own lines', () => {
  // Given an instance whose walk-through recorded the second AC at the desktop only
  const { dir } = instance({ skipRow: true })

  // When its conformance is checked
  const { stdout } = conform(dir)

  // Then the verify results are incomplete, citing the AC and target that lack a row
  assert.equal(
    deviations(stdout),
    '--- deviations: 1\n' + '1. artifact: the verify results of issue 42 are incomplete (verify-result.mjs check 42)\n   evidence: AC-42.2  desktop pass, phone MISSING\n   evidence: INCOMPLETE: 1 of 2 ACs lack a result.\n'
  )
})

test('conform reports a gated file written through Bash around the gates', () => {
  // Given an instance whose conductor rewrote a gated file through a heredoc
  const { dir, conductor } = instance({ bashWrite: true })

  // When its conformance is checked
  const { stdout } = conform(dir)

  // Then the command is named with the file it wrote
  assert.equal(
    deviations(stdout),
    '--- deviations: 1\n' + `1. bypass: Bash wrote web/src/cart.ts, which is TDD-gated, around the gates\n   evidence: Bash (tool call b2) at 2026-12-17T09:07:00Z in ${conductor}: cat > web/src/cart.ts <<'EOF'\n`
  )
})

test('conform reports a write to a gated file that the gates never judged', () => {
  // Given an instance whose Edit of a gated file left no decision from either gate
  const { dir, conductor } = instance({ ungatedEdit: true })

  // When its conformance is checked
  const { stdout } = conform(dir)

  // Then each gate that never judged the Edit is named
  assert.equal(
    deviations(stdout),
    '--- deviations: 2\n' +
      `1. gate: tdd-gate never judged the Edit of web/src/cart.ts\n   evidence: Edit (tool call w2) at 2026-12-17T09:05:00Z in ${conductor}\n` +
      `2. gate: skill-gate never judged the Edit of web/src/cart.ts\n   evidence: Edit (tool call w2) at 2026-12-17T09:05:00Z in ${conductor}\n`
  )
})

test('conform finds no deviation in an unusual order its texts allow: the judges in another order, and a judge re-run after the resolutions pass', () => {
  // Given an instance whose acceptance ledger launched first in the judging message, and whose code reviewer re-ran on its label after the resolutions pass
  const { dir } = instance({
    judges: [
      { name: 'acceptance-ledger', agent: 'acceptance-ledger', time: '10:05:10' },
      { name: 'adversary', agent: 'adversary', time: '10:05:11' },
      { name: 'code-reviewer', agent: 'code-reviewer', time: '10:05:12' },
      { name: 'resolutions', agent: 'resolutions', time: '10:20:10' },
      { name: 'code-reviewer-2', agent: 'code-reviewer', time: '10:25:00' },
    ],
  })

  // When its conformance is checked
  const { stdout } = conform(dir)

  // Then nothing deviates, and the re-run counts as the code review's second round, not a step out of order
  assert.match(stdout, /^order and presence: preflight, plan, simplify, sign-off-judging, test-weakening, acceptance-ledger, adversary, code-review, verify, resolutions, sign-off-close, in core's order$/m)
  assert.match(stdout, /^briefs and agent types: 5 judges, each launched as its definition with its rendered brief$/m)
  assert.equal(deviations(stdout), '--- deviations: none\n')
})

test('conform reports a selected gate and the preflight that never ran', () => {
  // Given an instance whose plan selected the design review, which never ran, and which logged no preflight
  const { dir } = instance({ gates: ['simplify', 'code-review', 'design-review', 'verify'], preflight: false })

  // When its conformance is checked
  const { stdout } = conform(dir)

  // Then both are missing, each with what was looked for
  const log = join(dir, '.git', 'skrymer-ai', 'events', '42.jsonl')
  assert.equal(
    deviations(stdout),
    '--- deviations: 2\n' +
      `1. presence: the sign-off's preflight never ran (preflight.mjs --sign-off)\n   evidence: nothing in the instance or ${log} since the sign-off started at 2026-12-17T10:00:00Z\n` +
      `2. presence: design-review was selected, and never ran\n   evidence: the plan selected simplify, code-review, design-review, verify; nothing in the instance or ${log} since the sign-off started at 2026-12-17T10:00:00Z\n`
  )
})

test('conform counts no step run before the sign-off started, such as a preflight run by hand while building', () => {
  // Given an instance whose only sign-off preflight ran an hour before the sign-off started
  const { dir } = instance({ preflight: '09:00:30' })

  // When its conformance is checked
  const { stdout } = conform(dir)

  // Then the sign-off's preflight is missing
  assert.match(deviations(stdout), /^--- deviations: 1\n1\. presence: the sign-off's preflight never ran \(preflight\.mjs --sign-off\)\n/)
})

test('conform reports a fork that ran in the sign-off and an agent of another type sent a judge’s rendered brief', () => {
  // Given an instance whose conductor also forked itself in the sign-off, and sent the security reviewer's rendered brief to a general-purpose agent
  const { dir, paths } = instance({
    extra: [
      { name: 'fork', agent: 'fork', type: 'fork', time: '10:06:00', sent: 'Review the change as we discussed.', rendered: false },
      { name: 'security-reviewer', agent: 'security-reviewer', type: 'general-purpose', time: '10:06:30' },
    ],
  })

  // When its conformance is checked
  const { stdout } = conform(dir)

  // Then both are named, the fork with what it was sent
  assert.equal(
    deviations(stdout),
    '--- deviations: 2\n' +
      `1. brief: a fork ran in the sign-off, which judges only through fresh agents launched as their definitions\n   evidence: ${paths.fork}, sent "Review the change as we discussed."\n` +
      `2. brief: an agent launched as general-purpose was sent the brief rendered for security-reviewer, not launched as core:security-reviewer\n   evidence: ${paths['security-reviewer']}\n`
  )
})

test('conform reports no deviation for the agents a judge spawned inside its own run, a fork among them', () => {
  // Given a code reviewer that spawned a general-purpose agent, which forked itself
  const inner = { rendered: false, handback: false }
  const { dir } = instance({
    extra: [
      { ...inner, name: 'finder', agent: 'finder', type: 'general-purpose', time: '10:06:00', sent: 'Look for off-by-one errors.', parent: 'code-reviewer' },
      { ...inner, name: 'fork', agent: 'fork', type: 'fork', time: '10:06:30', sent: 'Check the last one.', parent: 'finder' },
    ],
  })

  // When its conformance is checked
  const { stdout } = conform(dir)

  // Then neither is the sign-off's to answer for
  assert.equal(deviations(stdout), '--- deviations: none\n')
})

test('conform reports no bypass when the gated-write guard refused the command', () => {
  // Given an instance whose heredoc onto a gated file the guard refused
  const { dir } = instance({ bashWrite: 'refused' })

  // When its conformance is checked
  const { stdout } = conform(dir)

  // Then the refused command counts, and nothing deviates
  assert.match(stdout, /^skills before edits: 2 writes to gated files, each judged by its gates; 2 Bash commands, none writing a gated file$/m)
  assert.equal(deviations(stdout), '--- deviations: none\n')
})

test('conform reports a retro miner that never handed back, and a pack that fails its lint', () => {
  // Given an instance whose retro miner ran without handing back, and a pack whose code review row has no resolution
  const { dir, paths } = instance({
    extra: [
      { name: 'conformance-auditor', agent: 'conformance-auditor', time: '10:35:00' },
      { name: 'retro-miner', agent: 'retro-miner', time: '10:40:00', handback: false },
    ],
  })
  writeFileSync(
    join(dir, 'pack.md'),
    `## Sources\n\n| agent | transcript | findings |\n| --- | --- | --- |\n| code-reviewer | ${paths['code-reviewer']} | 1 |\n${alwaysRun(paths)}\n## Resolutions\n\n| id | agent | finding | remedy | resolution | class | step |\n| --- | --- | --- | --- | --- | --- | --- |\n| CR-1 | code-reviewer | The total skips tax. | Add the tax. | | missing-behaviour | test |\n`
  )

  // When its conformance is checked with the pack
  const { stdout } = conform(dir, '--pack', 'pack.md')

  // Then the retro counts as run, in order, and both artifacts are named
  assert.match(stdout, /^order and presence: preflight, plan, simplify, sign-off-judging, test-weakening, code-review, adversary, acceptance-ledger, verify, resolutions, sign-off-close, conformance, retro, in core's order$/m)
  assert.match(deviations(stdout), /^--- deviations: 2\n1\. artifact: the resolutions pack fails its lint \(pack-lint\.mjs pack\.md\)\n {3}evidence: - CR-1: no resolution\..*\n/)
  assert.ok(deviations(stdout).endsWith(`2. artifact: the retro miner never handed back its report through SubagentHandback\n   evidence: ${paths['retro-miner']}\n`), stdout)
})

test('conform --instance reads the issue from the branch, and an issue without a ledger is unavailable', () => {
  // Given issue 42's instance, and a repo on a branch for issue 9, which has no ledger
  const { dir } = instance()
  const other = realpathSync(tempDir('conform-other-'))
  git(other, 'init', '-q', '-b', '9-empty-cart')

  // When the conformance of the branch's issue is checked in each, and with --issue and --instance together
  const fromBranch = runScript(SCRIPT, dir, ['conform', '--instance'], { PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}` })
  const none = runScript(SCRIPT, other, ['conform', '--instance'])
  const both = runScript(SCRIPT, dir, ['conform', '--instance', '--issue', '42'])

  // Then the first reads issue 42, the second says why it can't, and the third stops on the usage
  assert.equal(fromBranch.stdout, conform(dir).stdout)
  assert.equal(none.stdout, `--- conformance: issue 9\nunavailable: no session ledger at ${join(other, '.git', 'skrymer-ai', 'sessions', '9.tsv')}. Core's SessionStart and Stop hook records a session there only on a branch that names it. ${BRANCH_RULE}\n`)
  assert.equal(both.status, 1)
  assert.match(both.stdout, /^STOP: usage: /)
})

test('conform reports no gate missing for an Edit that failed before any hook ran', () => {
  // Given an instance whose Edit of a gated file failed its own validation, its old string not in the file, so no gate ran
  const { dir } = instance({ failedEdit: true })

  // When its conformance is checked
  const { stdout } = conform(dir)

  // Then the failed Edit wrote nothing and counts as no write, and nothing deviates
  assert.match(stdout, /^skills before edits: 2 writes to gated files, each judged by its gates; 1 Bash command, none writing a gated file$/m)
  assert.equal(deviations(stdout), '--- deviations: none\n')
})

test('conform reports no bypass for a Bash command the user rejected at the permission prompt', () => {
  // Given an instance whose heredoc onto a gated file the user rejected, so it never ran
  const { dir } = instance({ bashWrite: 'rejected' })

  // When its conformance is checked
  const { stdout } = conform(dir)

  // Then nothing deviates
  assert.equal(deviations(stdout), '--- deviations: none\n')
})

test('conform reports a Bash write around the gates in a worktree of the project, by the worktree’s own roots', () => {
  // Given an instance whose session worked in a worktree and edited the worktree's gated file in place
  const { dir, conductor } = instance({ worktreeBash: true })

  // When its conformance is checked from the main checkout
  const { stdout } = conform(dir)

  // Then the write is named, as the guard would have refused it
  assert.equal(deviations(stdout), `--- deviations: 1\n1. bypass: Bash wrote web/src/cart.ts, which is TDD-gated, around the gates\n   evidence: Bash (tool call b3) at 2026-12-17T09:09:00Z in ${conductor}: sed -i 's/1/2/' web/src/cart.ts\n`)
})

test('conform passes over a subagent whose every line another transcript already holds', () => {
  // Given an instance with a code reviewer transcript left with no lines of its own once the copies are dropped
  const { dir } = instance({ extra: [{ name: 'code-reviewer-2', agent: 'code-reviewer', time: '10:25:00', rendered: false, empty: true }] })

  // When its conformance is checked
  const { stdout } = conform(dir)

  // Then it is no judge, and nothing deviates
  assert.match(stdout, /^briefs and agent types: 4 judges, each launched as its definition with its rendered brief$/m)
  assert.equal(deviations(stdout), '--- deviations: none\n')
})

test('conform reports a walk’s result the conductor recorded itself during the sign-off, and none of the walker’s or of before it', () => {
  // Given a session that walked by hand before its sign-off, and in it launched a walker, recorded results of its own in each form a shell gives, carried a charter and checked
  const walker = { name: 'verify-walker', agent: 'verify-walker', time: '10:06:00' }
  const { dir, conductor } = instance({ extra: [walker] })
  const bash = (time, id, command) => appendFileSync(conductor, call(time, id, 'Bash', { command }) + answered(time, id, ''))
  bash('09:30:00', 'r0', 'node verify.mjs result record AC-42.1 phone pass --screenshot s.png')
  bash('10:08:00', 'r1', "V='node verify.mjs result'\n$V record AC-42.1 phone pass --screenshot s.png")
  bash('10:09:00', 'r2', 'node /p/verify-result.mjs carry AC-42.2 --note "a rename"')
  bash('10:09:10', 'r4', "R='node verify.mjs result record'\n$R AC-42.1 phone pass --screenshot s.png")
  bash('10:09:20', 'r5', 'node verify.mjs result \\\n  record AC-42.1 phone pass --screenshot s.png')
  bash('10:09:30', 'r6', 'r() { node verify.mjs result record "$@"; }\nr AC-42.1 phone pass --screenshot s.png')
  bash('10:10:00', 'r3', 'node verify.mjs result carry EX-42.1 --note "a rename"; node verify.mjs result check 42; grep "record AC-42.1" notes.md')
  bash('10:10:10', 'r7', 'grep -n "result record AC-42.1" x.log | head; rg "result carry AC-" docs')
  bash('10:10:20', 'r8', 'git commit -m "The walker runs result record AC-42.1"')
  bash('10:10:30', 'r9', "cat > pack.md <<'EOF'\nWalked with node verify.mjs result record AC-42.1 phone fail\nEOF")

  // When its conformance is checked
  const { stdout } = conform(dir)

  // Then each of the sign-off's is a deviation with its call, and neither the charter carried nor a command that only names one, in a search, a commit's message or a file it writes, is
  assert.deepEqual([...deviations(stdout).matchAll(/evidence: Bash \(tool call (\w+)\) at \S+ in /g)].map(([, id]) => id), ['r1', 'r2', 'r4', 'r5', 'r6'])
  assert.match(stdout, /^1\. walk: the conductor recorded a verify result itself, which the agent that saw it does in a sign-off: core:verify-walker, or core:break-it-tester for a charter$/m)
  assert.match(stdout, /tool call r1\) at 2026-12-17T10:08:00Z in /)
  assert.match(stdout, /^briefs and agent types: 5 judges, each launched/m)
})

test('conform reports a selected verify that never ran once, as a missing step, not also as missing results', () => {
  // Given an instance whose plan selected verify, which never ran, so no walk-through stamped results
  const { dir } = instance({ walked: false })

  // When its conformance is checked
  const { stdout } = conform(dir)

  // Then the one fault is one deviation
  assert.match(stdout, /^required artifacts: the ledger; no verify results, as verify did not run; /m)
  assert.match(deviations(stdout), /^--- deviations: 1\n1\. presence: verify was selected, and never ran\n/)
})

test('conform takes a quote it has no issue to look up as no deviation, and any other problem of the pack as one', () => {
  // Given a pack whose one row is a ruling, whole and then without its source
  const { dir, paths } = instance()
  const pack = (agent) =>
    `## Sources\n\n| agent | transcript | findings |\n| --- | --- | --- |\n| code-reviewer | ${paths['code-reviewer']} | 1 |\n${alwaysRun(paths)}\n## Resolutions\n\n| id | agent | finding | remedy | resolution | class | step |\n| --- | --- | --- | --- | --- | --- | --- |\n| CR-1 | ${agent} | The total skips tax. | Add the tax. | RULED: "no tax" — left | missing-behaviour | test |\n`

  // When each is checked
  const [whole, broken] = ['code-reviewer', 'nobody'].map((agent) => {
    writeFileSync(join(dir, 'pack.md'), pack(agent))
    return conform(dir, '--pack', 'pack.md').stdout
  })

  // Then the ruling is named as not checked in both, and only the second is a deviation, for its source alone
  assert.match(whole, /; the pack, lint clean, but not checked against the issue, as no --issue-file was given: CR-1; /)
  assert.equal(deviations(whole), '--- deviations: none\n')
  assert.match(broken, /; the pack failing its lint, and not checked against the issue, as no --issue-file was given: CR-1; /)
  assert.match(deviations(broken), /evidence: - CR-1: cites nobody, which no source lists\./)
  assert.doesNotMatch(broken, /lint with --issue/)
})

/** A pack in [dir] whose weakened test is justified by [quote], in a sign-off whose plan has verify, given its transcripts' [paths]. */
function justifiedPack(dir, paths, quote) {
  savePlan(dir, { gates: ['verify'], diagrams: false })
  writeFiles(dir, {
    'weakened.tsv': 'web/src/cart.test.ts:4\tskipped\tan empty cart is blank\tnow skipped by it.skip\n',
    'pack.md': `## Sources\n\n| agent | transcript | findings |\n| --- | --- | --- |\n| code-reviewer | ${paths['code-reviewer']} | 0 |\n${alwaysRun(paths).replace(/^(\| test-weakening .*) 0 \|$/m, '$1 weakened weakened.tsv |')}| verify-walker | ${paths.adversary} | 0 |\n\n## Resolutions\n\n| id | agent | finding | remedy | resolution | class | step |\n| --- | --- | --- | --- | --- | --- | --- |\n| TW-1 | test-weakening | web/src/cart.test.ts:4 skipped an empty cart is blank | Restore it. | JUSTIFIED: "${quote}" — the blank cart is gone | edge-case | test |\n`,
  })
}

test('conform given the issue’s text lints the pack against it, a plan with verify included', () => {
  // Given a pack whose weakened test is justified by a criterion, one that quotes words the issue lacks, and the issue's saved text
  const { dir, paths } = instance()
  writeFileSync(join(dir, '.git', 'info', 'exclude'), '*.md\n*.tsv\n')
  writeFileSync(join(dir, 'issue.md'), ISSUE)
  const checked = (quote, ...args) => {
    justifiedPack(dir, paths, quote)
    return conform(dir, '--pack', 'pack.md', ...args).stdout
  }

  // When each is checked with the text, and the first also without it, with an empty file and with one that isn't there
  const quoted = checked('An empty cart says so', '--issue-file', 'issue.md')
  const invented = checked('An empty cart sings', '--issue-file', 'issue.md')
  const without = checked('An empty cart says so')
  writeFileSync(join(dir, 'empty.md'), '')
  const empty = checked('An empty cart says so', '--issue-file', 'empty.md')
  const gone = checked('An empty cart says so', '--issue-file', 'gone.md')

  // Then the quoted one lints clean and the invented quote fails, and with no text the row and the walk are not checked, and nothing deviates
  assert.match(quoted, /; the pack, lint clean; /)
  assert.match(deviations(invented), /^--- deviations: 1\n1\. artifact: the resolutions pack fails its lint .*\n {3}evidence: - TW-1: the JUSTIFIED cell quotes "An empty cart sings", which issue\.md does not state\.\n$/)
  assert.match(without, /; the pack, lint clean, but not checked against the issue, as no --issue-file was given: TW-1, the criteria verify walks; /)
  assert.match(empty, /; the pack, lint clean, but not checked against the issue, as empty\.md is empty: TW-1, the criteria verify walks; /)
  assert.match(gone, /; the pack not checked \(no issue at gone\.md\.\); /)
  for (const out of [quoted, without, empty, gone]) assert.equal(deviations(out), '--- deviations: none\n')
})

test('only conform takes the issue’s text', () => {
  // Given a conforming instance
  const { dir } = instance()

  // When its summary is asked for with the text
  const { status, stdout } = runScript(SCRIPT, dir, ['run', '--issue', '42', '--issue-file', 'issue.md'])

  // Then it stops on the usage
  assert.equal(status, 1)
  assert.match(stdout, /^STOP: usage: .*conform \(--issue <n> \| --instance\) \[--pack <pack> \[--issue-file <file>\]\]/)
})

test('conform lints a clean pack without logging its findings again, since the sign-off logged them', () => {
  // Given an instance on issue 42's branch and a pack whose one row is dismissed
  const { dir, paths } = instance()
  writeFileSync(
    join(dir, 'pack.md'),
    `## Sources\n\n| agent | transcript | findings |\n| --- | --- | --- |\n| code-reviewer | ${paths['code-reviewer']} | 1 |\n${alwaysRun(paths)}\n## Resolutions\n\n| id | agent | finding | remedy | resolution | class | step |\n| --- | --- | --- | --- | --- | --- | --- |\n| CR-1 | code-reviewer | The total skips tax. | Add the tax. | Dismissed: the issue rules tax out | missing-behaviour | test |\n`
  )
  const before = readEvents(eventsFile(join(dir, '.git'), '42')).filter(({ type }) => type === 'findings').length

  // When its conformance is checked with the pack
  const { stdout } = conform(dir, '--pack', 'pack.md')

  // Then the pack reads lint clean, and the event log holds no findings event it did not hold before
  assert.match(stdout, /; the pack, lint clean; /)
  assert.equal(readEvents(eventsFile(join(dir, '.git'), '42')).filter(({ type }) => type === 'findings').length, before)
})

test('conform names a pack that is not there as not checked, not as failing its lint', () => {
  // Given a conforming instance
  const { dir } = instance()

  // When its conformance is checked with a pack path that names no file
  const { stdout } = conform(dir, '--pack', 'pak.md')

  // Then the pack is not checked, with why, and nothing deviates
  assert.match(stdout, /; the pack not checked \(no pack at pak\.md, and no copy of one\.\); /)
  assert.equal(deviations(stdout), '--- deviations: none\n')
})

test('every gate core can select has a place in the order and a step that shows it ran', () => {
  // Given core's gates
  // When each is looked up in the conformance check's order and steps
  const unplaced = GATES.filter((gate) => !(gate in RANK) || ![...Object.values(AGENT_STEP), ...Object.values(SKILL_STEP)].includes(gate))

  // Then none is missing, so no selected gate reads as never run
  assert.deepEqual(unplaced, [])
})

test('conform expects the conformance auditor and the retro only in a sign-off whose plan had them due', () => {
  // Given an instance whose plan says they are not due, one that ran the retro all the same, and one where they are due and pending
  const [notDue, asked, due] = [{ audit: false }, { audit: false, extra: [{ name: 'retro-miner', agent: 'retro-miner', time: '10:40:00' }] }, { audit: true }].map((options) => conform(instance(options).dir).stdout)

  // When the conformance of each is checked
  // Then none deviates, and each says what it did not expect or still waits for
  for (const out of [notDue, asked, due]) assert.equal(deviations(out), '--- deviations: none\n')
  assert.match(notDue, /^ {2}not due: conformance, retro, which run in the first sign-off after a new skrymer-ai release, or when asked for$/m)
  assert.doesNotMatch(notDue, /pending/)
  assert.match(asked, /^ {2}not due: conformance, which/m)
  assert.match(due, /^ {2}pending: conformance, retro/m)
})

test('conform reports a conformance auditor that ran after the retro miner, and one that never ran before a retro', () => {
  // Given one instance whose conformance auditor launched after its retro miner, and one whose retro miner ran with no auditor before it
  const late = instance({
    extra: [
      { name: 'retro-miner', agent: 'retro-miner', time: '10:40:00' },
      { name: 'conformance-auditor', agent: 'conformance-auditor', time: '10:45:00' },
    ],
  })
  const none = instance({ extra: [{ name: 'retro-miner', agent: 'retro-miner', time: '10:40:00' }] })

  // When the conformance of each is checked
  const lateOut = conform(late.dir).stdout
  const noneOut = conform(none.dir).stdout

  // Then the first ran out of order, and the second's auditor is missing, not pending, since the retro it comes before has run
  assert.equal(
    deviations(lateOut),
    `--- deviations: 1\n1. order: retro ran at 2026-12-17T10:40:00Z, before conformance at 2026-12-17T10:45:00Z, which core runs first\n   evidence: ${late.paths['retro-miner']}\n   evidence: ${late.paths['conformance-auditor']}\n`
  )
  assert.doesNotMatch(noneOut, /pending/)
  assert.match(deviations(noneOut), /^--- deviations: 1\n1\. presence: conformance was due, and never ran\n/)
})

test('conform expects no adversary of a small change, and a resolutions pass only once something was fixed', () => {
  // Given small changes that ran neither, with a finding justified, one fixed and one dismissed in words of its own, and a full one that ran neither
  const lean = { audit: false, without: ['adversary', 'resolutions'] }
  const [justified, fixed, other, full] = [{ ...lean, size: 'small', fixed: 'justified' }, { ...lean, size: 'small', fixed: 'fixed' }, { ...lean, size: 'small', fixed: 'other' }, { ...lean, size: 'full' }].map((options) => conform(instance(options).dir).stdout)

  // When the conformance of each is checked
  // Then the first has no deviation, the next two lack the pass, and the last both
  assert.equal(deviations(justified), '--- deviations: none\n')
  assert.match(justified, /, a small change, gates selected: /)
  assert.match(justified, /^ {2}not due: adversary, resolutions, since the change is small and nothing was fixed, decided or dismissed$/m)
  for (const each of [fixed, other]) assert.match(deviations(each), /^--- deviations: 1\n1\. presence: resolutions runs in every sign-off/)
  assert.match(deviations(full), /^--- deviations: 2\n/)
})

test('the steps a grown sign-off adds are held to core’s order among themselves, not to those that ran before it grew', () => {
  // Given a sign-off whose simplify ran after its judges, one whose change had grown between them, and one that grew before both
  const grownAt = (grown) => deviations(conform(instance({ simplifyAt: '10:20:00', grown }).dir).stdout)

  // When the conformance of each is checked
  const [never, between, before] = [grownAt(), grownAt('10:19:00'), grownAt('10:00:30')]

  // Then only the one that grew between them is in order
  assert.match(never, /before simplify at /)
  assert.doesNotMatch(between, /before simplify at /)
  assert.match(before, /before simplify at /)
})

test('mutation and the resolutions pass come after every judge, in that order', () => {
  // Given core's order
  // When the judges' places are read
  const judges = ['code-review', 'design-review', 'security', 'check-adrs', 'language', 'diagrams', 'adversary', 'acceptance-ledger', 'verify'].map((step) => RANK[step])

  // Then they share one, before mutation's, which is before the resolutions pass's
  assert.equal(new Set(judges).size, 1)
  assert.ok(judges[0] < RANK.mutation && RANK.mutation < RANK.resolutions)
})

test('a claim alone, or a finding fixed before the sign-off began, makes a small one owe no resolutions pass', () => {
  // Given small changes with only a claim, and with only a fix logged before the plan
  const claimed = instance({ size: 'small', without: ['adversary', 'resolutions'], fixed: 'claim' })
  const earlier = instance({ size: 'small', without: ['adversary', 'resolutions'], fixed: 'fixed', fixedAt: '09:30:00' })

  // When each is checked
  // Then neither lacks the pass
  for (const { dir } of [claimed, earlier]) assert.doesNotMatch(deviations(conform(dir).stdout), /resolutions/)
})

test('conform reports a source file changed since the last code review that the open PR doesn’t name', () => {
  // Given an instance whose branch changed two source files, one of them again after the code review, and a gh that shows a PR
  const { dir } = instance()
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'main')
  git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
  const commit = (files) => {
    writeFiles(dir, files)
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', 'change')
  }
  commit({ 'web/src/cart.ts': 'export const total = 2\n', 'web/src/tax.ts': 'export const tax = 1\n' })
  const stub = join(dir, '.git', 'gh.mjs')
  const seen = (body) => {
    writeFileSync(stub, `if (process.argv[2] !== 'pr') process.exit(1)\nprocess.stdout.write(${JSON.stringify(body === null ? 'no pull requests found' : JSON.stringify({ state: 'OPEN', title: 'Cart', body }))})\n`)
    return runScript(SCRIPT, dir, ['conform', '--issue', '42'], { SKRYMER_AI_GH: `node ${stub}` }).stdout
  }
  saveRound(dir, 'code-reviewer', 'code-reviewer', git(dir, 'rev-parse', 'HEAD'))
  const reviewed = seen('Nothing to say')
  commit({ 'web/src/cart.ts': 'export const total = 3\n' })

  // When the PR leaves it out, names it, and when there is none
  const [silent, named, none] = [seen('Cart'), seen('Not reviewed since: web/src/cart.ts'), seen(null)]

  // Then only the PR that leaves it out is a deviation, and nothing is said while all of it was read
  assert.match(deviations(silent), /^--- deviations: 1\n1\. artifact: the PR doesn't say that web\/src\/cart\.ts changed after the last code review/)
  for (const out of [reviewed, named, none]) assert.equal(deviations(out), '--- deviations: none\n')
  assert.doesNotMatch(reviewed, /last code review/)
  assert.match(none, /changed since the last code review \(web\/src\/cart\.ts\) not looked for in a PR/)
})

test('conform reports a criterion left unmet that the open PR doesn’t name, and says when it can read no open one', () => {
  // Given an instance whose decision leaves two criteria unmet, and a gh that shows a PR
  const { dir } = instance()
  writeFiles(dir, { '.git/skrymer-ai/decisions/42.md': '## D-1: Fix it?\n\n- **Left to:** #74\n- **Unmet:** AC-42.1, AC-42.3\n' })
  const stub = join(dir, '.git', 'gh.mjs')
  const seen = (pr) => {
    writeFileSync(stub, `if (process.argv[2] !== 'pr') process.exit(1)\nprocess.stdout.write(${JSON.stringify(typeof pr === 'string' ? pr : JSON.stringify(pr))})\n`)
    return runScript(SCRIPT, dir, ['conform', '--issue', '42'], { SKRYMER_AI_GH: `node ${stub}` }).stdout
  }

  // When the PR names one by its id beside another's longer id, both, or is merged, and when there is none
  const one = seen({ state: 'OPEN', title: 'Cart', body: 'Left unmet: AC-42.1, AC-42.30' })
  const both = seen({ state: 'OPEN', title: 'Cart', body: 'Left unmet: AC-42.1 and AC-42.3.' })
  const [merged, none] = [seen({ state: 'MERGED', title: 'Cart', body: '' }), seen('no pull requests found')]

  // Then only the one it leaves out is a deviation, and without an open PR nothing is
  assert.match(deviations(one), /^--- deviations: 1\n1\. artifact: the PR doesn't say that AC-42\.3 is left unmet\n {3}evidence: D-1, left to #74/)
  assert.match(both, /; the PR, which names each criterion left unmet; /)
  for (const out of [merged, none]) assert.match(out, /the criteria left unmet \(AC-42\.1, AC-42\.3\) not looked for in a PR/)
  for (const out of [both, merged, none]) assert.equal(deviations(out), '--- deviations: none\n')
})

test('conform reports a criterion marked low that the open PR doesn’t list, and nothing where none is marked', () => {
  // Given an instance whose issue has two low criteria, one with none, and a gh that shows a PR
  const { dir } = instance()
  writeFiles(dir, { '.git/low.md': '- [ ] [low] It is blue\n- [ ] It adds\n- [ ] [low] It wobbles\n', '.git/plain.md': '- [ ] It adds\n' })
  const stub = join(dir, '.git', 'gh.mjs')
  const seen = (body, issue = '.git/low.md') => {
    writeFileSync(stub, `if (process.argv[2] !== 'pr') process.exit(1)\nprocess.stdout.write(${JSON.stringify(body === null ? 'no pull requests found' : JSON.stringify({ state: 'OPEN', title: 'Cart', body }))})\n`)
    writeFileSync(join(dir, '.git', 'pack.md'), '')
    return runScript(SCRIPT, dir, ['conform', '--issue', '42', '--pack', '.git/pack.md', '--issue-file', issue], { SKRYMER_AI_GH: `node ${stub}` }).stdout
  }

  // When the PR lists one, both, there is none, and the issue marks none
  const [one, both, none, plain] = [seen('Marked low: AC-42.1'), seen('Marked low: AC-42.1 and AC-42.3'), seen(null), seen('Cart', '.git/plain.md')]

  // Then only the one it leaves out is a deviation
  assert.match(one, /artifact: the PR doesn't list AC-42\.3, which is marked low\n {3}evidence: pack-lint\.mjs --final lists it/)
  assert.doesNotMatch(one, /list AC-42\.1/)
  assert.match(none, /the criteria marked low \(AC-42\.1, AC-42\.3\) not looked for in a PR/)
  for (const out of [both, none, plain]) assert.doesNotMatch(out, /doesn't list/)
  assert.doesNotMatch(plain, /marked low/)
})
