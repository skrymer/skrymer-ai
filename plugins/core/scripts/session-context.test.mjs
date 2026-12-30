import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { git, gitProject } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'
import { BRANCH_RULE } from './session-ledger.mjs'

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'session-context.mjs')
const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** A temp project holding [config] as its project config and an empty directory per path in [dirs]. */
function fixtureProject(config, dirs = []) {
  const dir = tempDir('session-context-project-')
  for (const path of dirs) mkdirSync(join(dir, path), { recursive: true })
  if (config !== undefined) {
    mkdirSync(join(dir, '.claude'))
    writeFileSync(join(dir, '.claude', 'skrymer-ai.config.mjs'), config)
  }
  return dir
}

const configOf = (body) => `
import { defineConfig } from 'skrymer-ai'

export default defineConfig(${body})
`

/** Runs the hook on [input] in [project], returning its exit status and stdout. */
function runHook(project, input = JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup' })) {
  const result = spawnSync('node', [HOOK], { input, env: { ...process.env, CLAUDE_PROJECT_DIR: project }, encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout }
}

test('a valid config starts the session with its tracker, label mapping and domain contexts', () => {
  // Given a config with a local tracker, a relabelled role and two domain contexts
  const project = fixtureProject(
    configOf(`{ tracker: { kind: 'local', labels: { 'needs-triage': 'triage' } }, domain: { contexts: ['acme-api', 'acme-web'] } }`),
    ['acme-api', 'acme-web']
  )

  // When the session starts
  const { status, stdout } = runHook(project)

  // Then the context block names the tracker, every label and both contexts
  assert.equal(status, 0)
  const output = JSON.parse(stdout).hookSpecificOutput
  assert.equal(output.hookEventName, 'SessionStart')
  assert.equal(
    output.additionalContext,
    [
      '## skrymer-ai project context',
      '',
      `- Issue tracker: local markdown files under .scratch/. How to use it: ${join(PLUGIN_ROOT, 'reference', 'issue-tracker-local.md')}`,
      '- Triage labels (role → label): bug → bug, enhancement → enhancement, needs-triage → triage, needs-info → needs-info, ready-for-agent → ready-for-agent, ready-for-human → ready-for-human, wontfix → wontfix',
      `- Domain contexts: \`acme-api\`, \`acme-web\`. Each holds a CONTEXT.md glossary and a docs/adr/. How to read them: ${join(PLUGIN_ROOT, 'reference', 'domain-docs.md')}`,
    ].join('\n')
  )
})

test('an invalid tracker or domain block starts the session with the config errors, and no context block', () => {
  // Given a config with an unknown role and a missing domain context
  const project = fixtureProject(configOf(`{ tracker: { labels: { 'needs-review': 'review' } }, domain: { contexts: ['globex-web'] } }`))

  // When the session starts
  const { status, stdout } = runHook(project)

  // Then it reports both errors and gives no context block
  assert.equal(status, 0)
  assert.deepEqual(JSON.parse(stdout), {
    systemMessage: [
      'skrymer-ai: the project config has errors, so skills get no tracker context and no domain context until it is fixed:',
      'tracker.labels: there is no role "needs-review". Roles: bug, enhancement, needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix.',
      'domain.contexts: "globex-web" does not exist in the project.',
    ].join('\n'),
  })
})

test('a project without a config starts the session with a one-line nudge to run setup', () => {
  // Given a project without a config
  const project = fixtureProject(undefined)

  // When the session starts
  const { status, stdout } = runHook(project)

  // Then it nudges toward /core:setup in one line
  assert.equal(status, 0)
  assert.deepEqual(JSON.parse(stdout), {
    systemMessage: 'skrymer-ai: this project has no .claude/skrymer-ai.config.mjs, so its gates are off. Run /core:setup to adopt the workflow.',
  })
})

test('unreadable input starts the session silently', () => {
  // Given a configured project
  const project = fixtureProject(configOf(`{}`))

  // When the hook gets input that is not JSON
  const result = runHook(project, 'not json')

  // Then the session starts silently
  assert.deepEqual(result, { status: 0, stdout: '' })
})

test('a missing diagrams doc is named, and the tracker and domain context are still given', () => {
  // Given a config whose sign-off names a diagrams doc that doesn't exist
  const project = fixtureProject(configOf(`{ signOff: { diagrams: ['docs/ARCHITECTURE.md'] } }`))

  // When the session starts
  const output = JSON.parse(runHook(project).stdout)

  // Then the context block is whole, and the error is named without claiming any part is withheld
  assert.match(output.hookSpecificOutput.additionalContext, /^- Issue tracker: GitHub Issues/m)
  assert.match(output.hookSpecificOutput.additionalContext, /^- Domain contexts: `\.`/m)
  assert.equal(output.systemMessage, 'skrymer-ai: the project config has errors:\nsignOff.diagrams: "docs/ARCHITECTURE.md" does not exist in the project.')
})

test('a bad tracker block withholds the tracker context only, and a bad domain block the domain context only', () => {
  // Given one config with an unknown role, and one with a missing domain context
  const badTracker = fixtureProject(configOf(`{ tracker: { labels: { 'needs-review': 'review' } } }`))
  const badDomain = fixtureProject(configOf(`{ domain: { contexts: ['globex-web'] } }`))

  // When each session starts
  const [tracker, domain] = [badTracker, badDomain].map((project) => JSON.parse(runHook(project).stdout))

  // Then each keeps the part its error isn't about, and says which part it withheld
  assert.match(tracker.hookSpecificOutput.additionalContext, /^- Issue tracker and triage labels: withheld until the project config's tracker block is fixed\.$/m)
  assert.doesNotMatch(tracker.hookSpecificOutput.additionalContext, /GitHub Issues|→/)
  assert.match(tracker.hookSpecificOutput.additionalContext, /^- Domain contexts: `\.`/m)
  assert.match(tracker.systemMessage, /no tracker context until/)
  assert.match(domain.hookSpecificOutput.additionalContext, /^- Issue tracker:/m)
  assert.match(domain.hookSpecificOutput.additionalContext, /^- Domain contexts: withheld until the project config's domain block is fixed\.$/m)
  assert.match(domain.systemMessage, /no domain context until/)
})

const kotlinConfig = configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] } } }`)

/** One transcript line: an assistant turn invoking [skill] with the Skill tool. */
const skillCall = (skill) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Skill', input: { skill } }] } })

/** The two lines a compaction writes: its boundary and its summary. */
const compaction = [JSON.stringify({ type: 'system', subtype: 'compact_boundary' }), JSON.stringify({ type: 'user', isCompactSummary: true, message: { role: 'user', content: 'Summary' } })]

/** Runs the hook for a session started from [source] whose transcript is [lines]. */
function startFrom(project, source, lines) {
  const transcriptPath = join(tempDir('session-context-session-'), 'session.jsonl')
  writeFileSync(transcriptPath, lines.join('\n') + '\n')
  return runHook(project, JSON.stringify({ hook_event_name: 'SessionStart', source, transcript_path: transcriptPath }))
}

const RELOAD = /^- After the compaction the skill gate counts .*$/m

test('after a compaction, the context names the gated skills loaded before it, and no skill the gate does not require', () => {
  // Given a kotlin-spring project whose session loaded a gated skill, a skill the pack names only for prompts, and an unrelated one, then compacted
  const project = fixtureProject(kotlinConfig, ['acme-api'])
  const lines = [skillCall('kotlin-spring:backend-dev'), skillCall('core:tdd'), skillCall('frontend-design'), ...compaction]

  // When the session starts again from the compaction
  const { status, stdout } = startFrom(project, 'compact', lines)

  // Then one line names the gated skill to reload, and neither of the others
  assert.equal(status, 0)
  const context = JSON.parse(stdout).hookSpecificOutput.additionalContext
  assert.match(context, /^- After the compaction the skill gate counts \/kotlin-spring:backend-dev only where Claude Code re-attached it whole\. Before editing a file it gates, reload it with the Skill tool where missing after the summary or marked truncated\.$/m)
  assert.doesNotMatch(context, /frontend-design|core:tdd/)
})

test('a compaction whose boundary is not yet in the transcript names the skills loaded since the one before', () => {
  // Given a project rule gating a skill of its own, and a session that loaded a skill, compacted, then loaded two gated skills
  const project = fixtureProject(
    configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] } }, skills: { files: [{ id: 'invoicing', path: /invoicing\\//, skills: ['invoicing-rules'], why: 'x' }] } }`),
    ['acme-api']
  )
  const lines = [skillCall('frontend-design'), ...compaction, skillCall('kotlin-spring:backend-dev'), skillCall('invoicing-rules')]

  // When the hook runs for the next compaction before its boundary is written
  const context = JSON.parse(startFrom(project, 'compact', lines).stdout).hookSpecificOutput.additionalContext

  // Then both gated skills are named
  assert.match(context, /counts \/kotlin-spring:backend-dev and \/invoicing-rules only where Claude Code re-attached them whole\. Before editing a file they gate, reload any with the Skill tool where missing after the summary or marked truncated\.$/m)
})

