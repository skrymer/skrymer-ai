import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GIT_ENV, git, gitProject } from './git-fixture.mjs'
import { readEvents } from './events.mjs'
import { tempDir } from './temp-dir.mjs'

const SCRIPTS = dirname(fileURLToPath(import.meta.url))
const EVENTS = join(SCRIPTS, 'events.mjs')

/** A project with a kotlin-spring root and its config, on [branch]. */
function projectOn(branch) {
  const dir = gitProject({
    '.claude/skrymer-ai.config.mjs': `import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { 'kotlin-spring': { roots: ['api'] } }, skills: { prompts: [{ id: 'invoicing', pattern: /\\binvoic\\w*/i, skills: ['invoicing-rules'], why: 'money rounds half up.' }] } })\n`,
    'api/build.gradle.kts': '\n',
  })
  if (branch) git(dir, 'switch', '-qc', branch)
  return dir
}

const log = (dir, issue) => join(dir, '.git', 'skrymer-ai', 'events', `${issue}.jsonl`)

/** Runs core's [hook] on [input] for a session in [dir]. */
function runHook(hook, dir, input) {
  const result = spawnSync('node', [join(SCRIPTS, hook)], {
    input: JSON.stringify({ session_id: 'sess-1', cwd: dir, ...input }),
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, ...GIT_ENV, CLAUDE_PROJECT_DIR: dir },
  })
  return { status: result.status, stdout: result.stdout }
}

/** A Write of [file] in [dir], from a session whose transcript loaded [skills] (none by default). */
function write(dir, file, skills = []) {
  const transcript = join(tempDir('events-session-'), 'session.jsonl')
  writeFileSync(transcript, `${skills.map((skill) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill } }] } })).join('\n')}\n`)
  return { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: join(dir, file), content: '' }, transcript_path: transcript }
}

test('an event on an issue branch is one JSON line with its time, session, issue, branch, emitter and fields', () => {
  // Given a project on the branch for issue 42
  const dir = projectOn('42-cart-total')

  // When a script logs an event through the helper, in a session Claude Code names in the environment
  const result = spawnSync('node', ['--input-type=module', '-e', `import { logEvent } from ${JSON.stringify(EVENTS)}; logEvent('check', { stack: 'kotlin-spring', exit: 1 }, { by: 'sign-off' })`], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, ...GIT_ENV, CLAUDE_CODE_SESSION_ID: 'sess-9' },
  })

  // Then the issue's event log holds it, with nothing printed
  assert.deepEqual([result.status, result.stdout], [0, ''])
  const [event] = readEvents(log(dir, 42))
  assert.ok(!Number.isNaN(Date.parse(event.at)))
  assert.deepEqual({ ...event, at: undefined }, { at: undefined, session: 'sess-9', issue: '42', branch: '42-cart-total', by: 'sign-off', type: 'check', stack: 'kotlin-spring', exit: 1 })
})

test('an event on the default branch or a branch naming no issue is not logged', () => {
  // Given a project on main and one on a branch with no issue number
  const main = projectOn()
  git(main, 'switch', '-q', 'main')
  const unnamed = projectOn('cart-total')

  // When a gate decides in each
  for (const dir of [main, unnamed]) runHook('skill-gate.mjs', dir, write(dir, 'api/src/main/kotlin/Invoice.kt'))

  // Then neither has an event log
  assert.deepEqual(
    [main, unnamed].map((dir) => existsSync(join(dir, '.git', 'skrymer-ai', 'events'))),
    [false, false]
  )
})

test('a gate logs each write it judged: deny with its reason, allow, and how long it took', () => {
  // Given a project on issue 42, where the skill gate requires the backend skill for Kotlin under the root
  const dir = projectOn('42-cart-total')

  // When it judges a Kotlin file without the skill and one with it, and passes over a README it doesn't gate
  runHook('skill-gate.mjs', dir, write(dir, 'api/src/main/kotlin/Invoice.kt'))
  runHook('skill-gate.mjs', dir, write(dir, 'api/src/main/kotlin/Invoice.kt', ['kotlin-spring:backend-dev']))
  runHook('skill-gate.mjs', dir, write(dir, 'README.md'))

  // Then each judged write is an event naming the gate, the file, the decision and, for the deny, its reason; the README is none
  const events = readEvents(log(dir, 42))
  assert.deepEqual(
    events.map(({ type, gate, decision, file, session }) => [type, gate, decision, file, session]),
    [
      ['gate', 'skill-gate', 'deny', join(dir, 'api/src/main/kotlin/Invoice.kt'), 'sess-1'],
      ['gate', 'skill-gate', 'allow', join(dir, 'api/src/main/kotlin/Invoice.kt'), 'sess-1'],
    ]
  )
  assert.match(events[0].reason, /^Project convention: load \/kotlin-spring:backend-dev/)
  assert.equal(events[1].reason, undefined)
  assert.ok(events.every(({ ms }) => Number.isInteger(ms) && ms >= 0))
})

