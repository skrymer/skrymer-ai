import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, gitProject, runScript } from './git-fixture.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'brief.mjs')

/** A project on a feature branch whose committed change edits a source file and its lockfile. */
function project() {
  const dir = gitProject(
    { 'web/app/cart.ts': 'export const total = 0\n', 'web/pnpm-lock.yaml': "lockfileVersion: '9.0'\n" },
    { 'web/app/cart.ts': 'export const total = 1\n', 'web/pnpm-lock.yaml': "lockfileVersion: '9.1'\n" }
  )
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'Change the total')
  return realpathSync(dir)
}

const signOffDir = (dir, ...parts) => join(dir, '.git', 'skrymer-ai', 'sign-off', ...parts)

test('the renderer fills an agent’s brief from its template, the run’s slots and the branch, and saves it', () => {
  // Given a committed change on a feature branch
  const dir = project()
  const base = git(dir, 'merge-base', 'HEAD', 'origin/main')
  const commit = git(dir, 'rev-parse', 'HEAD')

  // When the adversary's brief is rendered with its per-run slots
  const { status, stdout, stderr } = runScript(SCRIPT, dir, [
    'adversary',
    '--slot', 'what=The cart total starts at 1.',
    '--slot', 'issue=gh issue view 12 --comments',
    '--slot', 'parent=none',
    '--slot', 'files=web/app/cart.ts',
  ])

  // Then stdout is the brief exactly, and the saved copy and the gate's diff sit in the git dir
  assert.equal(status, 0, stderr)
  const diff = signOffDir(dir, 'diff-adversary.patch')
  assert.equal(
    stdout,
    `Repo: ${dir} (the main checkout; stay in it).
The change: git diff ${base} ${commit}, saved without lockfiles at ${diff}
What it does: The cart total starts at 1.
The issue it claims to deliver: gh issue view 12 --comments
Its parent, where it has one: none
Already read by other agents, so start here: web/app/cart.ts. Read anything else you want.
`
  )
  assert.equal(readFileSync(signOffDir(dir, 'briefs', 'adversary.txt'), 'utf8'), stdout)
  assert.equal(stderr, `saved: ${signOffDir(dir, 'briefs', 'adversary.txt')}\n`)
  const patch = readFileSync(diff, 'utf8')
  assert.match(patch, /^\+export const total = 1$/m)
  assert.doesNotMatch(patch, /pnpm-lock/)
})

test('a slot read from a file keeps every line, and a label saves a re-run’s brief apart', () => {
  // Given a committed change and the scope script's output saved to a file
  const dir = project()
  writeFileSync(join(dir, 'scope.txt'), 'docs in scope:\n  docs/adr/ (always)\n  CONTEXT.md (web/app/cart.ts)\n')

  // When check-adrs' brief is rendered for a second run, its scope read from the file
  const { status, stdout, stderr } = runScript(SCRIPT, dir, ['check-adrs', '--label', '2', '--slot', 'what=The cart total starts at 1.', '--slot-file', 'scope=scope.txt', '--slot', 'issue=none'])

  // Then the scope is there whole, and the brief is saved under its label
  assert.equal(status, 0, stderr)
  assert.match(stdout, /\nScope, as the scope script printed it:\ndocs in scope:\n {2}docs\/adr\/ \(always\)\n {2}CONTEXT\.md \(web\/app\/cart\.ts\)\nThe issue: none\n$/)
  assert.equal(readFileSync(signOffDir(dir, 'briefs', 'check-adrs-2.txt'), 'utf8'), stdout)
  assert.ok(existsSync(signOffDir(dir, 'diff-check-adrs-2.patch')))
})

