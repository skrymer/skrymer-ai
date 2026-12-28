import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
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

/** Runs the hook on a Write of [file] in [project], with [probity] as the command that runs Probity and [env] added to its environment. */
function runHook(project, file, probity = fakeProbity(), env = {}) {
  const result = spawnSync('node', [HOOK], {
    input: JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: 'Write',
      tool_input: { file_path: join(project, file), content: 'class Invoice' },
      transcript_path: join(project, 'session.jsonl'),
    }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: project, SKRYMER_AI_PROBITY: probity, ...env },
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
  assert.match(out.permissionDecisionReason, /acme-api\/src\/main\/kotlin\/Invoice\.kt\n\nIf this refusal from core's tdd-gate is wrong, the user can run \/core:report to send it to skrymer-ai as an issue\.$/)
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

test('a gated write named by its real path is judged in a project opened through a symlink, in a folder not made yet', () => {
  // Given a project opened through a symlink
  const project = acmeProject()
  const link = join(tempDir('tdd-gate-link-'), 'project')
  symlinkSync(project, link)

  // When a gated file and one that isn't are written by their real paths
  const [gated, open] = ['acme-api/src/main/kotlin/billing/Invoice.kt', 'README.md'].map((file) => judged(runHookOn(link, join(project, file))))

  // Then only the gated one is judged
  assert.deepEqual([gated, open], [true, false])
})

/** A stand-in for Probity that prints [out] and exits with [code]. */
function probityPrinting(out, code) {
  const script = join(tempDir('tdd-gate-probity-'), 'probity.mjs')
  writeFileSync(script, `process.stdout.write(${JSON.stringify(out)}); process.exit(${code})`)
  return `node ${script}`
}

test('a Probity answer that is not a hook decision denies the write, whatever its exit', () => {
  // Given a Probity that logs a line and crashes, and one that prints a log line and exits 0
  const project = acmeProject()
  const answers = [probityPrinting('loading rules…\n', 1), probityPrinting('judged ok\n', 0)]

  // When a gated file is written under each
  const outputs = answers.map((probity) => runHook(project, 'acme-api/src/main/kotlin/Invoice.kt', probity))

  // Then each write is denied, saying Probity's answer couldn't be read
  for (const { status, stdout } of outputs) {
    assert.equal(status, 0)
    const out = JSON.parse(stdout).hookSpecificOutput
    assert.equal(out.permissionDecision, 'deny')
    assert.match(out.permissionDecisionReason, /Probity's answer was not a hook decision/)
  }
})

test('Probity saying nothing, with exit 0, lets the write through', () => {
  // Given a Probity that allows by printing nothing
  const project = acmeProject()

  // When a gated file is written
  const { status, stdout } = runHook(project, 'acme-api/src/main/kotlin/Invoice.kt', probityPrinting('', 0))

  // Then the hook says nothing
  assert.equal(status, 0)
  assert.equal(stdout, '')
})

test('a JSON answer that holds no decision denies, and a real verdict stands whatever Probity exits with', () => {
  // Given a Probity printing an empty object, one denying then exiting 1, and one crashing with only a newline and a stderr reason
  const project = acmeProject()
  const verdict = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Probity: no failing test' } })
  const crash = join(tempDir('tdd-gate-probity-'), 'probity.mjs')
  writeFileSync(crash, "process.stdout.write('\\n'); process.stderr.write('Error: Cannot find module rules\\n'); process.exit(1)")

  // When a gated file is written under each
  const [empty, denied, crashed] = [probityPrinting('{}', 0), probityPrinting(verdict, 1), `node ${crash}`].map((probity) => JSON.parse(runHook(project, 'acme-api/src/main/kotlin/Invoice.kt', probity).stdout).hookSpecificOutput)

  // Then the empty object is denied, the verdict passes through, and the crash names its stderr
  assert.match(empty.permissionDecisionReason, /Probity's answer was not a hook decision/)
  assert.equal(denied.permissionDecisionReason, "Probity: no failing test\n\nIf this refusal from core's tdd-gate is wrong, the user can run /core:report to send it to skrymer-ai as an issue.")
  assert.match(crashed.permissionDecisionReason, /exit 1: Error: Cannot find module rules/)
})

test('a Probity block answer gets the /core:report line, and a Probity that cannot start names none', () => {
  // Given a Probity that blocks with a top-level decision, and one that isn't installed
  const project = acmeProject()

  // When a gated file is written under each
  const blocked = JSON.parse(runHook(project, 'acme-api/src/main/kotlin/Invoice.kt', probityPrinting(JSON.stringify({ decision: 'block', reason: 'no failing test' }), 0)).stdout)
  const missing = JSON.parse(runHook(project, 'acme-api/src/main/kotlin/Invoice.kt', 'initech-no-such-probity').stdout).hookSpecificOutput

  // Then the block names /core:report, and the machine's own failure doesn't
  assert.match(blocked.reason, /^no failing test\n\nIf this refusal from core's tdd-gate is wrong, the user can run \/core:report/)
  assert.doesNotMatch(missing.permissionDecisionReason, /core:report/)
})

/**
 * A stand-in for Probity that writes what it was handed to a file, then runs [then]: the hook input, and of
 * the transcript it names, the lines and who may read it. Returns the command, and how to read that file.
 */
function recordingProbity(then = '') {
  const dir = tempDir('tdd-gate-probity-')
  const [script, seen] = [join(dir, 'probity.mjs'), join(dir, 'seen.json')]
  writeFileSync(
    script,
    `import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
const input = JSON.parse(readFileSync(0, 'utf8'))
const path = input.transcript_path
const there = path && existsSync(path) && statSync(path).isFile()
writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ input, lines: there ? readFileSync(path, 'utf8').split('\\n').filter(Boolean) : null, mode: there ? statSync(dirname(path)).mode & 0o777 : null }))
${then}`
  )
  return { command: `node ${script}`, seen: () => JSON.parse(readFileSync(seen, 'utf8')) }
}

/** The records Claude Code writes for a test run that failed, with the one that repeats its call. */
const RUN = { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: './gradlew test' } }
const PROMPT = JSON.stringify({ type: 'user', message: { role: 'user', content: 'Add the total' } })
const CALL = JSON.stringify({ type: 'assistant', uuid: 'a1', message: { role: 'assistant', content: [RUN] } })
const RESULT = JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'expected 3 but was 0' }] } })
const REPEAT = JSON.stringify({ type: 'api-request-blob', hash: 'h1', message: { role: 'assistant', content: [RUN] } })

