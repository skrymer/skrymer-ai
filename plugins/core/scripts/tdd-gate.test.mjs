import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { tempDir } from './temp-dir.mjs'
import { git } from './git-fixture.mjs'

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'tdd-gate.mjs')

/** A temp project gating `acme-api/src/**\/*.kt` through kotlin-spring. */
function acmeProject() {
  const dir = tempDir('tdd-gate-project-')
  mkdirSync(join(dir, 'acme-api'))
  mkdirSync(join(dir, '.claude'))
  writeFileSync(
    join(dir, '.claude', 'skrymer-ai.config.mjs'),
    `import { defineConfig } from 'skrymer-ai'
export default defineConfig({ stacks: { 'kotlin-spring': { roots: ['acme-api'] } } })
`
  )
  return dir
}

/** A stand-in for Probity that denies, echoing the arguments and the file it was handed. */
function fakeProbity() {
  const script = join(tempDir('tdd-gate-probity-'), 'probity.mjs')
  writeFileSync(
    script,
    `import { readFileSync } from 'node:fs'
const payload = JSON.parse(readFileSync(0, 'utf8'))
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny',
  permissionDecisionReason: 'Probity: ' + process.argv.slice(2).join(' ') + ' ' + payload.tool_input.file_path } }))
`
  )
  return `node ${script}`
}

/** Runs the hook on a Write of [file] in [project], with [probity] as the command that runs Probity. */
function runHook(project, file, probity = fakeProbity()) {
  const result = spawnSync('node', [HOOK], {
    input: JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: 'Write',
      tool_input: { file_path: join(project, file), content: 'class Invoice' },
      transcript_path: join(project, 'session.jsonl'),
    }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: project, SKRYMER_AI_PROBITY: probity },
    encoding: 'utf8',
  })
  return { status: result.status, stdout: result.stdout }
}

test('a write to a gated file is judged by Probity with core’s config, and its answer is the hook’s', () => {
  // Given
  const project = acmeProject()

  // When
  const { status, stdout } = runHook(project, 'acme-api/src/main/kotlin/Invoice.kt')

  // Then
  assert.equal(status, 0)
  const out = JSON.parse(stdout).hookSpecificOutput
  assert.equal(out.permissionDecision, 'deny')
  assert.match(out.permissionDecisionReason, /--agent claude-code --config \S+\/core\/scripts\/probity\.config\.mjs/)
  assert.match(out.permissionDecisionReason, /acme-api\/src\/main\/kotlin\/Invoice\.kt$/)
})

test('when Probity cannot run, the gated write is denied with the reason', () => {
  // Given
  const project = acmeProject()

  // When
  const { status, stdout } = runHook(project, 'acme-api/src/main/kotlin/Invoice.kt', 'initech-no-such-probity')

  // Then
  assert.equal(status, 0)
  const out = JSON.parse(stdout).hookSpecificOutput
  assert.equal(out.permissionDecision, 'deny')
  assert.match(out.permissionDecisionReason, /Probity did not run \(.*initech-no-such-probity.*\)/)
  assert.match(out.permissionDecisionReason, /Edit\/Write/)
})

for (const file of ['acme-api/build/generated/InvoiceRecord.kt', 'docs/acme-notes.md']) {
  test(`a write outside the gated trees never starts Probity: ${file}`, () => {
    // Given
    const project = acmeProject()

    // When
    const { stdout } = runHook(project, file)

    // Then
    assert.equal(stdout, '')
  })
}

test('a project without a config is left alone', () => {
  // Given
  const project = tempDir('tdd-gate-bare-')

  // When
  const { stdout } = runHook(project, 'src/main/kotlin/Invoice.kt')

  // Then
  assert.equal(stdout, '')
})

test('an invalid config lets the write through and says the TDD gate is off', () => {
  // Given
  const project = acmeProject()
  writeFileSync(join(project, '.claude', 'skrymer-ai.config.mjs'), `export default { tdd: { files: 'globex/**' } }`)

  // When
  const { stdout } = runHook(project, 'acme-api/src/main/kotlin/Invoice.kt')

  // Then
  const out = JSON.parse(stdout)
  assert.equal(out.hookSpecificOutput, undefined)
  assert.match(out.systemMessage, /TDD gate is off[\s\S]*tdd\.files/)
})

test('a config that makes loading it throw lets the write through and says the TDD gate is off, and why', () => {
  // Given a project whose config throws as it is merged
  const project = acmeProject()
  writeFileSync(
    join(project, '.claude', 'skrymer-ai.config.mjs'),
    `export default { get stacks() { throw new Error('the acme stacks are not ready') } }`
  )

  // When a gated file is written
  const { status, stdout } = runHook(project, 'acme-api/src/main/kotlin/Invoice.kt')

  // Then the gate says it is off and names the error
  assert.equal(status, 0)
  const out = JSON.parse(stdout)
  assert.equal(out.hookSpecificOutput, undefined)
  assert.match(out.systemMessage, /TDD gate is off until the project config is fixed:\n.*does not load: the acme stacks are not ready$/)
})

