import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, gitProject, runScript, writeFiles } from './git-fixture.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'design-findings.mjs')
const LOGS = join('docs', 'design-findings')
const HEAD = '| date | id | finding | remedy | resolution |\n| --- | --- | --- | --- | --- |\n'
const today = () => {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
}

/** A project on the `feature` branch whose sign-off pack, `pack.md`, holds [rows], each classed `design` and caught at `lint`, with [files] committed on main. */
function project(rows, files = {}) {
  const dir = gitProject({ 'README.md': '# Billing\n', ...files })
  const table = (head, lines) => [`| ${head.join(' | ')} |`, `|${head.map(() => ' --- |').join('')}`, ...lines.map((cells) => `| ${cells.join(' | ')} |`)].join('\n')
  writeFileSync(
    join(dir, 'pack.md'),
    `# Resolutions pack\n\n## Sources\n\n${table(['agent', 'transcript', 'findings'], [['design-reviewer', 'd.jsonl', '2']])}\n\n## Resolutions\n\n${table(['id', 'agent', 'finding', 'remedy', 'resolution', 'class', 'step'], rows.map((cells) => [...cells, 'design', 'lint']))}\n`
  )
  return dir
}

const DR1 = ['DR-1', 'design-reviewer', 'InvoiceList calls fetch itself', 'load through getJson', 'REFACTORED: 4e0eeb9 — check runs/dr-1.log']
const DR2 = ['DR-2', 'design-reviewer', 'an unused cache option', 'drop the option', 'REFACTORED: 4e0eeb9 — check runs/dr-2.log']
const CR1 = ['CR-1', 'code-reviewer', 'the total rounds half down', 'round half up', 'FIXED: 2.005 rounds to 2.01 — red red/CR-1.log']
const row = ([id, , finding, remedy, resolution]) => `| ${today()} | ${id} | ${finding} | ${remedy} | ${resolution} |\n`

test('the branch’s log is started with its table, and holds one row per design finding, never another agent’s', () => {
  // Given a pack with two design findings and a code-review finding, on a branch whose name has a slash
  const dir = project([DR1, CR1, DR2])
  git(dir, 'switch', '-qc', 'team/invoice-list')

  // When the design findings are logged
  const { status, stdout, stderr } = runScript(SCRIPT, dir, ['pack.md'])

  // Then the branch's own log holds the two design findings, dated today
  assert.equal(status, 0, stderr)
  const log = join(LOGS, 'team-invoice-list.md')
  assert.equal(stdout, `design findings: 2 logged in ${log}.\n`)
  const text = readFileSync(join(dir, log), 'utf8')
  assert.ok(text.startsWith('# Design findings on team/invoice-list\n'), text)
  assert.ok(text.endsWith(HEAD + row(DR1) + row(DR2)), text)
})

test('a re-run adds only the findings not logged, below the table’s rows and above any note after it, whatever its padding', () => {
  // Given the branch's log, its table padded by a formatter, holding DR-1 from an earlier sign-off with a note below
  const padded = '| date       | id   | finding | remedy | resolution |\n| ---------- | ---- | --- | --- | --- |\n'
  const earlier = '| 2026-11-02 | DR-1 | a pass-through wrapper over getJson | inline it | REFACTORED: 1a2b3c4 — check runs/dr-1.log |\n'
  const before = `# Design findings on feature\n\n${padded}${earlier}${row(DR2)}\nA note.\n`
  const dir = project([DR1, DR2], { [join(LOGS, 'feature.md')]: before })

  // When this sign-off's DR-1, a different finding, and its DR-2, already there, are logged
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then only the new DR-1 is added, as the table's last row
  assert.equal(status, 0)
  assert.equal(stdout, `design findings: 1 logged in ${join(LOGS, 'feature.md')}, 1 already there.\n`)
  assert.equal(readFileSync(join(dir, LOGS, 'feature.md'), 'utf8'), `# Design findings on feature\n\n${padded}${earlier}${row(DR2)}${row(DR1)}\nA note.\n`)
})

test('a finding with an escaped pipe is logged whole', () => {
  // Given a design finding about a union type, its pipe escaped
  const union = ['DR-1', 'design-reviewer', 'the prop is typed `string \\| null` where Invoice exists', 'type it as Invoice', 'REFACTORED: 4e0eeb9 — check runs/dr-1.log']
  const dir = project([union])

  // When the design findings are logged
  runScript(SCRIPT, dir, ['pack.md'])

  // Then its row keeps every cell in place
  assert.ok(readFileSync(join(dir, LOGS, 'feature.md'), 'utf8').endsWith(row(union)))
})

test('a pack with no design finding leaves the log unwritten', () => {
  // Given a pack whose only finding is a code reviewer's
  const dir = project([CR1])

  // When the design findings are logged
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then nothing is written
  assert.deepEqual([status, stdout, existsSync(join(dir, LOGS))], [0, 'design findings: none in the pack.\n', false])
})

test('a log with no findings table, and a detached HEAD, each stop rather than log blind', () => {
  // Given a log someone rewrote without its table, and a second checkout at a bare commit
  const dir = project([DR1])
  writeFiles(dir, { [join(LOGS, 'feature.md')]: '# Design findings on feature\n\nNotes only.\n' })
  const detached = project([DR1])
  git(detached, 'switch', '-q', '--detach')

  // When the design findings are logged in each
  const rewritten = runScript(SCRIPT, dir, ['pack.md'])
  const headless = runScript(SCRIPT, detached, ['pack.md'])

  // Then each stops, saying why
  assert.deepEqual([rewritten.status, rewritten.stdout], [1, `STOP: ${join(LOGS, 'feature.md')} has no findings table: | date | id | finding | remedy | resolution |.\n`])
  assert.deepEqual([headless.status, headless.stdout], [1, 'STOP: HEAD is detached, so the findings have no branch to be logged under. Check out the feature branch.\n'])
})
