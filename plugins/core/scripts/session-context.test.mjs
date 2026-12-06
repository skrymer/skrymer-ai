import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { tempDir } from './temp-dir.mjs'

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