test('a slot left unfilled, a slot the template lacks, and an agent with no template each stop the render', () => {
  // Given a committed change
  const dir = project()

  // When the adversary is rendered without its slots, then with a slot it lacks, then a template that doesn't exist
  const missing = runScript(SCRIPT, dir, ['adversary', '--slot', 'what=The cart total starts at 1.'])
  const extra = runScript(SCRIPT, dir, ['blind-arbiter', '--label', 'CR-1', '--slot', 'question=q', '--slot', 'position1=a', '--slot', 'position2=b', '--slot', 'what=x'])
  const unknown = runScript(SCRIPT, dir, ['devils-advocate'])

  // Then each names the problem, and no brief is saved
  assert.deepEqual([missing.status, missing.stdout], [1, 'STOP: the adversary brief needs every slot filled ("none" when it has nothing): issue, parent, files.\n'])
  assert.deepEqual([extra.status, extra.stdout], [1, 'STOP: the blind-arbiter brief has no slot "what". Its slots: question, position1, position2.\n'])
  assert.equal(unknown.status, 1)
  assert.match(unknown.stdout, /^STOP: there is no brief template for "devils-advocate"\. Templates: acceptance-ledger, adversary, blind-arbiter, check-adrs, code-reviewer, design-reviewer, diagram-auditor, language-judge, resolutions, retro-miner, security-reviewer, verdict-auditor\.\n$/)
  assert.equal(existsSync(signOffDir(dir, 'briefs')), false)
})

test('the saved diff is a unified patch that applies, whatever external diff tool the user configured', () => {
  // Given a committed change whose last context line is only whitespace, and an external diff tool set
  const dir = gitProject({ 'web/app/cart.ts': 'export const total = 0\n  \n' }, { 'web/app/cart.ts': 'export const total = 1\n  \n' })
  git(dir, 'commit', '-qam', 'Change the total')
  const slots = ['--slot', 'what=The cart total starts at 1.', '--slot', 'issue=none', '--slot', 'parent=none', '--slot', 'files=web/app/cart.ts']

  // When the adversary's brief is rendered
  const { status, stderr } = runScript(SCRIPT, dir, ['adversary', ...slots], { GIT_EXTERNAL_DIFF: 'echo' })

  // Then the saved diff is git's own patch, whole, and reverses cleanly on the branch
  assert.equal(status, 0, stderr)
  const diff = signOffDir(realpathSync(dir), 'diff-adversary.patch')
  assert.match(readFileSync(diff, 'utf8'), /^\+export const total = 1$/m)
  git(dir, 'apply', '--check', '--reverse', diff)
})

