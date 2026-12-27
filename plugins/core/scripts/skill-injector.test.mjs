import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { MARKETPLACE_PACKS } from './marketplace-packs.mjs'
import { tempDir } from './temp-dir.mjs'

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'skill-injector.mjs')

/** A temp project holding [config] as its project config and an empty directory per root. */
function fixtureProject(config, roots = []) {
  const dir = tempDir('skill-injector-project-')
  for (const root of roots) mkdirSync(join(dir, root), { recursive: true })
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

const invoicingRule = `{ id: 'invoicing', pattern: /\\binvoic\\w*/i, skills: ['invoicing-rules'], why: 'money rounds half up.' }`

/** Runs the hook on [input] in [project], returning its exit status and stdout. */
function runHook(project, input) {
  const result = spawnSync('node', [HOOK], {
    input,
    env: { ...process.env, CLAUDE_PROJECT_DIR: project },
    encoding: 'utf8',
  })
  return { status: result.status, stdout: result.stdout }
}

const submit = (prompt) => JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt })

/** The context the hook injected for [prompt], or '' when it stayed silent. */
function injected(project, prompt) {
  const { stdout } = runHook(project, submit(prompt))
  return stdout ? JSON.parse(stdout).hookSpecificOutput.additionalContext : ''
}

/** How many reminders the event logs of [project] hold. */
function loggedReminders(project) {
  const files = readdirSync(join(project, '.git'), { recursive: true }).filter((path) => path.endsWith('.jsonl'))
  return files.flatMap((path) => readFileSync(join(project, '.git', path), 'utf8').split('\n')).filter((line) => line.includes('"skills-injected"')).length
}

test('a prompt matching a project rule injects its skill with the rule’s reason', () => {
  // Given
  const project = fixtureProject(configOf(`{ skills: { prompts: [${invoicingRule}] } }`))

  // When
  const { status, stdout } = runHook(project, submit('Round the Acme invoice totals'))

  // Then
  assert.equal(status, 0)
  const output = JSON.parse(stdout)
  assert.equal(output.hookSpecificOutput.hookEventName, 'UserPromptSubmit')
  assert.match(output.hookSpecificOutput.additionalContext, /^- \/invoicing-rules — money rounds half up\.$/m)
})

test('rules naming one skill merge into one reminder keeping every reason, and no prompt gets more than three', () => {
  // Given
  const rules = [
    `{ id: 'a', pattern: /acme/i, skills: ['invoicing-rules'], why: 'first reason.' }`,
    `{ id: 'b', pattern: /acme/i, skills: ['invoicing-rules', 'tax-rules'], why: 'second reason.' }`,
    `{ id: 'c', pattern: /acme/i, skills: ['ledger-rules'], why: 'x.' }`,
    `{ id: 'd', pattern: /acme/i, skills: ['payroll-rules'], why: 'x.' }`,
  ]
  const project = fixtureProject(configOf(`{ skills: { prompts: [${rules.join(', ')}] } }`))

  // When
  const context = injected(project, 'Tidy up the Acme module')

  // Then
  const lines = context.split('\n').filter((line) => line.startsWith('- '))
  assert.deepEqual(lines, [
    '- /invoicing-rules — first reason. Also second reason.',
    '- /tax-rules — second reason.',
    '- /ledger-rules — x.',
  ])
})

test('a skill the prompt already invokes is not reminded of', () => {
  // Given
  const rules = `{ id: 'a', pattern: /acme/i, skills: ['invoicing-rules', 'core:tdd'], why: 'x.' }`
  const project = fixtureProject(configOf(`{ skills: { prompts: [${rules}] } }`))

  // When
  const context = injected(project, '/core:tdd fix the Acme rounding')

  // Then
  assert.doesNotMatch(context, /\/core:tdd/)
  assert.match(context, /^- \/invoicing-rules — x\.$/m)
})

test('a plugin skill typed by its short name counts as invoked', () => {
  // Given
  const project = fixtureProject(configOf(`{}`))

  // When
  const context = injected(project, '/tdd add a failing test for the Acme refund')

  // Then
  assert.doesNotMatch(context, /\/core:tdd/)
})