test('a gated skill loaded only before an earlier compaction is not named', () => {
  // Given a session that loaded a gated skill, then compacted twice
  const project = fixtureProject(kotlinConfig, ['acme-api'])
  const lines = [skillCall('kotlin-spring:backend-dev'), ...compaction, JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: 'ok' } }), ...compaction]

  // When the session starts again from the latest compaction
  const context = JSON.parse(startFrom(project, 'compact', lines).stdout).hookSpecificOutput.additionalContext

  // Then no reload line is added
  assert.doesNotMatch(context, RELOAD)
})

test('a session started or resumed, or compacted with no gated skill loaded, gets no reload line', () => {
  // Given a kotlin-spring project
  const project = fixtureProject(kotlinConfig, ['acme-api'])
  const loaded = [skillCall('kotlin-spring:backend-dev'), ...compaction]

  // When sessions start from startup, resume, and a compaction that loaded no gated skill
  const contexts = [startFrom(project, 'startup', loaded), startFrom(project, 'resume', loaded), startFrom(project, 'compact', [skillCall('frontend-design'), ...compaction])].map(
    ({ stdout }) => JSON.parse(stdout).hookSpecificOutput.additionalContext
  )

  // Then none has the line, and each still has its tracker context
  for (const context of contexts) {
    assert.doesNotMatch(context, RELOAD)
    assert.match(context, /^- Issue tracker: GitHub Issues/m)
  }
})

