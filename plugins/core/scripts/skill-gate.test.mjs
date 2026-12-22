import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { tempDir } from './temp-dir.mjs'

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'skill-gate.mjs')

/** A temp project holding [config] as its project config and an empty directory per root. */
function fixtureProject(config, roots = []) {
  const dir = tempDir('skill-gate-project-')
  for (const root of roots) mkdirSync(join(dir, root), { recursive: true })
  if (config !== undefined) {
    mkdirSync(join(dir, '.claude'))
    writeFileSync(join(dir, '.claude', 'skrymer-ai.config.mjs'), config)
  }
  return dir
}

const kotlinConfig = (...roots) => `
import { defineConfig } from 'skrymer-ai'

export default defineConfig({
  stacks: { 'kotlin-spring': { roots: ${JSON.stringify(roots)} } },
})
`

/** One transcript line: an assistant turn invoking [skill] with the Skill tool. */
const skillCall = (skill) =>
  JSON.stringify({
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Skill', input: { skill } }] },
  })

const transcript = (...lines) => lines.join('\n') + '\n'

/** Runs the hook on a Write of [file] in [project], in a session whose transcript is [text]. */
function runHook(project, file, text = transcript()) {
  const transcriptPath = join(tempDir('skill-gate-session-'), 'session.jsonl')
  writeFileSync(transcriptPath, text)
  const result = spawnSync('node', [HOOK], {
    input: JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: 'Write',
      tool_input: { file_path: join(project, file), content: '' },
      transcript_path: transcriptPath,
    }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: project },
    encoding: 'utf8',
  })
  return { status: result.status, stdout: result.stdout }
}

