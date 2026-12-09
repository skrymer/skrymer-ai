import { test } from 'node:test'
import assert from 'node:assert/strict'
import { symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { GIT_ENV, git, gitProject as fixture, writeFiles } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'migration-gate.mjs')

const configOf = (body) => `
import { defineConfig } from 'skrymer-ai'

export default defineConfig(${body})
`

const kotlinConfig = configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] } } }`)

const MIGRATIONS = 'acme-api/src/main/resources/db/migration'

/** A git project whose default branch holds [base] with [config] as its project config, on a branch with [branch] on top. */
const gitProject = (config, base, branch = {}) => fixture({ '.claude/skrymer-ai.config.mjs': config, 'acme-api/build.gradle.kts': '', ...base }, branch)

const applied = { [`${MIGRATIONS}/V1__create_invoice.sql`]: 'create table invoice (id bigint primary key);\n' }

/** Runs the gate on a pending Write or Edit [toolInput] in [project], with [env] added. */
function runHook(project, toolInput, env = {}) {
  const result = spawnSync('node', [HOOK], {
    input: JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: 'old_string' in toolInput ? 'Edit' : 'Write',
      tool_input: { ...toolInput, file_path: join(project, toolInput.file_path) },
    }),
    env: { ...process.env, ...GIT_ENV, CLAUDE_PROJECT_DIR: project, ...env },
    encoding: 'utf8',
  })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

const refused = ({ status, stdout }) => {
  assert.equal(status, 0)
  const decision = JSON.parse(stdout).hookSpecificOutput
  assert.equal(decision.permissionDecision, 'deny')
  return decision.permissionDecisionReason
}

const silent = ({ status, stdout, stderr }) => {
  assert.equal(status, 0, stderr)
  assert.equal(stdout, '')
}

const skippedWith = ({ status, stdout }, cause) => {
  assert.equal(status, 0)
  const out = JSON.parse(stdout)
  assert.match(out.systemMessage, new RegExp(`^migration-gate skipped: .*${cause}`))
  assert.equal(out.hookSpecificOutput.additionalContext, out.systemMessage)
  assert.equal(out.hookSpecificOutput.permissionDecision, undefined)
}

test('an edit to a versioned migration on the default branch is refused, naming the file and the way forward', () => {
  // Given V1 is on origin's default branch
  const project = gitProject(kotlinConfig, applied)

  // When the agent edits it
  const reason = refused(runHook(project, { file_path: `${MIGRATIONS}/V1__create_invoice.sql`, old_string: 'bigint', new_string: 'uuid' }))

  // Then the deny names the file and says to add a new migration instead
  assert.match(reason, /V1__create_invoice\.sql/)
  assert.match(reason, /new migration with the next version/)
})

test('a Write over an applied migration in a nested folder is refused', () => {
  // Given an applied migration in a subfolder of the migration directory
  const project = gitProject(kotlinConfig, { [`${MIGRATIONS}/billing/V2__add_total.sql`]: 'alter table invoice add total int;\n' })

  // When the agent overwrites it / Then it is refused
  refused(runHook(project, { file_path: `${MIGRATIONS}/billing/V2__add_total.sql`, content: 'alter table invoice add total bigint;\n' }))
})

test('a migration the default branch gained after the branch left it is refused too', () => {
  // Given V2 reached origin's default branch after this branch was cut
  const project = gitProject(kotlinConfig, applied)
  git(project, 'switch', '-q', 'main')
  writeFileSync(join(project, `${MIGRATIONS}/V2__add_total.sql`), 'alter table invoice add total int;\n')
  git(project, 'add', '-A')
  git(project, 'commit', '-qm', 'V2')
  git(project, 'push', '-q', 'origin', 'main')
  git(project, 'switch', '-q', 'feature')

  // When the branch writes its own V2 at that path / Then it is refused
  refused(runHook(project, { file_path: `${MIGRATIONS}/V2__add_total.sql`, content: 'alter table invoice add total bigint;\n' }))
})

test('renaming an applied migration is refused: a new file taking an applied version names the one that holds it', () => {
  // Given V2 is applied as V2__add_total.sql
  const project = gitProject(kotlinConfig, { ...applied, [`${MIGRATIONS}/V2__add_total.sql`]: 'alter table invoice add total int;\n' })

  // When the agent writes the same version under another description, or as V2.0 / Then it is refused, naming the applied file
  assert.match(refused(runHook(project, { file_path: `${MIGRATIONS}/V2__add_totals.sql`, content: 'alter table invoice add total int;\n' })), /V2__add_total\.sql/)
  refused(runHook(project, { file_path: `${MIGRATIONS}/V02__add_due.sql`, content: 'alter table invoice add due date;\n' }))
})

test('a version taken in another folder of the same root’s migrations is refused too', () => {
  // Given V1_1 is applied in a subfolder
  const project = gitProject(kotlinConfig, { [`${MIGRATIONS}/billing/V1_1__add_total.sql`]: 'alter table invoice add total int;\n' })

  // When the agent writes V1.1 at the top of the migrations / Then it is refused
  refused(runHook(project, { file_path: `${MIGRATIONS}/V1.1__add_due.sql`, content: 'alter table invoice add due date;\n' }))
})

test('the same version in another root is another database’s, so it is not refused', () => {
  // Given two roots, V1 applied only in billing-api
  const config = configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api', 'billing-api'] } } }`)
  const project = gitProject(config, { 'billing-api/build.gradle.kts': '', 'billing-api/src/main/resources/db/migration/V1__init.sql': 'select 1;\n' })

  // When acme-api gets its own V1 / Then it goes through
  silent(runHook(project, { file_path: `${MIGRATIONS}/V1__create_invoice.sql`, content: 'create table invoice (id bigint);\n' }))
})