test('a compaction whose transcript cannot be read still starts the session with its context', () => {
  // Given a kotlin-spring project
  const project = fixtureProject(kotlinConfig, ['acme-api'])

  // When the session starts from a compaction whose transcript does not exist
  const { status, stdout } = runHook(project, JSON.stringify({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: join(project, 'missing.jsonl') }))

  // Then the context is given without a reload line
  assert.equal(status, 0)
  const context = JSON.parse(stdout).hookSpecificOutput.additionalContext
  assert.match(context, /^- Issue tracker: GitHub Issues/m)
  assert.doesNotMatch(context, RELOAD)
})

test('a gate rule with malformed skills still starts a compacted session with its context', () => {
  // Given a project rule whose skills are not a list of names
  const project = fixtureProject(configOf(`{ skills: { files: [{ id: 'invoicing', path: /invoicing\\//, skills: [1], why: 'x' }] } }`))

  // When the session starts again from a compaction
  const { status, stdout } = startFrom(project, 'compact', [skillCall('invoicing-rules'), ...compaction])

  // Then the tracker context is still given
  assert.equal(status, 0)
  assert.match(JSON.parse(stdout).hookSpecificOutput.additionalContext, /^- Issue tracker: GitHub Issues/m)
})

test('a skill typed straight after a compaction, with no assistant turn yet, is named at the next', () => {
  // Given a session that compacted, then had a gated skill typed before any assistant turn
  const project = fixtureProject(kotlinConfig, ['acme-api'])
  const typed = JSON.stringify({ type: 'user', message: { role: 'user', content: '<command-name>/kotlin-spring:backend-dev</command-name>' } })
  const lines = [skillCall('frontend-design'), ...compaction, JSON.stringify({ type: 'attachment', attachment: { type: 'date' } }), typed]

  // When the hook runs for the next compaction before its boundary is written
  const context = JSON.parse(startFrom(project, 'compact', lines).stdout).hookSpecificOutput.additionalContext

  // Then the typed skill is named
  assert.match(context, /counts \/kotlin-spring:backend-dev only where/)
})