test('a worktree-scoped project rule says once to invoke the worktree’s scoped copy, however many of its rules matched', () => {
  // Given
  const rules = [
    `{ id: 'a', pattern: /acme/i, skills: ['acme-dev'], why: 'first.', worktreeScoped: true }`,
    `{ id: 'b', pattern: /acme/i, skills: ['acme-dev'], why: 'second.', worktreeScoped: true }`,
    `{ id: 'c', pattern: /acme/i, skills: ['invoicing-rules'], why: 'x.' }`,
  ]
  const project = fixtureProject(configOf(`{ skills: { prompts: [${rules.join(', ')}] } }`))

  // When
  const context = injected(project, 'Start on the Acme slice')

  // Then
  assert.match(context, /^- \/acme-dev — first\. Also second\. In a worktree, invoke its scoped copy\.$/m)
  assert.match(context, /^- \/invoicing-rules — x\.$/m)
})

test('an invalid config lets the prompt through and tells the user why no skills were injected', () => {
  // Given a config naming a pack that is not installed
  const project = fixtureProject(configOf(`{ stacks: { 'acme-stack': { roots: ['.'] } } }`))

  // When a prompt is submitted
  const { status, stdout } = runHook(project, submit('Fix the Acme tests'))

  // Then the prompt passes and the user is told why the injector is off
  assert.equal(status, 0)
  assert.deepEqual(JSON.parse(stdout), {
    systemMessage:
      `skrymer-ai: the skill injector is off until the project config is fixed:\nstacks: there is no pack "acme-stack". Packs available: ${MARKETPLACE_PACKS}.`,
  })
})

test('a bad tracker block leaves the reminders on', () => {
  // Given
  const project = fixtureProject(configOf(`{ tracker: { kind: 'jira' }, skills: { prompts: [${invoicingRule}] } }`))

  // When
  const context = injected(project, 'Round the Acme invoice totals')

  // Then
  assert.match(context, /^- \/invoicing-rules — /m)
})

test('a backend test prompt in a kotlin-spring project reaches both the testing playbook and core:tdd', () => {
  // Given
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] } } }`), ['acme-api'])

  // When
  const context = injected(project, 'Add a MockMvc case for the Acme refund endpoint')

  // Then
  assert.match(context, /^- \/kotlin-spring:backend-testing — /m)
  assert.match(context, /^- \/core:tdd — /m)
})

test('a frontend feature prompt in a react project reaches the frontend playbook', () => {
  // Given a project with a react root
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'] } } }`), ['acme-web'])

  // When a prompt asks for a component
  const context = injected(project, 'Build the Acme invoice list component with TanStack Query')

  // Then the frontend playbook is suggested
  assert.match(context, /^- \/react:frontend-dev — /m)
})

test('a broad rule fills the reminder cap only after the specific rules of every pack', () => {
  // Given a project with a react root and a web-e2e root, the default React setup
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'] }, 'web-e2e': { roots: ['acme-web'] } } }`), ['acme-web'])

  // When a component-test prompt also asks to mock the API, and an e2e prompt names a React page
  const unit = injected(project, 'Add a Vitest test for the Acme invoice form React component and mock the API')
  const e2e = injected(project, 'Write a Playwright test for the Acme React login page that mocks the API response')

  // Then the specific skills keep their places and the broad frontend playbook is left out
  for (const skill of ['react:component-testing', 'core:tdd', 'web-e2e:msw']) assert.match(unit, new RegExp(`^- /${skill} — `, 'm'))
  for (const skill of ['web-e2e:e2e-testing', 'web-e2e:msw']) assert.match(e2e, new RegExp(`^- /${skill} — `, 'm'))
  assert.doesNotMatch(unit + e2e, /react:frontend-dev/)
})

test('the frontend playbook is not suggested for react the verb or for backend components', () => {
  // Given a project with a react root
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'] } } }`), ['acme-web'])

  // When prompts use react as a verb, or name a Spring component
  const verb = runHook(project, submit('How should we react when the Acme payment webhook fails?')).stdout
  const spring = runHook(project, submit('Add a Spring component that backs the Acme invoice list endpoint')).stdout

  // Then neither suggests the frontend playbook
  assert.doesNotMatch(verb + spring, /react:frontend-dev/)
})