test('a Kotlin test under a kotlin-spring root is denied until kotlin-spring:backend-testing is loaded', () => {
  // Given
  const project = fixtureProject(kotlinConfig('acme-api'), ['acme-api'])

  // When
  const { status, stdout } = runHook(project, 'acme-api/src/test/kotlin/com/acme/InvoiceTest.kt')

  // Then
  assert.equal(status, 0)
  const out = JSON.parse(stdout).hookSpecificOutput
  assert.equal(out.hookEventName, 'PreToolUse')
  assert.equal(out.permissionDecision, 'deny')
  assert.match(out.permissionDecisionReason, /\/kotlin-spring:backend-testing/)
  assert.match(out.permissionDecisionReason, /InvoiceTest\.kt/)
  assert.match(out.permissionDecisionReason, /\n\nIf this refusal from core's skill-gate is wrong, the user can run \/core:report to send it to skrymer-ai as an issue\.$/)
})

test('a project rule adds its skills on top of the pack defaults', () => {
  // Given
  const project = fixtureProject(
    `
import { defineConfig } from 'skrymer-ai'

export default defineConfig({
  stacks: { 'kotlin-spring': { roots: ['acme-api'] } },
  skills: {
    files: [
      {
        id: 'invoicing',
        path: /acme-api\\/src\\/.*\\/invoicing\\//,
        skills: ['invoicing-rules'],
        why: 'Invoices round the way the ledger does.',
      },
    ],
  },
})
`,
    ['acme-api']
  )

  // When
  const { stdout } = runHook(
    project,
    'acme-api/src/test/kotlin/com/acme/invoicing/InvoiceTest.kt',
    transcript(skillCall('kotlin-spring:backend-testing'))
  )

  // Then
  const reason = JSON.parse(stdout).hookSpecificOutput.permissionDecisionReason
  assert.match(reason, /\/invoicing-rules/)
  assert.doesNotMatch(reason, /backend-testing/)
})

test('Kotlin main source under a kotlin-spring root needs the playbook too, and the root anchors the path', () => {
  // Given
  const project = fixtureProject(kotlinConfig('acme-api', 'globex-worker'), ['acme-api', 'globex-worker'])

  // When
  const source = runHook(project, 'globex-worker/src/main/kotlin/com/globex/Scheduler.kt')
  const outsideRoots = runHook(project, 'initech-tools/src/main/kotlin/com/initech/Tool.kt')

  // Then
  assert.match(JSON.parse(source.stdout).hookSpecificOutput.permissionDecisionReason, /\/kotlin-spring:backend-dev/)
  assert.deepEqual(outsideRoots, { status: 0, stdout: '' })
})

test('a migration under a kotlin-spring root, versioned or the dev seed, needs the migration playbook and not the main-code one', () => {
  // Given a project with a kotlin-spring root
  const project = fixtureProject(kotlinConfig('acme-api'), ['acme-api'])

  // When a versioned migration and the dev seed are written with no skill loaded
  const reasons = ['acme-api/src/main/resources/db/migration/V3__add_invoice_due_on.sql', 'acme-api/src/main/resources/dev/db/migration/R__dev_seed.sql'].map(
    (file) => JSON.parse(runHook(project, file).stdout).hookSpecificOutput.permissionDecisionReason
  )

  // Then each asks for backend-migrations alone
  for (const reason of reasons) {
    assert.match(reason, /\/kotlin-spring:backend-migrations/)
    assert.doesNotMatch(reason, /backend-dev/)
  }
})

test('the dev profile file under a kotlin-spring root needs both the migration playbook and the main-code one', () => {
  // Given a project with a kotlin-spring root
  const project = fixtureProject(kotlinConfig('acme-api'), ['acme-api'])

  // When the dev profile that runs the seed is written, as properties and as YAML, with no skill loaded
  const reasons = ['acme-api/src/main/resources/application-dev.properties', 'acme-api/src/main/resources/application-dev.yml'].map(
    (file) => JSON.parse(runHook(project, file).stdout).hookSpecificOutput.permissionDecisionReason
  )

  // Then each asks for backend-migrations, for the seed it runs, and backend-dev, for the config it holds
  for (const reason of reasons) {
    assert.match(reason, /\/kotlin-spring:backend-migrations/)
    assert.match(reason, /\/kotlin-spring:backend-dev/)
  }
})

test('the main application config under a kotlin-spring root still needs the main-code playbook', () => {
  // Given a project with a kotlin-spring root
  const project = fixtureProject(kotlinConfig('acme-api'), ['acme-api'])

  // When the main application.yml is written with no skill loaded
  const reason = JSON.parse(runHook(project, 'acme-api/src/main/resources/application.yml').stdout).hookSpecificOutput.permissionDecisionReason

  // Then it asks for backend-dev
  assert.match(reason, /\/kotlin-spring:backend-dev/)
})

test('a worktree-scoped copy satisfies a project skill, but a plugin skill needs its own namespace', () => {
  // Given
  const project = fixtureProject(
    `
import { defineConfig } from 'skrymer-ai'

export default defineConfig({
  stacks: { 'kotlin-spring': { roots: ['acme-api'] } },
  skills: { files: [{ id: 'invoicing', path: /invoicing\\//, skills: ['invoicing-rules'], why: 'x' }] },
})
`,
    ['acme-api']
  )

  // When
  const { stdout } = runHook(
    project,
    'acme-api/src/main/kotlin/com/acme/invoicing/Invoice.kt',
    transcript(skillCall('.claude/worktrees/acme-slice:invoicing-rules'), skillCall('backend-dev'))
  )

  // Then
  const reason = JSON.parse(stdout).hookSpecificOutput.permissionDecisionReason
  assert.match(reason, /\/kotlin-spring:backend-dev/)
  assert.doesNotMatch(reason, /invoicing-rules/)
})

test('a write whose skills are all loaded passes silently', () => {
  // Given
  const project = fixtureProject(kotlinConfig('acme-api'), ['acme-api'])

  // When
  const result = runHook(
    project,
    'acme-api/src/test/kotlin/com/acme/InvoiceTest.kt',
    transcript(skillCall('kotlin-spring:backend-testing'))
  )

  // Then
  assert.deepEqual(result, { status: 0, stdout: '' })
})

test('a skill loaded before the last compaction no longer counts', () => {
  // Given
  const project = fixtureProject(kotlinConfig('acme-api'), ['acme-api'])
  const compaction = JSON.stringify({ type: 'system', subtype: 'compact_boundary' })

  // When
  const { stdout } = runHook(
    project,
    'acme-api/src/test/kotlin/com/acme/InvoiceTest.kt',
    transcript(skillCall('kotlin-spring:backend-testing'), compaction, '{not json')
  )

  // Then
  assert.equal(JSON.parse(stdout).hookSpecificOutput.permissionDecision, 'deny')
})

/** An invocation of [skill] with the Skill tool, and the text Claude Code loaded for it. */
const invocation = (skill, text, id = `toolu_${skill}`) => [
  JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Skill', input: { skill } }] } }),
  JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: `Launching skill: ${skill}` }] } }),
  JSON.stringify({ type: 'user', isMeta: true, sourceToolUseID: id, message: { role: 'user', content: [{ type: 'text', text }] } }),
]