test('a project skill loaded as a worktree-scoped copy is named as it was loaded', () => {
  // Given a project rule gating a project skill the session loaded as a worktree-scoped copy, then compacted
  const project = fixtureProject(configOf(`{ skills: { files: [{ id: 'invoicing', path: /invoicing\\//, skills: ['invoicing-rules'], why: 'x' }] } }`))
  const lines = [skillCall('.claude/worktrees/acme-slice:invoicing-rules'), ...compaction]

  // When the session starts again from the compaction
  const context = JSON.parse(startFrom(project, 'compact', lines).stdout).hookSpecificOutput.additionalContext

  // Then the line names the copy the session loaded
  assert.match(context, /counts \/\.claude\/worktrees\/acme-slice:invoicing-rules only where/)
})

/** A typed slash command for [skill]. */
const typedCommand = (skill) => JSON.stringify({ type: 'user', message: { role: 'user', content: `<command-message>${skill}</command-message>\n<command-name>/${skill}</command-name>` } })

/** The Agent launch of [type] as call [id], and its result. */
const agentRun = (id, type) => [
  JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Agent', input: { subagent_type: type } }] } }),
  JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'report' }] } }),
]

const SIGN_OFF_LINE = /^- A sign-off is running\..*$/m

test('after a compaction in a running sign-off, the context names the sign-off and each phase skill it invoked, less one re-attached whole', () => {
  // Given a session that ran an earlier skill, started the sign-off, invoked its judging phase, then compacted, after which Claude Code re-attached the judging phase whole
  const project = fixtureProject(kotlinConfig, ['acme-api'])
  const judging = 'core:sign-off-judging'
  const loadedText = (id, text) => JSON.stringify({ type: 'user', isMeta: true, sourceToolUseID: id, message: { role: 'user', content: [{ type: 'text', text }] } })
  const call = (id, skill) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Skill', input: { skill } }] } })
  const reattached = (name, content) => JSON.stringify({ type: 'attachment', attachment: { type: 'invoked_skills', skills: [{ name, content }] } })
  const before = [skillCall('core:tdd'), typedCommand('core:feature-sign-off'), call('j1', judging), loadedText('j1', 'the judging rules')]

  // When the session starts again from the compaction, once without and once with the judging phase re-attached whole
  const cut = JSON.parse(startFrom(project, 'compact', [...before, ...compaction]).stdout).hookSpecificOutput.additionalContext
  const whole = JSON.parse(startFrom(project, 'compact', [...before, ...compaction, reattached(judging, 'the judging rules')]).stdout).hookSpecificOutput.additionalContext

  // Then the line names the sign-off and its judging phase, and drops the phase Claude Code re-attached whole, never the earlier skill
  assert.equal(cut.match(SIGN_OFF_LINE)?.[0], '- A sign-off is running. Before its next step, reload /core:feature-sign-off and /core:sign-off-judging with the Skill tool, each where missing after the summary or marked truncated: their rules hold only while loaded whole.')
  assert.equal(whole.match(SIGN_OFF_LINE)?.[0], '- A sign-off is running. Before its next step, reload /core:feature-sign-off with the Skill tool, it where missing after the summary or marked truncated: its rules hold only while loaded whole.')
  assert.doesNotMatch(cut, /core:tdd/)
})

/** An assistant line saying [text]. */
const assistantSays = (text) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } })

/** A Bash call [id] running [command], and its result, failed when [failed]. */
const bashRun = (id, command, failed) => [
  JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } }),
  JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: failed ? 'STOP: no test command' : 'ok', is_error: failed } ] } }),
]

/** The sign-off line of the context a session of [lines] starts with after a compaction, or undefined. */
const signOffLineOf = (lines) => (JSON.parse(startFrom(fixtureProject(kotlinConfig, ['acme-api']), 'compact', lines).stdout).hookSpecificOutput?.additionalContext ?? '').match(SIGN_OFF_LINE)?.[0]