test('a hook or a screen prompt in a react project reaches the frontend playbook', () => {
  // Given a project with a react root
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'] } } }`), ['acme-web'])

  // When prompts ask for a hook and for a screen
  const hook = injected(project, 'Add a useInvoices hook that fetches the Acme invoices')
  const screen = injected(project, 'Add a settings screen with a form for the Acme profile')

  // Then each suggests the frontend playbook
  for (const context of [hook, screen]) assert.match(context, /^- \/react:frontend-dev — /m)
})

test('a schema change prompt in a kotlin-spring project reaches the migration playbook', () => {
  // Given a project with a kotlin-spring root
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] } } }`), ['acme-api'])

  // When a prompt asks for a new column
  const context = injected(project, 'Add a due_on column to the Acme invoice table')

  // Then the migration playbook is suggested
  assert.match(context, /^- \/kotlin-spring:backend-migrations — /m)
})

test('a schema change in any common phrasing in a kotlin-spring project reaches the migration playbook', () => {
  // Given a project with a kotlin-spring root
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] } } }`), ['acme-api'])

  // When prompts ask for a table, key, index, constraint, rename, column or migration, with and without the word
  const contexts = [
    'Create an invoices table with a sku and a price',
    'Add a foreign key from invoice to customer',
    'Add an index to products.sku',
    'Add a not-null constraint to invoice.due_on',
    'Rename the customer table to client',
    'Add a migration that adds a discontinued column to products',
    'Add a discontinued column to products',
    'Drop the price column',
    'Write a migration for the refunds table',
    'Add a new migration',
    'Change the schema so invoices have a due date',
    'Migrate the price column to numeric',
  ].map((prompt) => injected(project, prompt))

  // Then each suggests the migration playbook
  for (const context of contexts) assert.match(context, /^- \/kotlin-spring:backend-migrations — /m)
})

test('a UI table, a non-database schema or index, a test seed or a framework migration suggests no migration playbook', () => {
  // Given a project with a kotlin-spring root
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] } } }`), ['acme-api'])

  // When prompts name a frontend table or column, a zod or JSON schema, a tab or z-index, a not-null assertion, a test's seed and a framework migration
  const contexts = [
    'The Acme React invoice table in src/InvoiceTable.tsx needs a "Due on" column after the total',
    'Add a Status column to the orders table in OrdersTable.tsx',
    'Add a sortable table to the invoices page',
    'Create a data table for the invoices page',
    'Add a zod schema for the invoice form',
    'Add a JSON schema for the webhook payload',
    'Add a tab index to the close button',
    'Raise the z-index on the dropdown',
    'Remove the not-null assertion on the invoice total',
    'Write a property-based test with a fixed seed',
    'Upgrade to Spring Boot 4 following the migration guide',
    'Plan the Spring Boot migration',
    'Migrate to Kotlin 2',
  ].map((prompt) => injected(project, prompt))

  // Then none suggests the migration playbook
  for (const context of contexts) assert.doesNotMatch(context, /kotlin-spring:backend-migrations/)
})

test('a backend feature prompt in a kotlin-spring project reaches the main-code playbook', () => {
  // Given a project with a kotlin-spring root
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] } } }`), ['acme-api'])

  // When prompts ask for an endpoint by name and by its route in either case, a service, a controller, Spring config and a scheduled job
  const contexts = [
    'Add a REST endpoint that cancels an Acme invoice',
    'Add a GET /invoices endpoint',
    'add a get /invoices endpoint',
    'Add a service that computes the invoice total',
    'Add a controller that lists invoices',
    'Configure Spring to log SQL',
    'Add a Spring @Scheduled job that closes overdue invoices nightly',
  ].map((prompt) => injected(project, prompt))

  // Then each suggests the main-code playbook
  for (const context of contexts) assert.match(context, /^- \/kotlin-spring:backend-dev — /m)
})

