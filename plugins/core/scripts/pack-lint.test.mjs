import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runScript } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'pack-lint.mjs')

/** A run dir holding two transcripts, a survivors file with two lines, a red log, and the pack given as its [sources] and [rows]. */
function run(sources, rows) {
  const dir = tempDir('pack-lint-')
  mkdirSync(join(dir, 'red'))
  writeFileSync(join(dir, 'reviewer.jsonl'), '{}\n')
  writeFileSync(join(dir, 'triager.jsonl'), '{}\n')
  writeFileSync(join(dir, 'react-web.survivors'), 'src/cart.ts:3\tEqualityOperator → >=\tSurvived\nsrc/cart.ts:9\tBlockStatement → {}\tNoCoverage\n')
  writeFileSync(join(dir, 'red', 'CR-1.log'), 'exit: 1\n')
  const table = (head, lines) => [`| ${head.join(' | ')} |`, `|${head.map(() => ' --- |').join('')}`, ...lines.map((cells) => `| ${cells.join(' | ')} |`)].join('\n')
  writeFileSync(
    join(dir, 'pack.md'),
    `# Resolutions pack\n\n## Sources\n\n${table(['agent', 'transcript', 'findings'], sources)}\n\n## Resolutions\n\n${table(['id', 'agent', 'finding', 'remedy', 'resolution'], rows)}\n`
  )
  return dir
}

const SOURCES = [
  ['code-reviewer', 'reviewer.jsonl', '2'],
  ['mutant-triager (react web)', 'triager.jsonl', 'survivors react-web.survivors'],
]
const ROWS = [
  ['CR-1', 'code-reviewer', 'the total rounds half down', 'round half up', 'FIXED: a total of 2.005 rounds to 2.01 — red red/CR-1.log'],
  ['CR-2.a', 'code-reviewer', 'the helper duplicates format()', 'call format()', 'Dismissed: format() pads to 8; quoted at app/format.ts:4'],
  ['CR-2.b', 'code-reviewer', 'the helper duplicates format()', 'delete the helper', 'Dismissed: the same reason as CR-2.a'],
  ['MT-1', 'mutant-triager (react web)', 'src/cart.ts:3 real gap', 'test the boundary', 'FIXED: a total of 2.005 rounds to 2.01 — red red/CR-1.log'],
  ['MT-2', 'mutant-triager (react web)', 'src/cart.ts:9 equivalent', 'none', 'Equivalent: reduce from 0 returns 0 for an empty cart'],
]

test('a pack whose rows match their sources, with one remedy each and cited reds, is clean', () => {
  // Given a pack with every finding and survivor rowed, and each FIXED cell citing a red that exists
  const dir = run(SOURCES, ROWS)

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then it is clean
  assert.deepEqual([status, stdout], [0, 'pack lint: 5 rows from 2 sources, clean.\n'])
})

test('the lint fails on a missing finding row, a miscount against the survivors file, a malformed or uncited FIXED cell, and two remedies in a row', () => {
  // Given a pack missing CR-2, missing a survivor row, with a FIXED cell out of form, one citing no log, and a row with two remedies
  const rows = [
    ['CR-1', 'code-reviewer', 'the total rounds half down', 'round half up; add a test at 2.005', 'FIXED: a total of 2.005 rounds to 2.01 — red red/CR-1.log'],
    ['MT-1', 'mutant-triager (react web)', 'src/cart.ts:3 real gap', 'test the boundary', 'FIXED by the boundary test'],
    ['GH-1', 'adversary', 'unreachable from the UI', 'none', 'FIXED: the cart posts it — red red/GH-1.log'],
  ]
  const dir = run([...SOURCES, ['adversary', 'gone.jsonl', '1']], rows)

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then each problem is named, and it fails before any judging starts
  assert.equal(status, 1)
  assert.deepEqual(stdout.trimEnd().split('\n'), [
    'pack lint: 6 problems. Fix the pack before the resolutions pass reads it.',
    '- code-reviewer: returned 2 findings, and the pack rows 1 (CR-1).',
    '- mutant-triager (react web): react-web.survivors has 2 survivors, and the pack rows 1.',
    '- adversary: no transcript at gone.jsonl.',
    '- CR-1: the remedy names two remedies ("round half up; add a test at 2.005"). Split it into one row per remedy.',
    '- MT-1: a FIXED cell reads "FIXED: <test> — red <log path>", not "FIXED by the boundary test".',
    '- GH-1: the FIXED cell cites red/GH-1.log, which does not exist.',
  ])
})