test('after a compaction once the sign-off is over, the context names none of its skills', () => {
  // Given one session whose sign-off emitted its report after the close phase, one that left it for another skill, and one whose preflight stopped it before a plain prompt, each then compacted
  const started = [typedCommand('core:feature-sign-off'), skillCall('core:sign-off-judging'), skillCall('core:sign-off-close')]
  const finished = [...started, ...agentRun('r1', 'core:retro-miner'), assistantSays('## Feature sign-off — #42\n\nAll gates passed.'), ...compaction]
  const left = [...started, typedCommand('core:diagnose'), ...compaction]
  const stopped = [typedCommand('core:feature-sign-off'), ...bashRun('p1', 'node /p/scripts/preflight.mjs --sign-off', true), JSON.stringify({ type: 'user', message: { role: 'user', content: 'Fix the flaky test first.' } }), ...compaction]

  // When each session starts again from its compaction
  const lines = [finished, left, stopped].map(signOffLineOf)

  // Then none names the sign-off's skills
  assert.deepEqual(lines, [undefined, undefined, undefined])
})

test('after a compaction in a sign-off whose user typed a review of decisions, or another skill before the next check, the context names it', () => {
  // Given sign-offs in their judging where the user typed /core:review-decisions, or /core:diagnose and the conductor then ran the check
  const started = [typedCommand('core:feature-sign-off'), skillCall('core:sign-off-judging')]
  const review = JSON.stringify({ type: 'user', message: { role: 'user', content: '<command-name>/core:review-decisions</command-name>\n<command-args>12</command-args>' } })
  const sessions = [
    [...started, review, assistantSays('Which of them do you want changed?'), ...compaction],
    [...started, typedCommand('core:diagnose'), ...bashRun('c1', 'node /p/scripts/sign-off.mjs check'), ...compaction],
  ]

  // When each session starts again from its compaction
  const lines = sessions.map(signOffLineOf)

  // Then each names the sign-off and its judging phase
  for (const line of lines) assert.match(line ?? '', /reload \/core:feature-sign-off and \/core:sign-off-judging with the Skill tool/)
})

test('a built-in command, the user’s yes to the upstream draft, or a background retro miner mid-sign-off leaves it running', () => {
  // Given sign-offs in their close phase where the user typed /context or /compact, answered yes to the upstream draft once the miner returned, or the miner was launched in the background, each then compacted
  const started = [typedCommand('core:feature-sign-off'), skillCall('core:sign-off-judging'), skillCall('core:sign-off-close')]
  const builtIn = (name) => JSON.stringify({ type: 'user', message: { role: 'user', content: `<command-name>/${name}</command-name>\n<command-message>${name}</command-message>` } })
  const sessions = [
    [...started, builtIn('context'), ...compaction],
    [...started, builtIn('compact'), ...compaction],
    [...started, ...agentRun('r1', 'core:retro-miner'), JSON.stringify({ type: 'user', message: { role: 'user', content: 'yes' } }), ...compaction],
    [...started, ...agentRun('r2', 'core:retro-miner'), ...compaction],
  ]

  // When each session starts again from its compaction
  const lines = sessions.map(signOffLineOf)

  // Then each names the sign-off and its close phase, the judging phase dropped once close began
  for (const line of lines) assert.match(line ?? '', /reload \/core:feature-sign-off and \/core:sign-off-close with the Skill tool/)
})

test('a failed read of the sign-off script, or an interruption, leaves a running sign-off running', () => {
  // Given sign-offs in their judging phase whose conductor grepped sign-off.mjs and found nothing, or whose user interrupted a tool call after a failed check, then answered, each then compacted
  const started = [typedCommand('core:feature-sign-off'), skillCall('core:sign-off-judging')]
  const interrupted = JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } })
  const sessions = [
    [...started, ...bashRun('g1', 'grep -n FIXED_CORE /p/scripts/sign-off.mjs', true), JSON.stringify({ type: 'user', message: { role: 'user', content: 'yes, go on' } }), ...compaction],
    [...started, ...bashRun('c1', 'node /p/scripts/sign-off.mjs check --plan /tmp/plan.json', true), interrupted, ...compaction],
  ]

  // When each session starts again from its compaction
  const lines = sessions.map(signOffLineOf)

  // Then each still names the sign-off and its judging phase
  for (const line of lines) assert.match(line ?? '', /reload \/core:feature-sign-off and \/core:sign-off-judging with the Skill tool/)
})