test('a spring animation, a form Controller, a lowercase delete, a field on a component or a frontend service suggests no main-code playbook', () => {
  // Given a project with a kotlin-spring root
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] } } }`), ['acme-api'])

  // When prompts use "spring", "Controller", "delete /", a flag or field on a PascalCase name, and "service" in the frontend
  const contexts = [
    'Use a spring animation on the drawer',
    'Wrap the select in a react-hook-form Controller',
    'delete /tmp files',
    'Add an email field to SignupForm',
    'Add a disabled flag to Button',
    'Add a loading property to SubmitButton',
    'Add a dark-mode attribute to Theme',
    'Add a debounce field to SearchInput',
    'Add a new-checkout flag to LaunchDarkly',
    'Add a service that wraps fetch for the invoices API in the frontend',
    'Add a service to the React app that loads the invoices',
  ].map((prompt) => injected(project, prompt))

  // Then none suggests the main-code playbook
  for (const context of contexts) assert.doesNotMatch(context, /kotlin-spring:backend-dev/)
})

test('a migration-plus-test prompt in a kotlin-spring project keeps core:tdd within the reminder cap', () => {
  // Given a project with a kotlin-spring root
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] } } }`), ['acme-api'])

  // When a prompt names a migration, a Spring endpoint and its tests
  const context = injected(project, 'Write a Flyway migration for the Acme refunds table, the Spring endpoint and its backend tests')

  // Then the testing playbook, core:tdd and the migration playbook fill the three reminders
  assert.match(context, /^- \/kotlin-spring:backend-testing — /m)
  assert.match(context, /^- \/core:tdd — /m)
  assert.match(context, /^- \/kotlin-spring:backend-migrations — /m)
})

test('the broad main-code rule gives up its reminder to a core skill, never the other way round', () => {
  // Given a project with a kotlin-spring root
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] } } }`), ['acme-api'])

  // When a prompt names a backend test, the Spring Boot endpoint it covers and a handoff, four skills for three reminders
  const context = injected(project, 'Add a MockMvc test for the Spring Boot invoice endpoint, then write a handoff for the next session')

  // Then the testing playbook, core:tdd and core:handoff keep their places and the broad main-code playbook is left out
  for (const skill of ['kotlin-spring:backend-testing', 'core:tdd', 'core:handoff']) assert.match(context, new RegExp(`^- /${skill} — `, 'm'))
  assert.doesNotMatch(context, /kotlin-spring:backend-dev/)
})

test('a frontend copy prompt in a kotlin-spring project suggests no backend playbook', () => {
  // Given a project with a kotlin-spring root
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] } } }`), ['acme-api'])

  // When prompts ask for a wording change on a page and for a page to call an endpoint
  const contexts = ['Change the Acme invoice page heading to say Invoices due', 'Call the invoices endpoint from the Acme React page'].map((prompt) => injected(project, prompt))

  // Then nothing from the kotlin-spring pack is suggested
  for (const context of contexts) assert.doesNotMatch(context, /kotlin-spring:/)
})

test('core’s own rules apply in any configured project: a planning prompt is sent to grill-with-docs, not plan mode', () => {
  // Given
  const project = fixtureProject(configOf(`{}`))

  // When
  const context = injected(project, 'How should we split the Globex importer?')

  // Then
  assert.match(context, /^- \/core:grill-with-docs — .*never with EnterPlanMode\/ExitPlanMode\.$/m)
})

test('an ordinary prompt, a project without a config, and an empty prompt inject nothing', () => {
  // Given
  const configured = fixtureProject(configOf(`{ skills: { prompts: [${invoicingRule}] } }`))
  const unconfigured = fixtureProject(undefined)

  // When
  const outputs = [
    runHook(configured, submit('What does the Initech README say?')).stdout,
    runHook(unconfigured, submit('Fix the failing invoice test')).stdout,
    runHook(configured, submit('   ')).stdout,
  ]

  // Then
  assert.deepEqual(outputs, ['', '', ''])
})

const HANDED_BACK = '<agent-message from="a1b2">\nThe Acme invoice test fails: the totals round down.\n</agent-message>'