/** A compaction whose summary is followed by Claude Code re-attaching each of [skills], `{ name, content }`. */
const compactedWith = (skills) => [
  JSON.stringify({ type: 'system', subtype: 'compact_boundary' }),
  JSON.stringify({ type: 'user', isCompactSummary: true, message: { role: 'user', content: 'Summary' } }),
  JSON.stringify({ type: 'attachment', attachment: { type: 'invoked_skills', skills: skills.map(({ name, content }) => ({ name, path: `plugin:${name}`, content })) } }),
]

const PLAYBOOK = 'Base directory for this skill: /plugins/kotlin-spring/skills/backend-testing\n\n# Backend\n\nThe five test layers.\n'

test('a skill Claude Code re-attached whole after a compaction still counts', () => {
  // Given a session that loaded the playbook, then compacted, with the playbook re-attached word for word
  const project = fixtureProject(kotlinConfig('acme-api'), ['acme-api'])
  const lines = [...invocation('kotlin-spring:backend-testing', PLAYBOOK), ...compactedWith([{ name: 'kotlin-spring:backend-testing', content: PLAYBOOK }])]

  // When it writes a gated file
  const result = runHook(project, 'acme-api/src/test/kotlin/com/acme/InvoiceTest.kt', transcript(...lines))

  // Then the write passes silently
  assert.deepEqual(result, { status: 0, stdout: '' })
})

test('a skill re-attached cut short, or not re-attached, no longer counts', () => {
  // Given one session whose re-attached playbook was truncated, and one whose compaction re-attached another skill only
  const project = fixtureProject(kotlinConfig('acme-api'), ['acme-api'])
  const truncated = [...invocation('kotlin-spring:backend-testing', PLAYBOOK), ...compactedWith([{ name: 'kotlin-spring:backend-testing', content: `${PLAYBOOK.slice(0, 40)}\n\n[... skill content truncated for compaction]` }])]
  const dropped = [...invocation('kotlin-spring:backend-testing', PLAYBOOK), ...invocation('core:tdd', 'TDD'), ...compactedWith([{ name: 'core:tdd', content: 'TDD' }])]

  // When each writes a gated file
  const outputs = [truncated, dropped].map((lines) => runHook(project, 'acme-api/src/test/kotlin/com/acme/InvoiceTest.kt', transcript(...lines)).stdout)

  // Then both are denied
  for (const stdout of outputs) assert.equal(JSON.parse(stdout).hookSpecificOutput.permissionDecision, 'deny')
})

test('a skill the user typed, then Claude Code re-attached whole, still counts', () => {
  // Given a session where the user typed the playbook's command, then compacted with it re-attached word for word
  const project = fixtureProject(kotlinConfig('acme-api'), ['acme-api'])
  const typed = [
    JSON.stringify({ type: 'user', uuid: 'u1', message: { role: 'user', content: '<command-name>/kotlin-spring:backend-testing</command-name>' } }),
    JSON.stringify({ type: 'user', uuid: 'u2', parentUuid: 'u1', isMeta: true, message: { role: 'user', content: [{ type: 'text', text: PLAYBOOK }] } }),
  ]
  const lines = [...typed, JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: 'ok' } }), ...compactedWith([{ name: 'kotlin-spring:backend-testing', content: PLAYBOOK }])]

  // When it writes a gated file
  const result = runHook(project, 'acme-api/src/test/kotlin/com/acme/InvoiceTest.kt', transcript(...lines))

  // Then the write passes silently
  assert.deepEqual(result, { status: 0, stdout: '' })
})