test('an applied migration reached through a symlinked project directory is still refused', () => {
  // Given the project is opened through a symlink
  const project = gitProject(kotlinConfig, applied)
  const link = join(tempDir('migration-gate-link-'), 'project')
  symlinkSync(project, link)

  // When the agent edits V1 there / Then it is refused
  refused(runHook(link, { file_path: `${MIGRATIONS}/V1__create_invoice.sql`, old_string: 'bigint', new_string: 'uuid' }))
})

test('in a project that is not a git repo, a migration write goes through, saying so', () => {
  // Given a configured project with no git
  const project = tempDir('migration-gate-nogit-')
  writeFiles(project, { '.claude/skrymer-ai.config.mjs': kotlinConfig, 'acme-api/build.gradle.kts': '' })

  // When a migration is written / Then the skip names the cause
  skippedWith(runHook(project, { file_path: `${MIGRATIONS}/V1__x.sql`, content: 'select 1;\n' }), 'not a git repository')
})

test('a versioned migration added on the branch can be written and edited', () => {
  // Given V2 exists only on the branch
  const project = gitProject(kotlinConfig, applied, { [`${MIGRATIONS}/V2__add_total.sql`]: 'alter table invoice add total int;\n' })

  // When the agent edits it, or writes a new V3 / Then neither is refused
  silent(runHook(project, { file_path: `${MIGRATIONS}/V2__add_total.sql`, old_string: 'int', new_string: 'bigint' }))
  silent(runHook(project, { file_path: `${MIGRATIONS}/V3__add_due.sql`, content: 'alter table invoice add due date;\n' }))
})

test('a repeatable migration on the default branch is never refused, nor a file outside the migration globs', () => {
  // Given a repeatable migration and a source file, both on the default branch
  const project = gitProject(kotlinConfig, {
    ...applied,
    [`${MIGRATIONS}/R__invoice_view.sql`]: 'create or replace view invoices as select * from invoice;\n',
    'acme-api/src/main/kotlin/Invoice.kt': 'class Invoice\n',
  })

  // When the agent edits each / Then the gate stays silent
  silent(runHook(project, { file_path: `${MIGRATIONS}/R__invoice_view.sql`, old_string: 'select *', new_string: 'select id' }))
  silent(runHook(project, { file_path: 'acme-api/src/main/kotlin/Invoice.kt', old_string: 'class Invoice', new_string: 'data class Invoice(val id: Long)' }))
})

test('a migration outside a stack root is not the pack’s, so it is not refused', () => {
  // Given a Flyway-looking file at the top, outside the one root
  const project = gitProject(kotlinConfig, { 'src/main/resources/db/migration/V1__x.sql': 'select 1;\n' })

  // When the agent edits it / Then the gate stays silent
  silent(runHook(project, { file_path: 'src/main/resources/db/migration/V1__x.sql', old_string: '1', new_string: '2' }))
})

test('the default branch is the one origin/HEAD names: a migration only main has can be edited', () => {
  // Given trunk, which origin/HEAD names, has no migrations, and main has V1
  const project = gitProject(kotlinConfig, applied)
  git(project, 'switch', '-q', '--orphan', 'trunk')
  writeFileSync(join(project, 'README.md'), 'trunk\n')
  git(project, 'add', 'README.md')
  git(project, 'commit', '-qm', 'trunk')
  git(project, 'push', '-q', 'origin', 'trunk')
  git(project, 'remote', 'set-head', 'origin', 'trunk')
  git(project, 'switch', '-q', 'feature')

  // When the agent edits V1 / Then it goes through
  silent(runHook(project, { file_path: `${MIGRATIONS}/V1__create_invoice.sql`, old_string: 'bigint', new_string: 'uuid' }))
})

test('without origin/HEAD or origin/main, a migration write goes through with the cause said', () => {
  // Given no origin to name the default branch
  const project = gitProject(kotlinConfig, applied)
  git(project, 'remote', 'remove', 'origin')

  // When the agent edits V1 / Then it goes through, saying the gate was skipped and why
  skippedWith(runHook(project, { file_path: `${MIGRATIONS}/V1__create_invoice.sql`, old_string: 'bigint', new_string: 'uuid' }), 'neither origin/HEAD nor origin/main exists')
})

test('without origin, a write that is not a migration says nothing', () => {
  // Given no origin
  const project = gitProject(kotlinConfig, applied)
  git(project, 'remote', 'remove', 'origin')

  // When a source file is written / Then the gate stays silent
  silent(runHook(project, { file_path: 'acme-api/src/main/kotlin/Invoice.kt', content: 'class Invoice\n' }))
})

test('a project without a config is left alone', () => {
  // Given a bare directory
  const project = tempDir('migration-gate-project-')

  // When a migration is written / Then the gate stays silent
  silent(runHook(project, { file_path: `${MIGRATIONS}/V1__x.sql`, content: 'select 1;\n' }))
})

test('with config errors, a write to any pack’s migration says the gate was skipped', () => {
  // Given a config whose root does not exist
  const project = gitProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['missing'] } } }`), applied)

  // When V1 is edited / Then the write goes through, saying why the gate did not run
  skippedWith(runHook(project, { file_path: `${MIGRATIONS}/V1__create_invoice.sql`, old_string: 'bigint', new_string: 'uuid' }), 'project config')
})

test('with config errors, a write that is no pack’s migration says nothing', () => {
  // Given a config whose root does not exist
  const project = gitProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['missing'] } } }`), applied)

  // When a source file is written / Then the gate stays silent
  silent(runHook(project, { file_path: 'acme-api/src/main/kotlin/Invoice.kt', content: 'class Invoice\n' }))
})