test('a design finding fixed by a refactor cites its commit and the passing check, and only a design finding may', () => {
  // Given a design reviewer's refactor in form, one out of form, one citing no log, and a code reviewer's finding marked refactored
  const dir = run(
    [['design-reviewer', 'reviewer.jsonl', '3'], ['code-reviewer', 'triager.jsonl', '1']],
    [
      ['DR-1', 'design-reviewer', 'invoiceSummary formats cents by hand', 'call formatCents', 'REFACTORED: 1a2b3c4 — check red/CR-1.log'],
      ['DR-2', 'design-reviewer', 'a wrapper only forwards', 'inline it', 'REFACTORED in the last commit'],
      ['DR-3', 'design-reviewer', 'an option nothing sets', 'remove it', 'REFACTORED: 1a2b3c4 — check gone.log'],
      ['CR-1', 'code-reviewer', 'the total rounds half down', 'round half up', 'REFACTORED: 1a2b3c4 — check red/CR-1.log'],
    ]
  )

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then the first passes, and each other is named
  assert.equal(status, 1)
  assert.deepEqual(stdout.trimEnd().split('\n'), [
    'pack lint: 3 problems. Fix the pack before the resolutions pass reads it.',
    '- DR-2: a REFACTORED cell reads "REFACTORED: <commit> — check <log path>", not "REFACTORED in the last commit".',
    '- DR-3: the REFACTORED cell cites gone.log, which does not exist.',
    '- CR-1: only a design finding is fixed by a refactor; a code-reviewer finding is FIXED with a recorded red.',
  ])
})

/** A ledger transcript in [dir] handing back [rows], each `[id, verdict]`, as the acceptance ledger reports them. */
function ledgerTranscript(dir, name, rows) {
  const report = `| id | criterion | verdict | evidence |\n| --- | --- | --- | --- |\n${rows.map(([id, verdict]) => `| ${id} | "A criterion." | ${verdict} | src/cart.ts:3 |`).join('\n')}\n\n## Mutations\n\n\`\`\`json\n[]\n\`\`\`\n`
  writeFileSync(join(dir, name), `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'h', name: 'SubagentHandback', input: { message: report } }] } })}\n`)
}

/** [dir]'s pack with a Ledger table of [rows], each `[ledger, id, red]`, added. */
function withLedger(dir, rows) {
  const lines = rows.map((cells) => `| ${cells.join(' | ')} |`).join('\n')
  writeFileSync(join(dir, 'pack.md'), `${readFileSync(join(dir, 'pack.md'), 'utf8')}\n## Ledger\n\n| ledger | id | red |\n| --- | --- | --- |\n${lines}\n`)
}

test("every MET (test) row of the ledger cites its recorded red, or the finding it became, and the lint is clean", () => {
  // Given a ledger with a pinned row, a row whose test stayed green under its mutation, and a probe row
  const dir = run([['acceptance-ledger', 'ledger.jsonl', '0']], [['AL-1', 'acceptance-ledger', 'AC-2: the test passes under its mutation', 'test the boundary', 'FIXED: a total of 2.005 rounds to 2.01 — red red/CR-1.log']])
  ledgerTranscript(dir, 'ledger.jsonl', [['AC-1', 'MET (test: a total of 2.005 rounds to 2.01)'], ['AC-2', 'MET (test: a total of 0 is 0)'], ['AC-3', 'MET (probe: qty 0)']])
  withLedger(dir, [['acceptance-ledger', 'AC-1', 'MET: a total of 2.005 rounds to 2.01 — red red/CR-1.log'], ['acceptance-ledger', 'AC-2', 'MISSING → AL-1']])

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then it is clean, the demoted row counted as the ledger's finding
  assert.deepEqual([status, stdout], [0, 'pack lint: 1 row from 1 source, clean.\n'])
})