test('Probity reads a transcript with each tool call once, though the session repeats them in records of another type', () => {
  // Given a session whose failing test run is repeated after its result, with a line cut short at its end
  const project = acmeProject()
  const session = [PROMPT, JSON.stringify({ type: 'mode', mode: 'default' }), CALL, RESULT, REPEAT, '{"type":"assistant","mess'].join('\n')
  writeFileSync(join(project, 'session.jsonl'), session)
  const probity = recordingProbity()

  // When a gated file is written
  runHook(project, 'acme-api/src/main/kotlin/Invoice.kt', probity.command)

  // Then Probity reads the prompt, the call and its result as they were, and nothing else
  const { lines, input } = probity.seen()
  assert.deepEqual(lines, [PROMPT, CALL, RESULT])
  // And the rest of its input, and the session's own transcript, are as they were
  assert.deepEqual({ ...input, transcript_path: null }, { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: join(project, 'acme-api/src/main/kotlin/Invoice.kt'), content: 'class Invoice' }, transcript_path: null })
  assert.equal(readFileSync(join(project, 'session.jsonl'), 'utf8'), session)
})

for (const [answer, then] of [
  ['allows the write', ''],
  ['refuses it', "process.stdout.write(JSON.stringify({ decision: 'block', reason: 'no failing test' }))"],
  ['crashes', 'process.exit(3)'],
  ['is killed', "process.kill(process.pid, 'SIGKILL')"],
]) {
  test(`the copy of the transcript is the user's alone, and is gone once Probity ${answer}`, () => {
    // Given a session and a Probity that ends that way
    const project = acmeProject()
    writeFileSync(join(project, 'session.jsonl'), `${CALL}\n`)
    const probity = recordingProbity(then)

    // When a gated file is written
    runHook(project, 'acme-api/src/main/kotlin/Invoice.kt', probity.command)

    // Then only the user could read the copy, and nothing is left of it
    const { input, mode } = probity.seen()
    assert.notEqual(input.transcript_path, join(project, 'session.jsonl'))
    assert.equal(mode, 0o700)
    assert.equal(existsSync(dirname(input.transcript_path)), false)
  })
}

test('Probity gets the input as it came when its transcript cannot be read or copied', () => {
  // Given a session with no transcript yet, one that is a folder, and one there is no temp folder to copy to
  const [none, folder, noTemp] = [acmeProject(), acmeProject(), acmeProject()]
  mkdirSync(join(folder, 'session.jsonl'))
  writeFileSync(join(noTemp, 'session.jsonl'), `${CALL}\n`)

  // When a gated file is written in each
  const paths = [[none], [folder], [noTemp, { TMPDIR: join(noTemp, 'no-such-folder') }]].map(([project, env]) => {
    const probity = recordingProbity()
    runHook(project, 'acme-api/src/main/kotlin/Invoice.kt', probity.command, env)
    return probity.seen().input.transcript_path
  })

  // Then each is judged on the path the session gave
  assert.deepEqual(paths, [none, folder, noTemp].map((project) => join(project, 'session.jsonl')))
})