test('a Probity command set with stray whitespace still runs', () => {
  // Given
  const project = acmeProject()

  // When
  const { stdout } = runHook(project, 'acme-api/src/main/kotlin/Invoice.kt', `  ${fakeProbity()} `)

  // Then
  assert.match(JSON.parse(stdout).hookSpecificOutput.permissionDecisionReason, /^Probity: --agent claude-code/)
})

/**
 * [acmeProject] as a git repo whose config is left untracked, with a worktree under
 * `.claude/worktrees/w1` and another outside the project, neither holding the config.
 */
function projectWithWorktrees() {
  const project = acmeProject()
  writeFileSync(join(project, 'acme-api', 'build.gradle.kts'), '')
  writeFileSync(join(project, '.gitignore'), '.claude/\n')
  git(project, 'init', '-q', '-b', 'main')
  git(project, 'add', '-A')
  git(project, 'commit', '-qm', 'base')
  const inside = join(project, '.claude', 'worktrees', 'w1')
  const outside = join(tempDir('tdd-gate-sibling-'), 'w2')
  git(project, 'worktree', 'add', '-q', '-b', 'w1', inside)
  git(project, 'worktree', 'add', '-q', '-b', 'w2', outside)
  return { project, inside, outside }
}

/** Runs the hook in [project] on a Write of [file], an absolute path. */
function runHookOn(project, file) {
  const result = spawnSync('node', [HOOK], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: file, content: 'class Invoice' } }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: project, SKRYMER_AI_PROBITY: fakeProbity() },
    encoding: 'utf8',
  })
  return { status: result.status, stdout: result.stdout }
}

const judged = ({ stdout }) => stdout.includes('"deny"')

test('a gated write in a worktree of the project is judged, under .claude/worktrees or outside it, in a folder not made yet', () => {
  // Given a project with a worktree inside it and one outside, neither holding the config
  const { project, inside, outside } = projectWithWorktrees()

  // When gated files are written in each worktree, one in a folder that doesn't exist yet
  const writes = [
    runHookOn(project, join(inside, 'acme-api/src/main/kotlin/Invoice.kt')),
    runHookOn(project, join(outside, 'acme-api/src/main/kotlin/Invoice.kt')),
    runHookOn(project, join(inside, 'acme-api/src/main/kotlin/billing/new/Deep.kt')),
  ]

  // Then Probity judges each, with the project's config taken relative to the worktree
  assert.deepEqual(writes.map(judged), [true, true, true])
  assert.equal(judged(runHookOn(project, join(inside, 'acme-api/build.gradle.kts'))), false)
})

test('a write in a nested repo of its own keeps being judged against the project', () => {
  // Given a project holding a separate repo whose layout matches a gated root
  const { project } = projectWithWorktrees()
  const nested = join(project, 'vendor', 'lib')
  mkdirSync(join(nested, 'acme-api'), { recursive: true })
  git(nested, 'init', '-q')

  // When a file in it is written
  const write = runHookOn(project, join(nested, 'acme-api/src/main/kotlin/Invoice.kt'))

  // Then it is outside the project's gated roots, as before
  assert.equal(judged(write), false)
})

test('a project in a folder of its repo is judged in its own checkout and in the same folder of a worktree', () => {
  // Given a repo whose project sits in apps/billing, and a worktree of it
  const repo = tempDir('tdd-gate-monorepo-')
  const project = join(repo, 'apps', 'billing')
  mkdirSync(join(project, 'acme-api'), { recursive: true })
  mkdirSync(join(project, '.claude'))
  writeFileSync(join(project, '.claude', 'skrymer-ai.config.mjs'), `import { defineConfig } from 'skrymer-ai'\nexport default defineConfig({ stacks: { 'kotlin-spring': { roots: ['acme-api'] } } })\n`)
  writeFileSync(join(project, 'acme-api', 'build.gradle.kts'), '')
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'base')
  const worktree = join(tempDir('tdd-gate-sibling-'), 'w1')
  git(repo, 'worktree', 'add', '-q', '-b', 'w1', worktree)

  // When gated files are written in the project and in the worktree's copy of it
  const writes = [runHookOn(project, join(project, 'acme-api/src/main/kotlin/Invoice.kt')), runHookOn(project, join(worktree, 'apps/billing/acme-api/src/main/kotlin/Invoice.kt'))]

  // Then both are judged
  assert.deepEqual(writes.map(judged), [true, true])
})

test('a worktree reached through a symlink is judged, and one missing a root still gates the roots it has', () => {
  // Given a project reached through a symlink, whose config also names a root the worktree lacks
  const { project, inside } = projectWithWorktrees()
  writeFileSync(join(project, '.claude', 'skrymer-ai.config.mjs'), `import { defineConfig } from 'skrymer-ai'\nexport default defineConfig({ stacks: { 'kotlin-spring': { roots: ['acme-api', 'acme-batch'] } } })\n`)
  mkdirSync(join(project, 'acme-batch'))
  const link = join(tempDir('tdd-gate-link-'), 'project')
  symlinkSync(project, link)

  // When a gated file in the worktree is written by its path through the link
  const write = runHookOn(link, join(link, '.claude/worktrees/w1/acme-api/src/main/kotlin/Invoice.kt'))

  // Then it is judged
  assert.equal(judged(write), true)
  assert.equal(judged(runHookOn(project, join(inside, 'acme-api/src/main/kotlin/Invoice.kt'))), true)
})