/** What the harness submits as a prompt though nobody typed it, by what it is. */
const HARNESS_PROMPTS = {
  'a hand-back': `Another Claude session sent a message:\n${HANDED_BACK}`,
  'a hand-back without its first line': HANDED_BACK,
  'a task notification': '<task-notification>\n<task-id>b7</task-id>\n<summary>Background command "Run the invoice tests" failed</summary>\n</task-notification>',
}

for (const [what, prompt] of Object.entries(HARNESS_PROMPTS)) {
  test(`${what} that mentions a skill's subject injects nothing and logs nothing, with white space ahead of it too`, () => {
    // Given a project in git, whose event log the hook writes to
    const project = fixtureProject(configOf(`{ skills: { prompts: [${invoicingRule}] } }`))
    spawnSync('git', ['init', '-q', '-b', '7-invoices'], { cwd: project })

    // When the harness submits it
    const outputs = [prompt, `\n  ${prompt}`].map((each) => runHook(project, submit(each)).stdout)

    // Then the hook says nothing, and no reminder is logged
    assert.deepEqual(outputs, ['', ''])
    assert.equal(loggedReminders(project), 0)
  })
}

test('a prompt of the user that quotes a hand-back or a notification after words of its own gets its reminder', () => {
  // Given
  const project = fixtureProject(configOf(`{ skills: { prompts: [${invoicingRule}] } }`))
  spawnSync('git', ['init', '-q', '-b', '7-invoices'], { cwd: project })

  // When
  const contexts = Object.values(HARNESS_PROMPTS).map((quoted) => injected(project, `Fix what this says:\n${quoted}`))

  // Then each is reminded, and each reminder is logged
  for (const context of contexts) assert.match(context, /invoicing-rules/)
  assert.equal(loggedReminders(project), contexts.length)
})

test('unreadable input fails open instead of blocking the prompt', () => {
  // Given
  const project = fixtureProject(configOf(`{}`))

  // When
  const { status, stdout } = runHook(project, 'not json')

  // Then
  assert.equal(status, 0)
  assert.equal(stdout, '')
})

test('an e2e prompt in a web-e2e project is reminded of the e2e playbook', () => {
  // Given
  const project = fixtureProject(configOf(`{ stacks: { 'web-e2e': { roots: ['acme-web'] } } }`), ['acme-web'])

  // When
  const context = injected(project, 'Write a Playwright check that the Acme invoice list loads')

  // Then
  assert.match(context, /^- \/web-e2e:e2e-testing — /m)
})

/** A desktop app's project, its stacks in the order the wizard checks them: the SPA, its e2e pack, the backend, the shell. */
const desktopProject = () =>
  fixtureProject(
    configOf(`{ stacks: { react: { roots: ['frontend'] }, 'web-e2e': { roots: ['frontend'] }, 'kotlin-spring': { roots: ['backend'] }, desktop: { roots: ['desktop'] } } }`),
    ['frontend', 'backend', 'desktop']
  )

test('a backup prompt in a desktop project reaches the desktop data skill', () => {
  // Given a desktop app's project
  const project = desktopProject()

  // When a prompt asks for a nightly backup
  const context = injected(project, 'Back up the Acme notes every night before the cleanup job runs')

  // Then the data skill is suggested
  assert.match(context, /^- \/desktop:desktop-data — /m)
})

test('a prompt letting a script call a desktop app reaches the local API skill', () => {
  // Given a desktop app's project
  const project = desktopProject()

  // When a prompt asks for a script on the same PC to call the backend
  const context = injected(project, 'Let a Python script on the same PC list the Acme orders with an API key')

  // Then the local API skill is suggested
  assert.match(context, /^- \/desktop:desktop-local-api — /m)
})

test('a desktop e2e prompt that needs seeded rows reaches the desktop e2e skill beside the e2e playbook', () => {
  // Given a desktop app's project
  const project = desktopProject()

  // When a prompt asks for a Playwright test starting with notes
  const context = injected(project, 'The Acme Playwright test needs three notes seeded before the main window opens')

  // Then the desktop e2e skill is suggested, within the cap beside web-e2e's playbook
  assert.match(context, /^- \/desktop:desktop-e2e — /m)
  assert.match(context, /^- \/web-e2e:e2e-testing — /m)
})