test('a sign-off started again after its preflight stopped it is running, with none of the stopped run’s phases', () => {
  // Given a sign-off whose preflight stopped it, after which the user fixed the machine and started it again, then compacted
  const lines = [typedCommand('core:feature-sign-off'), ...bashRun('p1', 'node /p/scripts/preflight.mjs --sign-off', true), JSON.stringify({ type: 'user', message: { role: 'user', content: 'Installed xvfb.' } }), typedCommand('core:feature-sign-off'), ...compaction]

  // When the session starts again from the compaction
  const line = signOffLineOf(lines)

  // Then only the sign-off itself is named
  assert.match(line ?? '', /reload \/core:feature-sign-off with the Skill tool, it where/)
})

test('reloading the sign-off after a compaction keeps the phases it invoked for the next compaction', () => {
  // Given a sign-off in its judging phase that compacted, reloaded core:feature-sign-off as the line asks, and compacted again
  const lines = [typedCommand('core:feature-sign-off'), skillCall('core:sign-off-judging'), ...compaction, skillCall('core:feature-sign-off'), ...compaction]

  // When the session starts again from the second compaction
  const line = signOffLineOf(lines)

  // Then the judging phase is still named
  assert.match(line ?? '', /reload \/core:feature-sign-off and \/core:sign-off-judging with the Skill tool/)
})

test('a prompt typed during a running sign-off, before its retro, leaves it running', () => {
  // Given a session in its sign-off whose user answered a question mid-run, then compacted
  const project = fixtureProject(kotlinConfig, ['acme-api'])
  const lines = [typedCommand('core:feature-sign-off'), skillCall('core:sign-off-judging'), JSON.stringify({ type: 'user', message: { role: 'user', content: 'Defer it to #15.' } }), ...compaction]

  // When the session starts again from the compaction
  const context = JSON.parse(startFrom(project, 'compact', lines).stdout).hookSpecificOutput.additionalContext

  // Then the sign-off's skills are still named
  assert.match(context, /reload \/core:feature-sign-off and \/core:sign-off-judging with the Skill tool/)
})

/** The context a session started in the adopted git project [dir] gets. */
const contextIn = (dir) => JSON.parse(runHook(dir, JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 's1', cwd: dir })).stdout).hookSpecificOutput.additionalContext

test('a session on a branch that names no issue is told that nothing is recorded for the retro, and which branches name one', () => {
  // Given an adopted project on feat/x
  const dir = gitProject({ '.claude/skrymer-ai.config.mjs': configOf('{}') })
  git(dir, 'switch', '-qc', 'feat/x')

  // When a session starts
  const context = contextIn(dir)

  // Then one line of its context says so, with the rule
  assert.equal(
    context.split('\n').at(-1),
    `- The branch \`feat/x\` names no issue, so no session ledger or event log is kept for the retro. Both are kept only on a branch that names its issue. ${BRANCH_RULE}`
  )
})

test('a session on a branch that names an issue, the default branch, a detached HEAD or a bot’s branch is told nothing of it', () => {
  // Given an adopted project on each of them, and one with no origin on main
  const on = (...args) => {
    const dir = gitProject({ '.claude/skrymer-ai.config.mjs': configOf('{}') })
    git(dir, 'switch', '-q', ...args)
    return dir
  }
  const local = on('main')
  git(local, 'remote', 'remove', 'origin')
  const projects = [on('-c', '42-cart'), on('main'), on('--detach'), on('-c', 'dependabot/x'), on('-c', 'renovate/x'), local]

  // When a session starts in each
  const contexts = projects.map(contextIn)

  // Then none has the line
  for (const context of contexts) assert.doesNotMatch(context, /names no issue/)
})