test('a gate that throws stays silent and logs an error with the error’s message as its reason', () => {
  // Given a project on issue 42, and a write to a gated Kotlin file from a session whose transcript is gone
  const dir = projectOn('42-cart-total')
  const input = { ...write(dir, 'api/src/main/kotlin/Invoice.kt'), transcript_path: join(dir, 'no-such-session.jsonl') }

  // When the skill gate judges it
  const { status, stdout } = runHook('skill-gate.mjs', dir, input)

  // Then it fails open, printing nothing, and the logged error says why
  assert.deepEqual([status, stdout], [0, ''])
  const [event] = readEvents(log(dir, 42))
  assert.equal(event.decision, 'error')
  assert.match(event.reason, /ENOENT.*no-such-session\.jsonl/)
})

test('a gate whose event log can’t be written decides exactly as it does with one', () => {
  // Given two projects on issue 42, in one of which a file stands where the events directory goes
  const logged = projectOn('42-cart-total')
  const blocked = projectOn('42-cart-total')
  mkdirSync(join(blocked, '.git', 'skrymer-ai'), { recursive: true })
  writeFileSync(join(blocked, '.git', 'skrymer-ai', 'events'), 'not a directory\n')

  // When the skill gate judges the same Kotlin file in each
  const [ok, failing] = [logged, blocked].map((dir) => runHook('skill-gate.mjs', dir, write(dir, 'api/src/main/kotlin/Invoice.kt')))

  // Then both deny it with the same reason and exit 0, and the blocked one writes no log
  assert.equal(failing.status, 0)
  assert.deepEqual(JSON.parse(failing.stdout.replaceAll(blocked, '<dir>')), JSON.parse(ok.stdout.replaceAll(logged, '<dir>')))
  assert.equal(JSON.parse(failing.stdout).hookSpecificOutput.permissionDecision, 'deny')
  assert.equal(readFileSync(join(blocked, '.git', 'skrymer-ai', 'events'), 'utf8'), 'not a directory\n')
})

test('the skill injector logs the skills it injected for a prompt, without the prompt', () => {
  // Given a project on issue 42 whose config injects the invoicing skill for invoice prompts
  const dir = projectOn('42-cart-total')

  // When a prompt about invoices is submitted
  runHook('skill-injector.mjs', dir, { hook_event_name: 'UserPromptSubmit', prompt: 'Round the Acme invoice totals' })

  // Then one event names the skill injected, and the prompt's text is not in the log
  const events = readEvents(log(dir, 42))
  assert.deepEqual(
    events.map(({ type, skills }) => [type, skills]),
    [['skills-injected', ['invoicing-rules']]]
  )
  assert.doesNotMatch(readFileSync(log(dir, 42), 'utf8'), /Acme/)
})

test('the session context logs the skills it names for reloading after a compaction', () => {
  // Given a kotlin-spring project on issue 42 whose session loaded the gated playbook, then compacted
  const dir = projectOn('42-cart-total')
  const transcript = join(tempDir('events-session-'), 'session.jsonl')
  const lines = [{ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'kotlin-spring:backend-dev' } }] } }, { type: 'system', subtype: 'compact_boundary' }]
  writeFileSync(transcript, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`)

  // When the session starts again from the compaction
  runHook('session-context.mjs', dir, { hook_event_name: 'SessionStart', source: 'compact', transcript_path: transcript })

  // Then one event, by the session context, names the skill
  assert.deepEqual(
    readEvents(log(dir, 42)).map(({ type, by, skills }) => [type, by, skills]),
    [['skills-injected', 'session-context', ['kotlin-spring:backend-dev']]]
  )
})

test('the session hook logs each start with its source, and each subagent’s start and end', () => {
  // Given a project on issue 42
  const dir = projectOn('42-cart-total')

  // When a session starts, is compacted, and runs a code reviewer
  runHook('session-ledger.mjs', dir, { hook_event_name: 'SessionStart', source: 'startup', transcript_path: '/t/s.jsonl' })
  runHook('session-ledger.mjs', dir, { hook_event_name: 'SessionStart', source: 'compact', transcript_path: '/t/s.jsonl' })
  runHook('session-ledger.mjs', dir, { hook_event_name: 'SubagentStart', agent_id: 'r1', agent_type: 'core:code-reviewer', transcript_path: '/t/s.jsonl' })
  runHook('session-ledger.mjs', dir, { hook_event_name: 'SubagentStop', agent_id: 'r1', agent_type: 'core:code-reviewer', transcript_path: '/t/s.jsonl', agent_transcript_path: '/t/s/subagents/agent-r1.jsonl' })

  // Then the event log holds the two starts and the agent's start and end
  assert.deepEqual(
    readEvents(log(dir, 42)).map(({ type, source, agent, agentId, transcript }) => [type, source ?? agent, agentId, transcript]),
    [
      ['session-start', 'startup', undefined, undefined],
      ['session-start', 'compact', undefined, undefined],
      ['agent-start', 'core:code-reviewer', 'r1', undefined],
      ['agent-end', 'core:code-reviewer', 'r1', '/t/s/subagents/agent-r1.jsonl'],
    ]
  )
})