test('a cron script calling a new endpoint at a dotted address reaches the local API skill', () => {
  // Given a desktop app's project
  const project = desktopProject()

  // When the script-call behaviour eval's prompt, without its slash command, names 127.0.0.1 and Orders.count() before the call
  const context = injected(
    project,
    'Our warehouse runs a nightly cron job on the same PC as the desktop app: a shell script that runs `curl http://127.0.0.1:47321/api/orders/count` and writes the number to a file. Add that endpoint to the backend, answering `{"count": <n>}` from `Orders.count()`, and make sure the cron script can call it. It runs unattended, with nobody there to log in. Then tell me what the script needs.'
  )

  // Then the local API skill is suggested
  assert.match(context, /^- \/desktop:desktop-local-api — /m)
})

test('a prompt giving Claude Code a tool over the app reaches the local API skill', () => {
  // Given a desktop app's project
  const project = desktopProject()

  // When the MCP behaviour eval's prompt, without its slash command, asks for a tool for Claude Code and never says MCP
  const context = injected(
    project,
    'Our support team runs Claude Code on the same PC as the desktop app. Give Claude Code a tool that lists the orders, the same list the app shows, with a test. They\'d also like it to work while the app is closed, so add a stdio mode Claude Code can launch the backend in. Then tell me how they hook Claude Code up.'
  )

  // Then the local API skill is suggested
  assert.match(context, /^- \/desktop:desktop-local-api — /m)
})

test('an MCP tool prompt with a backend test keeps the local API skill within the reminder cap', () => {
  // Given a desktop app's project, whose backend rules come before the shell's
  const project = desktopProject()

  // When a prompt asks for an MCP tool and its MockMvc test
  const context = injected(project, 'Add an MCP tool for the Acme orders, with a MockMvc test')

  // Then the backend testing playbook, core:tdd and the local API skill are all suggested
  assert.match(context, /^- \/kotlin-spring:backend-testing — /m)
  assert.match(context, /^- \/core:tdd — /m)
  assert.match(context, /^- \/desktop:desktop-local-api — /m)
})

test('the shell playbook gives way under the cap to the data and e2e skills a desktop prompt also names', () => {
  // Given a desktop app's project
  const project = desktopProject()

  // When a prompt names Electron, a backup and an e2e test of a menu at once
  const context = injected(project, 'Back up the Acme Electron app’s notes every night from the File menu, and prove it with an e2e test')

  // Then the narrower data and e2e skills are suggested, and the broad shell playbook is what the cap drops
  assert.match(context, /^- \/desktop:desktop-data — /m)
  assert.match(context, /^- \/desktop:desktop-e2e — /m)
  assert.doesNotMatch(context, /^- \/desktop:desktop-dev — /m)
})

test('an Electron bump that breaks an e2e test keeps the shell playbook within the cap', () => {
  // Given a desktop app's project
  const project = desktopProject()

  // When a prompt bumps Electron and fixes the e2e test it broke
  const context = injected(project, 'Bump electron to 39 and fix the failing e2e test')

  // Then the shell playbook is suggested, and the desktop e2e skill, which a bare e2e doesn't ask for, isn't
  assert.match(context, /^- \/desktop:desktop-dev — /m)
  assert.doesNotMatch(context, /^- \/desktop:desktop-e2e — /m)
})

test('a prompt adding a Playwright MCP server to Claude Code suggests none of the desktop skills', () => {
  // Given a desktop app's project
  const project = desktopProject()

  // When a prompt sets up an MCP server for Claude Code itself
  const context = injected(project, 'Add the playwright MCP server to my Claude Code setup')

  // Then neither the local API skill nor the desktop e2e skill is suggested
  assert.doesNotMatch(context, /\/desktop:/)
})

test('a date-format prompt in a desktop project suggests none of the desktop skills', () => {
  // Given a desktop app's project
  const project = desktopProject()

  // When a prompt asks only how a date is shown
  const context = injected(project, 'Show the Acme invoice dates as "11 Dec 2026" in the invoice row')

  // Then no desktop skill is suggested
  assert.doesNotMatch(context, /\/desktop:/)
})