test('a later meta entry on the same tool use does not replace the text the invocation loaded', () => {
  // Given an invocation whose loaded text is followed by a reminder on the same tool use, then a whole re-attachment
  const project = fixtureProject(kotlinConfig('acme-api'), ['acme-api'])
  const reminder = JSON.stringify({ type: 'user', isMeta: true, sourceToolUseID: 'toolu_kotlin-spring:backend-testing', message: { role: 'user', content: [{ type: 'text', text: 'a reminder' }] } })
  const lines = [...invocation('kotlin-spring:backend-testing', PLAYBOOK), reminder, ...compactedWith([{ name: 'kotlin-spring:backend-testing', content: PLAYBOOK }])]

  // When it writes a gated file
  const result = runHook(project, 'acme-api/src/test/kotlin/com/acme/InvoiceTest.kt', transcript(...lines))

  // Then the write passes silently
  assert.deepEqual(result, { status: 0, stdout: '' })
})

test('a malformed re-attachment is skipped, so the gate still judges the write', () => {
  // Given a compaction whose re-attachment holds a null and a skill without text
  const project = fixtureProject(kotlinConfig('acme-api'), ['acme-api'])
  const broken = JSON.stringify({ type: 'attachment', attachment: { type: 'invoked_skills', skills: [null, { name: 'kotlin-spring:backend-testing' }] } })
  const lines = [...invocation('kotlin-spring:backend-testing', PLAYBOOK), JSON.stringify({ type: 'system', subtype: 'compact_boundary' }), broken]

  // When it writes a gated file
  const { stdout } = runHook(project, 'acme-api/src/test/kotlin/com/acme/InvoiceTest.kt', transcript(...lines))

  // Then it is denied rather than let through
  assert.equal(JSON.parse(stdout).hookSpecificOutput.permissionDecision, 'deny')
})

test('a skill re-attached whole at two compactions in a row still counts after the second', () => {
  // Given a session that loaded the playbook and compacted twice, each time re-attaching it whole
  const project = fixtureProject(kotlinConfig('acme-api'), ['acme-api'])
  const reattached = compactedWith([{ name: 'kotlin-spring:backend-testing', content: PLAYBOOK }])
  const lines = [...invocation('kotlin-spring:backend-testing', PLAYBOOK), ...reattached, JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: 'ok' } }), ...reattached]

  // When it writes a gated file
  const result = runHook(project, 'acme-api/src/test/kotlin/com/acme/InvoiceTest.kt', transcript(...lines))

  // Then the write passes silently
  assert.deepEqual(result, { status: 0, stdout: '' })
})

test("a subagent's write is judged by the skills the subagent loaded, not its parent's", () => {
  // Given
  const project = fixtureProject(kotlinConfig('acme-api'), ['acme-api'])
  const session = tempDir('skill-gate-session-')
  const parent = join(session, 'session.jsonl')
  writeFileSync(parent, transcript())
  mkdirSync(join(session, 'session', 'subagents'), { recursive: true })
  writeFileSync(join(session, 'session', 'subagents', 'agent-a1b2.jsonl'), transcript(skillCall('kotlin-spring:backend-testing')))
  const hook = (agentId) =>
    spawnSync('node', [HOOK], {
      input: JSON.stringify({
        tool_name: 'Write',
        tool_input: { file_path: join(project, 'acme-api/src/test/kotlin/com/acme/InvoiceTest.kt') },
        transcript_path: parent,
        agent_id: agentId,
      }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: project },
      encoding: 'utf8',
    }).stdout

  // When
  const subagent = hook('a1b2')
  const parentSession = hook(undefined)

  // Then
  assert.equal(subagent, '')
  assert.match(parentSession, /"permissionDecision":"deny"/)
})

test('a project with no config is never blocked', () => {
  // Given
  const unadopted = fixtureProject(undefined, ['acme-api'])

  // When
  const result = runHook(unadopted, 'acme-api/src/test/kotlin/com/acme/InvoiceTest.kt')

  // Then
  assert.deepEqual(result, { status: 0, stdout: '' })
})

test('a config that fails validation lets the write through but tells the user why the gate is off', () => {
  // Given
  const misconfigured = fixtureProject(kotlinConfig('globex-api'), ['acme-api'])

  // When
  const { status, stdout } = runHook(misconfigured, 'acme-api/src/test/kotlin/com/acme/InvoiceTest.kt')

  // Then
  assert.equal(status, 0)
  const out = JSON.parse(stdout)
  assert.equal(out.hookSpecificOutput, undefined)
  assert.match(out.systemMessage, /skill gate is off/)
  assert.match(out.systemMessage, /"globex-api" does not exist/)
})