test('the lint refuses a MET (test) row with no recorded red, a red naming another test or no log, and a MISSING citing no finding', () => {
  // Given a re-run ledger's four MET (test) rows, one with no Ledger row, and a Ledger row for a probe
  const dir = run([['acceptance-ledger-2', 'ledger.jsonl', '0']], [])
  ledgerTranscript(dir, 'ledger.jsonl', [['AC-1', 'MET (test: adds two prices)'], ['AC-2', 'MET (test: adds (2) prices)'], ['AC-3', 'MET (test: adds three)'], ['AC-4', 'MET (test: adds four)'], ['AC-5', 'MET (probe: qty 0)']])
  withLedger(dir, [
    ['acceptance-ledger-2', 'AC-2', 'MET: adds three — red red/CR-1.log'],
    ['acceptance-ledger-2', 'AC-3', 'MET: adds three — red red/gone.log'],
    ['acceptance-ledger-2', 'AC-4', 'MISSING → AL-9'],
    ['acceptance-ledger-2', 'AC-5', 'MET by reading'],
  ])

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then each is named, and it fails
  assert.equal(status, 1)
  assert.deepEqual(stdout.trimEnd().split('\n'), [
    'pack lint: 6 problems. Fix the pack before the resolutions pass reads it.',
    '- acceptance-ledger-2: returned 0 findings and 1 MET (test) row its red-proof turned MISSING, and the pack rows 0.',
    '- acceptance-ledger-2 AC-1: a MET (test) row with no recorded red. Prove it with red-proof.mjs --ledger, and row what it prints under Ledger.',
    '- acceptance-ledger-2 AC-2: the red names "adds three", and the row\'s test is "adds (2) prices".',
    '- acceptance-ledger-2 AC-3: the red cites red/gone.log, which does not exist.',
    '- acceptance-ledger-2 AC-4: MISSING → AL-9 cites no Resolutions row of acceptance-ledger-2.',
    '- acceptance-ledger-2 AC-5: the ledger has no MET (test) row by this id; a Ledger cell is "MET: <test> — red <log path>", "MISSING → <resolutions id>" or "LEDGER → <the re-run ledger>", for a MET (test) row only.',
  ])
})

