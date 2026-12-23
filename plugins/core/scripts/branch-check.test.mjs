import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isArchitecture as asCoreReads } from './architecture-adr.mjs'
import { branchProblems, glossaryProblems, isArchitecture } from './branch-check.mjs'
import { git, gitProject, runScript, writeFiles } from './git-fixture.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'branch-check.mjs')
const adr = (title) => `# ${title}\n\nWe decided it.\n`
/** A temporary debug log, its tag split here so that no check takes this file for one. */
const DEBUG_LOG = `console.log('[DEBUG${'-'}a4f2] due', due)\n`

/** The problems of a branch over [base] that adds [added]. */
const problemsOf = (base, added) => branchProblems(gitProject(base, added), 'origin/main')

test('an ADR a branch adds under a number that is taken is named, on the branch or landed on the default branch since', () => {
  // Given a branch adding a second 0058, and one whose 0058 landed on main after it was cut
  const beside = gitProject({ 'docs/adr/0058-a.md': adr('A') }, { 'docs/adr/0058-b.md': adr('B') })
  const since = gitProject({ 'docs/adr/0057-a.md': adr('A') })
  const cut = git(since, 'rev-parse', 'HEAD')
  writeFiles(since, { 'docs/adr/0058-a.md': adr('A') })
  git(since, 'add', '-A')
  git(since, 'commit', '-qm', 'main moves on')
  git(since, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  git(since, 'reset', '-q', '--hard', cut)
  writeFiles(since, { 'docs/adr/0058-b.md': adr('B') })

  // When each branch is checked
  const [one, other] = [beside, since].map((dir) => branchProblems(dir, 'origin/main'))

  // Then the branch's own is named, with the number that is free
  const problem = (where) => [`docs/adr/0058-b.md: ADR 0058 is already 0058-a.md${where}, so a reference to the number names two decisions. Rename yours to 0059, and what refers to it.`]
  assert.deepEqual([one, other], [problem(''), problem(', on origin/main')])
})

test('an ADR without a title, and a second architecture ADR, are named', () => {
  // Given a branch adding an untitled ADR and an architecture ADR beside the project's own
  const base = { 'docs/adr/0001-architecture.md': adr('Architecture') }

  // When it is checked
  const problems = problemsOf(base, { 'docs/adr/0002-orders.md': 'We keep orders.\n', 'docs/adr/0003-hexagonal.md': adr('Architecture of the api') })

  // Then each says what to do instead
  assert.deepEqual(problems, [
    'docs/adr/0002-orders.md: no title, which the ADR is listed and cited by. Start it with "# <the decision>".',
    'docs/adr/0003-hexagonal.md: 0001-architecture.md is the architecture ADR already, and the workflow reads only the newest. Amend that one in place, or, for another decision, start this one\'s name and title with another word than "architecture".',
  ])
})

test('an ADR with the next number, a gap, a renumbered one, another context’s and a clash that was there before pass', () => {
  // Given branches adding each
  const old = { 'docs/adr/0057-a.md': adr('A'), 'docs/adr/0057-b.md': adr('B') }
  const renumbered = gitProject({ 'docs/adr/0057-a.md': adr('A') })
  git(renumbered, 'mv', 'docs/adr/0057-a.md', 'docs/adr/0059-a.md')
  writeFiles(renumbered, { 'docs/adr/0057-c.md': adr('C') })

  // When each is checked
  const problems = [
    problemsOf(old, { 'docs/adr/0058-c.md': adr('C') }),
    problemsOf(old, { 'docs/adr/0070-c.md': adr('C') }),
    problemsOf(old, { 'billing/docs/adr/0057-c.md': adr('C') }),
    problemsOf(old, { 'docs/adr/0057-a.md': `${adr('A')}More.\n` }),
    branchProblems(renumbered, 'origin/main'),
  ]

  // Then none is a problem
  assert.deepEqual(problems, [[], [], [], [], []])
})

test('an ADR is the architecture ADR to this check exactly when core reads it as one', () => {
  // Given ADRs named and titled for the architecture, and near misses
  const adrs = [['0001-architecture.md', adr('How we build')], ['0002-x.md', adr('1. The architecture')], ['0003-record-architecture-decisions.md', adr('Record architecture decisions')], ['0004-x.md', adr('Architectural tests')]]

  // When both read them
  const here = adrs.map(([file, text]) => isArchitecture(`docs/adr/${file}`, text))

  // Then they agree
  assert.deepEqual(here, adrs.map(([file, text]) => asCoreReads(file, text)))
  assert.deepEqual(here, [true, true, false, false])
})

const glossary = (body) => `# Ordering\n\n## Language\n\n${body}`

test('a glossary term the language gate can’t read is named, whichever way it is written', () => {
  // Given terms with the definition on their line, the colon inside the bold, a dash, a bullet and no colon
  const lines = ['**Order**: A request', '**Order:**', '**Order** — a request', '- **Order**: a request', '**Order**']

  // When each is checked
  const problems = lines.map((line) => glossaryProblems(glossary(`${line}\n`)))

  // Then each says how to write it
  assert.deepEqual(
    problems,
    lines.map((line) => [{ lines: [5], problem: `the language gate can't read the term in "${line}", so it judges no name by it. Write "**Order**:" on a line of its own, and the definition on the next.` }])
  )
})

test('a term defined twice, and one another term avoids, are named', () => {
  // Given a glossary defining Order twice, and Customer avoiding Account, which it also defines
  const text = glossary('**Order**:\nA request.\n\n**Customer**:\nWho orders.\n_Avoid_: Account, buyer\n\n**Account**:\nA login.\n\n**order**:\nA sequence.\n')

  // When it is checked
  const problems = glossaryProblems(text)

  // Then both are named by their lines
  assert.deepEqual(problems, [
    { lines: [10, 12], problem: '**Customer** avoids "Account", which line 12 defines as a term of its own. Drop it from the list, or the term.' },
    { lines: [15, 5], problem: '**order** is defined on line 5 already. Keep one definition, or name the two concepts apart.' },
  ])
})

test('a well-formed glossary passes, bold in its prose, its other sections and its fences included', () => {
  // Given terms in form, a definition that starts bold, relationships, an example dialogue and a fence
  const text = `${glossary('**Order**:\n**Lines** a customer asks for.\n_Avoid_: Purchase, transaction\n\n### Billing\n\n**Invoice**:\nA request for payment.\n\n```md\n**Order**: A request\n```\n')}\n## Relationships\n\n- **Order**: has lines\n\n**Order** — see above\n`

  // When it is checked
  const problems = glossaryProblems(text)

  // Then nothing is wrong
  assert.deepEqual(problems, [])
})

test('a term named again outside the terms, and bold inside a definition, pass', () => {
  // Given glossaries naming a term again under another section and in a fence, and definitions that open with a hyphenated term or list states
  const bodies = [
    '**Order**:\nA request.\n\n## Relationships\n\n**Order**:\n\n- has lines\n',
    '**Order**:\nA request.\n\n```md\n**Order**:\nA request.\n```\n',
    '**Order**:\nA request.\n\n**Discount**:\n**Order**-level money off.\n',
    '**Order**:\nIt is one of:\n\n- **Draft**: not sent\n- **Placed**: sent\n',
  ]

  // When each is read
  const problems = bodies.map((body) => glossaryProblems(glossary(body)))

  // Then none has a problem
  assert.deepEqual(problems, bodies.map(() => []))
})

test('only the lines a branch adds to a glossary are judged', () => {
  // Given a glossary with an unreadable term, to which a branch adds a good one, or another bad one
  const old = glossary('**Order**: A request\n')

  // When each branch is checked
  const good = problemsOf({ 'CONTEXT.md': old }, { 'CONTEXT.md': `${old}\n**Invoice**:\nA request for payment.\n` })
  const bad = problemsOf({ 'CONTEXT.md': old }, { 'CONTEXT.md': `${old}\n**Invoice**: a request for payment\n` })

  // Then only the added one is a problem
  assert.deepEqual(good, [])
  assert.equal(bad.length, 1)
  assert.match(bad[0], /^CONTEXT\.md:7: the language gate can't read the term in "\*\*Invoice\*\*: a request/)
})

test('a tagged debug log a branch adds is named, committed or not', () => {
  // Given a branch with one in a changed file and one in a new file
  const dir = gitProject({ 'web/due.ts': 'export const due = 1\n' }, { 'web/due.ts': `export const due = 1\n${DEBUG_LOG}` })
  git(dir, 'commit', '-qam', 'work')
  writeFiles(dir, { 'api/Due.kt': 'log.debug("[DEBUG' + '-cart] due")\n' })

  // When it is run as the workflow runs it
  const { status, stdout } = runScript(SCRIPT, dir, ['--base', 'origin/main'])

  // Then both are named, and the check fails
  assert.equal(status, 1)
  assert.equal(
    stdout,
    `branch check: 2 problems\n- api/Due.kt:1: [DEBUG${'-'}cart] tags a temporary debug log, left behind here. Remove it, or drop the tag from a log that is meant to stay.\n- web/due.ts:2: [DEBUG${'-'}a4f2] tags a temporary debug log, left behind here. Remove it, or drop the tag from a log that is meant to stay.\n`
  )
})

test('an untagged log, a tag in Markdown and one that was there before pass', () => {
  // Given a branch adding a log that stays and a note quoting the tag, beside an old tagged log
  const dir = gitProject({ 'web/old.ts': DEBUG_LOG }, { 'web/old.ts': `${DEBUG_LOG}logger.debug('due date moved to a business day')\n`, 'docs/notes.md': DEBUG_LOG })

  // When it is run as the workflow runs it
  const { status, stdout } = runScript(SCRIPT, dir, ['--base', 'origin/main'])

  // Then it is clean
  assert.deepEqual([status, stdout], [0, 'branch check: clean\n'])
})

test('an untracked checkout or link to a folder in the project is passed over', () => {
  // Given a project holding another git checkout and a link to a folder, neither ignored
  const dir = gitProject({ 'skills/a.md': 'a\n' })
  mkdirSync(join(dir, 'worktrees/w1'), { recursive: true })
  git(join(dir, 'worktrees/w1'), 'init', '-q')
  writeFiles(dir, { 'worktrees/w1/a.ts': DEBUG_LOG })
  symlinkSync('skills', join(dir, 'link'))

  // When the branch is checked
  const problems = branchProblems(dir, 'origin/main')

  // Then neither is read
  assert.deepEqual(problems, [])
})

test('a copy of the script runs piped into node, away from the plugin, and a project in a folder is checked by itself', () => {
  // Given a repo whose web project is clean and whose api project left a debug log
  const dir = gitProject({ 'web/a.ts': 'a\n', 'api/a.kt': 'a\n' }, { 'api/a.kt': `a\n${DEBUG_LOG}` })

  // When it is piped into node in each project's folder
  const [web, api] = ['web', 'api'].map((project) => spawnSync('node', ['--input-type=module', '-', '--base', 'origin/main'], { cwd: join(dir, project), input: readFileSync(SCRIPT), encoding: 'utf8' }))

  // Then only the api project fails, its file named from its folder
  assert.deepEqual([web.status, api.status], [0, 1])
  assert.match(api.stdout, /^- a\.kt:2: /m)
})