test('a transcript it cannot read lets the write through', () => {
  // Given
  const project = fixtureProject(kotlinConfig('acme-api'), ['acme-api'])

  // When
  const result = spawnSync('node', [HOOK], {
    input: JSON.stringify({
      tool_name: 'Write',
      tool_input: { file_path: join(project, 'acme-api/src/test/kotlin/com/acme/InvoiceTest.kt') },
      transcript_path: '/nonexistent/session.jsonl',
    }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: project },
    encoding: 'utf8',
  })

  // Then
  assert.equal(result.status, 0)
  assert.equal(result.stdout, '')
})

test('a skill the user loaded by typing its slash command counts as loaded', () => {
  // Given
  const project = fixtureProject(kotlinConfig('acme-api'), ['acme-api'])
  const typedCommand = JSON.stringify({
    type: 'user',
    message: {
      role: 'user',
      content: '<command-message>kotlin-spring:backend-testing</command-message>\n<command-name>/kotlin-spring:backend-testing</command-name>',
    },
  })

  // When
  const result = runHook(project, 'acme-api/src/test/kotlin/com/acme/InvoiceTest.kt', transcript(typedCommand))

  // Then
  assert.deepEqual(result, { status: 0, stdout: '' })
})

test('a single-module project can name its own directory as the root, with or without a trailing slash', () => {
  // Given
  const dotRoot = fixtureProject(kotlinConfig('.'))
  const slashRoot = fixtureProject(kotlinConfig('acme-api/'), ['acme-api'])

  // When
  const results = [
    runHook(dotRoot, 'src/test/kotlin/com/acme/InvoiceTest.kt'),
    runHook(slashRoot, 'acme-api/src/test/kotlin/com/acme/InvoiceTest.kt'),
  ]

  // Then
  for (const { stdout } of results) assert.equal(JSON.parse(stdout).hookSpecificOutput.permissionDecision, 'deny')
})

test("a desktop app's backend guards are denied until the desktop local API skill is loaded beside the backend playbook", () => {
  // Given a desktop app's project, its backend beside the shell, with the backend playbook loaded
  const project = fixtureProject(
    `
import { defineConfig } from 'skrymer-ai'

export default defineConfig({
  stacks: { 'kotlin-spring': { roots: ['backend'] }, desktop: { roots: ['desktop'] } },
})
`,
    ['backend', 'desktop']
  )

  // When the backend's local API filter is written
  const { stdout } = runHook(project, 'backend/src/main/kotlin/com/acme/desk/localapi/LocalRequestFilter.kt', transcript(skillCall('kotlin-spring:backend-dev')))

  // Then the write is refused, naming the desktop pack's local API skill
  const out = JSON.parse(stdout).hookSpecificOutput
  assert.equal(out.permissionDecision, 'deny')
  assert.match(out.permissionDecisionReason, /\/desktop:desktop-local-api/)
})

test('a file outside the project is not gated, even under a directory named like a root', () => {
  // Given
  const project = fixtureProject(kotlinConfig('acme-api'), ['acme-api'])
  const elsewhere = tempDir('globex-')

  // When
  const result = runHook(project, `../${elsewhere.split('/').pop()}/acme-api/src/test/kotlin/Other.kt`)

  // Then
  assert.deepEqual(result, { status: 0, stdout: '' })
})

test("another plugin's skill of the same name does not satisfy a project skill", () => {
  // Given
  const project = fixtureProject(
    `
import { defineConfig } from 'skrymer-ai'

export default defineConfig({
  skills: { files: [{ id: 'billing', path: /billing\\//, skills: ['billing-rules'], why: 'x' }] },
})
`
  )

  // When
  const { stdout } = runHook(project, 'billing/Invoice.kt', transcript(skillCall('initech:billing-rules')))

  // Then
  assert.match(JSON.parse(stdout).hookSpecificOutput.permissionDecisionReason, /\/billing-rules/)
})

const e2eConfig = `
import { defineConfig } from 'skrymer-ai'

export default defineConfig({
  stacks: { react: { roots: ['acme-web'] }, 'web-e2e': { roots: ['acme-web'] } },
})
`