test('a ledger whose transcript holds no report fails, since its rows cannot be checked', () => {
  // Given a ledger source whose transcript never handed back
  const dir = run([['acceptance-ledger', 'reviewer.jsonl', '0']], [])

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then it is named
  assert.equal(status, 1)
  assert.match(stdout, /\n- acceptance-ledger: reviewer\.jsonl holds no hand-back, so its MET \(test\) rows can't be held to their reds\.\n/)
})

test("a row red-proof found the ledger's error cites the re-run that replaced it, and only a re-run the Sources list", () => {
  // Given a ledger whose AC-1 came back LEDGER and was re-run as acceptance-ledger-2, which proved it, and an AC-2 citing a re-run no source lists
  const dir = run([['acceptance-ledger', 'ledger.jsonl', '0'], ['acceptance-ledger-2', 'ledger-2.jsonl', '0']], [])
  ledgerTranscript(dir, 'ledger.jsonl', [['AC-1', 'MET (test: adds two prices)'], ['AC-2', 'MET (test: adds three)']])
  ledgerTranscript(dir, 'ledger-2.jsonl', [['AC-1', 'MET (test: adds two prices)'], ['AC-2', 'MET (test: adds three)']])
  withLedger(dir, [
    ['acceptance-ledger', 'AC-1', 'LEDGER → acceptance-ledger-2'],
    ['acceptance-ledger', 'AC-2', 'LEDGER → acceptance-ledger-3'],
    ['acceptance-ledger-2', 'AC-1', 'MET: adds two prices — red red/CR-1.log'],
    ['acceptance-ledger-2', 'AC-2', 'MET: adds three — red red/CR-1.log'],
  ])

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then only the cell naming no listed re-run fails
  assert.equal(status, 1)
  assert.deepEqual(stdout.trimEnd().split('\n').slice(1), ['- acceptance-ledger AC-2: LEDGER → acceptance-ledger-3 names no later ledger the Sources list.'])
})

test("a MET in none of the ledger's forms, or an id two rows share, fails until a re-run replaces the ledger", () => {
  // Given a ledger whose AC-1 verdict has words after its test, and whose AC-2 restarts in a second issue's table
  const dir = run([['acceptance-ledger', 'ledger.jsonl', '0']], [])
  ledgerTranscript(dir, 'ledger.jsonl', [['AC-1', 'MET (test: adds two prices) at the cap'], ['AC-2', 'MET (probe: qty 0)'], ['AC-2', 'MET (test: adds three)']])

  // When it is linted alone, and again beside a re-run that proved its rows
  const alone = runScript(SCRIPT, dir, ['pack.md'])
  const rerun = run([['acceptance-ledger', 'ledger.jsonl', '0'], ['acceptance-ledger-2', 'ledger-2.jsonl', '0']], [])
  ledgerTranscript(rerun, 'ledger.jsonl', [['AC-1', 'MET (test: adds two prices) at the cap'], ['AC-2', 'MET (probe: qty 0)'], ['AC-2', 'MET (test: adds three)']])
  ledgerTranscript(rerun, 'ledger-2.jsonl', [['AC-1', 'MET (test: adds two prices)']])
  withLedger(rerun, [['acceptance-ledger-2', 'AC-1', 'MET: adds two prices — red red/CR-1.log']])
  const replaced = runScript(SCRIPT, rerun, ['pack.md'])

  // Then each fault is named with the re-run that fixes it, and the replaced ledger's faults no longer count
  assert.equal(alone.status, 1)
  assert.deepEqual(alone.stdout.trimEnd().split('\n').slice(1), [
    `- acceptance-ledger AC-1: the verdict "MET (test: adds two prices) at the cap" is none of the ledger's forms, MET (test: <name>), MET (probe: <value>) or MET (unpinned: <file:line>). Re-run the ledger as acceptance-ledger-2.`,
    '- acceptance-ledger AC-2: 2 rows share the id AC-2; ids run on across every issue, never restarting. Re-run the ledger as acceptance-ledger-2.',
    '- acceptance-ledger AC-2: 2 rows share the id AC-2; ids run on across every issue, never restarting. Re-run the ledger as acceptance-ledger-2.',
  ])
  assert.deepEqual([replaced.status, replaced.stdout], [0, 'pack lint: 0 rows from 2 sources, clean.\n'])
})

test('two MET (test) rows its red-proof turned MISSING and resolved as one finding count once', () => {
  // Given two rows sharing a weak test, both resolved under AL-1
  const dir = run([['acceptance-ledger', 'ledger.jsonl', '0']], [['AL-1', 'acceptance-ledger', 'AC-1 and AC-2: the test passes under each mutation', 'test the boundary', 'FIXED: a total of 2.005 rounds to 2.01 — red red/CR-1.log']])
  ledgerTranscript(dir, 'ledger.jsonl', [['AC-1', 'MET (test: adds two prices)'], ['AC-2', 'MET (test: adds two prices)']])
  withLedger(dir, [['acceptance-ledger', 'AC-1', 'MISSING → AL-1'], ['acceptance-ledger', 'AC-2', 'MISSING → AL-1']])

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then the one finding row matches the one finding they became
  assert.deepEqual([status, stdout], [0, 'pack lint: 1 row from 1 source, clean.\n'])
})

test('a re-run is a source of its own under its label, so two sources naming one agent fail', () => {
  // Given a pack listing the code reviewer's re-run under the bare name again
  const dir = run([...SOURCES, ['code-reviewer', 'triager.jsonl', '0']], ROWS)

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then the duplicate is named with the label it takes
  assert.equal(status, 1)
  assert.match(stdout, /\n- code-reviewer: two sources name this agent\. A re-run's row names it with its label, code-reviewer-2, code-reviewer-3 and on\.\n/)
})