test('--slot takes its value literally, and --slot-file reads one from a file', () => {
  // Given a committed change and a file holding the change's description
  const dir = project()
  writeFileSync(join(dir, 'what.txt'), 'The cart total starts at 1.\n')

  // When the adversary is rendered with a value that starts with @ and another read from the file
  const { status, stdout, stderr } = runScript(SCRIPT, dir, ['adversary', '--slot-file', 'what=what.txt', '--slot', 'issue=@acme/cart#12', '--slot', 'parent=none', '--slot', 'files=web/app/cart.ts'])

  // Then the @ value stands as typed and the file's text fills its slot
  assert.equal(status, 0, stderr)
  assert.match(stdout, /\nWhat it does: The cart total starts at 1\.\nThe issue it claims to deliver: @acme\/cart#12\n/)
})

test('a blind arbiter’s brief needs a label, so one split’s brief never overwrites another’s', () => {
  // Given a committed change
  const dir = project()

  // When a blind arbiter is rendered without a label
  const { status, stdout } = runScript(SCRIPT, dir, ['blind-arbiter', '--slot', 'question=q', '--slot', 'position1=a', '--slot', 'position2=b'])

  // Then it stops, asking for the split's label
  assert.deepEqual([status, stdout], [1, 'STOP: each blind arbiter settles one split, so its brief takes a --label naming it (the pack row id).\n'])
})

test('the design reviewer’s brief carries core’s principles and the playbooks the committed change’s files follow', () => {
  // Given a kotlin-spring root whose committed change edits Kotlin source, with a scratch Kotlin file left uncommitted
  const configOf = `import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { 'kotlin-spring': { roots: ['api'] } } })\n`
  const dir = gitProject(
    { '.claude/skrymer-ai.config.mjs': configOf, 'api/build.gradle.kts': '', 'api/src/main/kotlin/acme/Order.kt': 'class Order\n', 'docs/NOTES.md': '# Notes\n' },
    { 'api/src/main/kotlin/acme/Order.kt': 'class Order(val id: Int)\n' }
  )
  git(dir, 'commit', '-qam', 'Give an order its id')
  writeFileSync(join(dir, 'api', 'src', 'main', 'kotlin', 'acme', 'Scratch.kt'), 'class Scratch\n')
  const slots = ['--slot', 'what=An order has an id.', '--slot', 'files=api/src/main/kotlin/acme/Order.kt']

  // When the design reviewer's brief is rendered
  const { status, stdout, stderr } = runScript(SCRIPT, dir, ['design-reviewer', ...slots])

  // Then it names the principles doc, which exists, and the backend playbook alone, never a core process skill
  assert.equal(status, 0, stderr)
  const [, principles] = stdout.match(/^The design principles: (.+)$/m) ?? []
  assert.ok(principles?.endsWith('/core/reference/design-principles.md') && existsSync(principles), stdout)
  assert.match(stdout, /^The playbooks the changed files follow: kotlin-spring:backend-dev$/m)
})

test('the design reviewer’s brief says none when no skill rule covers the committed change', () => {
  // Given a committed change to a file no skill rule matches
  const dir = project()

  // When the design reviewer's brief is rendered
  const { status, stdout, stderr } = runScript(SCRIPT, dir, ['design-reviewer', '--slot', 'what=The cart total starts at 1.', '--slot', 'files=web/app/cart.ts'])

  // Then the playbooks read none
  assert.equal(status, 0, stderr)
  assert.match(stdout, /^The playbooks the changed files follow: none$/m)
})

test('the design reviewer’s brief names the quality attributes the architecture ADR records, or none when it records no targets', () => {
  // Given a change whose committed architecture ADR records quality attributes, one whose ADR marks them not recorded, and one with no ADR
  const recorded = project()
  mkdirSync(join(recorded, 'docs', 'adr'), { recursive: true })
  writeFileSync(join(recorded, 'docs', 'adr', '0002-architecture.md'), '# Architecture\n\n## App profile\n\nCRUD.\n\n## Quality attributes\n\n- Latency: p95 under 300 ms.\n')
  const unrecorded = project()
  mkdirSync(join(unrecorded, 'docs', 'adr'), { recursive: true })
  writeFileSync(join(unrecorded, 'docs', 'adr', '0001-architecture.md'), '# Architecture\n\n## App profile\n\nNot recorded. Run it.\n\n## Quality attributes\n\nNot recorded. No targets.\n')
  for (const dir of [recorded, unrecorded]) {
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', 'Record the architecture')
  }
  const none = project()
  const slots = ['--slot', 'what=The cart total starts at 1.', '--slot', 'files=web/app/cart.ts']

  // When the design reviewer's brief is rendered in each
  const [a, b, c] = [recorded, unrecorded, none].map((dir) => runScript(SCRIPT, dir, ['design-reviewer', ...slots]))

  // Then the first names the ADR's Quality attributes, by absolute path, as a lens, and the others say there are no targets to judge against
  assert.equal(a.status, 0, a.stderr)
  assert.match(a.stdout, new RegExp(`^The quality attributes \\(NFRs\\) to judge against: ${join(recorded, 'docs/adr/0002-architecture.md')}, under Quality attributes$`, 'm'))
  const noTargets = /^The quality attributes \(NFRs\) to judge against: none recorded, so judge against no NFR target$/m
  assert.match(b.stdout, noTargets)
  assert.match(c.stdout, noTargets)
})

test('the design reviewer’s brief reads the quality attributes the judged commit records, from any folder of the repo', () => {
  // Given a committed architecture ADR recording a target, edited in the working tree to say not recorded, rendered from a subfolder
  const dir = project()
  mkdirSync(join(dir, 'docs', 'adr'), { recursive: true })
  writeFileSync(join(dir, 'docs', 'adr', '0001-architecture.md'), '# Architecture\n\n## Quality attributes\n\n- Latency: p95 under 300 ms.\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'Record the architecture')
  writeFileSync(join(dir, 'docs', 'adr', '0001-architecture.md'), '# Architecture\n\n## Quality attributes\n\n*Not recorded.*\n')

  // When the design reviewer's brief is rendered from web/
  const { status, stdout, stderr } = runScript(SCRIPT, join(dir, 'web'), ['design-reviewer', '--slot', 'what=The cart total starts at 1.', '--slot', 'files=web/app/cart.ts'])

  // Then it names the committed ADR's Quality attributes
  assert.equal(status, 0, stderr)
  assert.match(stdout, /^The quality attributes \(NFRs\) to judge against: .*docs\/adr\/0001-architecture\.md, under Quality attributes$/m)
})

test('the design reviewer’s brief takes a quality attributes section marked not recorded in any emphasis or case as no targets', () => {
  // Given a committed architecture ADR whose quality attributes read "*not recorded*"
  const dir = project()
  mkdirSync(join(dir, 'docs', 'adr'), { recursive: true })
  writeFileSync(join(dir, 'docs', 'adr', '0001-architecture.md'), '# Architecture\n\n## Quality attributes\n\n*not recorded*: no targets yet.\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'Record the architecture')

  // When the design reviewer's brief is rendered
  const { stdout } = runScript(SCRIPT, dir, ['design-reviewer', '--slot', 'what=The cart total starts at 1.', '--slot', 'files=web/app/cart.ts'])

  // Then there are no targets to judge against
  assert.match(stdout, /^The quality attributes \(NFRs\) to judge against: none recorded, so judge against no NFR target$/m)
})

test('the retro miner’s brief names the design findings logs, or none when the project has none yet', () => {
  // Given a branch with no design findings log
  const dir = project()
  const slots = ['--slot', 'transcripts=report-adversary.txt', '--slot', 'pack=pack.md', '--slot', 'memory=none', '--slot', 'usage=unavailable']

  // When the retro miner's brief is rendered, before and after a branch's log is written
  const before = runScript(SCRIPT, dir, ['retro-miner', ...slots])
  mkdirSync(join(dir, 'docs', 'design-findings'), { recursive: true })
  writeFileSync(join(dir, 'docs', 'design-findings', 'order-table.md'), '# Design findings on order-table\n')
  const after = runScript(SCRIPT, dir, ['retro-miner', ...slots])

  // Then the first reads none and the second the logs' directory at the repo's top
  assert.equal(before.status, 0, before.stderr)
  assert.equal(after.status, 0, after.stderr)
  assert.equal(before.stdout.match(/^The design findings logs: (.+)$/m)?.[1], 'none')
  assert.equal(after.stdout.match(/^The design findings logs: (.+)$/m)?.[1], join(dir, 'docs', 'design-findings'))
})

test('the retro miner’s brief carries the run’s rounds and the conductor’s usage, which may be unavailable', () => {
  // Given a branch and the run summary transcript.mjs printed
  const dir = project()
  writeFileSync(join(dir, 'run.txt'), '--- rounds per gate\ncode-reviewer: 2 rounds (findings 3, 2)\n--- conductor usage\nunavailable: no session transcript at /s.jsonl\n')
  const slots = ['--slot', 'transcripts=report-adversary.txt', '--slot', 'pack=pack.md', '--slot', 'memory=none']

  // When the retro miner's brief is rendered with the summary, and without it
  const rendered = runScript(SCRIPT, dir, ['retro-miner', ...slots, '--slot-file', 'usage=run.txt'])
  const without = runScript(SCRIPT, dir, ['retro-miner', ...slots])

  // Then the brief carries the summary whole, and leaving it out stops the render
  assert.equal(rendered.status, 0, rendered.stderr)
  assert.match(rendered.stdout, /\nThe run's rounds per gate, each agent's usage and the conductor's usage:\n--- rounds per gate\ncode-reviewer: 2 rounds \(findings 3, 2\)\n--- conductor usage\nunavailable: no session transcript at \/s\.jsonl\n/)
  assert.match(without.stdout, /^STOP: the retro-miner brief needs every slot filled \("none" when it has nothing\): usage\.\n$/)
})