test('a Playwright spec under a web-e2e root is denied until the e2e playbook, MSW and TDD skills are loaded', () => {
  // Given a project with a web-e2e root at acme-web/
  const project = fixtureProject(e2eConfig, ['acme-web'])

  // When a spec under its e2e/ is written with no skill loaded
  const { stdout } = runHook(project, 'acme-web/e2e/invoices.spec.ts')

  // Then the denial names all three skills
  const reason = JSON.parse(stdout).hookSpecificOutput.permissionDecisionReason
  assert.match(reason, /\/web-e2e:e2e-testing and \/web-e2e:msw and \/core:tdd/)
})

test('a mock handler under a web-e2e root is denied until web-e2e:msw is loaded, and allowed once it is', () => {
  // Given a project with a web-e2e root at acme-web/
  const project = fixtureProject(e2eConfig, ['acme-web'])
  const handler = 'acme-web/test/mocks/handlers/invoices.ts'

  // When a handler is written before and after the MSW skill loads
  const denied = runHook(project, handler)
  const allowed = runHook(project, handler, transcript(skillCall('web-e2e:msw')))

  // Then the first is denied naming the MSW skill, and the second passes
  assert.match(JSON.parse(denied.stdout).hookSpecificOutput.permissionDecisionReason, /\/web-e2e:msw with the Skill tool/)
  assert.equal(allowed.stdout, '')
})

test('e2e support code under a web-e2e root needs only the e2e playbook', () => {
  // Given
  const project = fixtureProject(e2eConfig, ['acme-web'])

  // When
  const { stdout } = runHook(project, 'acme-web/e2e/support/fixtures.ts', transcript(skillCall('web-e2e:e2e-testing')))

  // Then
  assert.equal(stdout, '')
})

const reactConfig = `
import { defineConfig } from 'skrymer-ai'

export default defineConfig({
  stacks: { react: { roots: ['acme-web'] } },
})
`

test('a React component test under a react root is denied until react:component-testing and react:frontend-dev are loaded', () => {
  // Given a project with a react root at acme-web/
  const project = fixtureProject(reactConfig, ['acme-web'])

  // When a component test beside its component is written with no skill loaded
  const { stdout } = runHook(project, 'acme-web/src/components/InvoiceList.test.tsx')

  // Then the denial names the component-testing skill and the playbook
  const reason = JSON.parse(stdout).hookSpecificOutput.permissionDecisionReason
  assert.match(reason, /\/react:component-testing and \/react:frontend-dev/)
})

test('a React component test under a react root is allowed once its skills are loaded', () => {
  // Given a project with a react root at acme-web/
  const project = fixtureProject(reactConfig, ['acme-web'])

  // When a component test is written with both skills loaded
  const { status, stdout } = runHook(
    project,
    'acme-web/src/components/InvoiceList.test.tsx',
    transcript(skillCall('react:component-testing'), skillCall('react:frontend-dev'))
  )

  // Then the write passes
  assert.equal(status, 0)
  assert.equal(stdout, '')
})

test('a Playwright spec under a react root is not a component test', () => {
  // Given a project with a react root at acme-web/
  const project = fixtureProject(reactConfig, ['acme-web'])

  // When a spec under its e2e/ is written with no skill loaded
  const { stdout } = runHook(project, 'acme-web/e2e/invoices.spec.ts')

  // Then the react pack asks for nothing
  assert.equal(stdout, '')
})

test('a react root at the project top claims only its own src/, not one deeper in another stack', () => {
  // Given a project whose react root is the top, with a Kotlin service below it
  const project = fixtureProject(
    `
import { defineConfig } from 'skrymer-ai'

export default defineConfig({
  stacks: { react: { roots: ['.'] } },
})
`,
    ['api']
  )

  // When a Kotlin file under the service's own src/ is written with no skill loaded
  const { stdout } = runHook(project, 'api/src/main/kotlin/Invoice.kt')

  // Then the react pack asks for nothing
  assert.equal(stdout, '')
})

test('a Playwright spec under a react root’s tests/ is not a component test', () => {
  // Given a project with a react root at acme-web/
  const project = fixtureProject(reactConfig, ['acme-web'])

  // When a spec under tests/, Playwright's default test directory, is written with no skill loaded
  const { stdout } = runHook(project, 'acme-web/tests/invoices.spec.ts')

  // Then the react pack asks for nothing
  assert.equal(stdout, '')
})
