import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, gitProject, runScript } from './git-fixture.mjs'
import { readEvents } from './events.mjs'
import { tempDir } from './temp-dir.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'pack-lint.mjs')

/**
 * A run dir holding two transcripts, a survivors file with two lines, a red log, and the pack given
 * as its [sources] and [rows], in [dir] when given. A row of five cells is classed `logic`, caught
 * at `own-review`, so a test about the other columns needn't spell them.
 */
function run(sources, rows, dir = tempDir('pack-lint-')) {
  mkdirSync(join(dir, 'red'))
  writeFileSync(join(dir, 'reviewer.jsonl'), '{}\n')
  writeFileSync(join(dir, 'triager.jsonl'), '{}\n')
  writeFileSync(join(dir, 'react-web.survivors'), 'src/cart.ts:3\tEqualityOperator → >=\tSurvived\nsrc/cart.ts:9\tBlockStatement → {}\tNoCoverage\n')
  writeFileSync(join(dir, 'red', 'CR-1.log'), 'exit: 1\n')
  writeFileSync(join(dir, 'test-weakening.log'), 'test weakening: base 1a2b3c4, 2 test files changed, 2 findings\n')
  writeFileSync(join(dir, 'test-weakening.tsv'), 'web/src/cart.test.ts:4\tskipped\tcart > adds\tnow skipped by it.skip\napi/src/test/kotlin/CartTest.kt:7\tdeleted\tCartTest > totals\tno test of this name or body remains (line on the base)\n')
  writeFileSync(join(dir, 'test-weakening-2.log'), 'test weakening: base 1a2b3c4, 2 test files changed, 0 findings\n')
  writeFileSync(join(dir, 'test-weakening-2.tsv'), '')
  writeFileSync(join(dir, 'test-weakening-3.log'), 'test weakening: base 1a2b3c4, 2 test files changed, 1 finding\n')
  writeFileSync(join(dir, 'test-weakening-3.tsv'), 'web/src/cart.test.ts:4\tskipped\tcart > adds\tnow skipped by it.skip\n')
  writeFileSync(join(dir, 'issue.md'), '# 42: Empty carts\n\n## Acceptance criteria\n\n- [ ] An empty cart\n  shows no total.\n')
  const table = (head, lines) => [`| ${head.join(' | ')} |`, `|${head.map(() => ' --- |').join('')}`, ...lines.map((cells) => `| ${cells.join(' | ')} |`)].join('\n')
  writeFileSync(
    join(dir, 'pack.md'),
    `# Resolutions pack\n\n## Sources\n\n${table(['agent', 'transcript', 'findings'], sources)}\n\n## Resolutions\n\n${table(['id', 'agent', 'finding', 'remedy', 'resolution', 'class', 'step'], rows.map((cells) => (cells.length === 5 ? [...cells, 'logic', 'own-review'] : cells)))}\n`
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

test("the lint fails on a class or a step that isn't on its fixed list, or left empty", () => {
  // Given rows with an unknown class, an empty class, and an unknown step
  const dir = run(
    [['code-reviewer', 'reviewer.jsonl', '3']],
    [
      ['CR-1', 'code-reviewer', 'the total rounds half down', 'round half up', 'FIXED: a total of 2.005 rounds to 2.01 — red red/CR-1.log', 'rounding', 'test'],
      ['CR-2', 'code-reviewer', 'an empty cart throws', 'return 0', 'FIXED: an empty cart totals 0 — red red/CR-1.log', '', 'test'],
      ['CR-3', 'code-reviewer', 'the helper duplicates format()', 'call format()', 'Dismissed: format() pads to 8', 'design', 'code review'],
    ]
  )

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then each is named with the list it must come from
  assert.equal(status, 1)
  const classes = 'missing-behaviour, logic, edge-case, interface, concurrency, security, test-gap, test-weakened, design, naming-docs, build-config'
  assert.deepEqual(stdout.trimEnd().split('\n'), [
    'pack lint: 3 problems. Fix the pack before the resolutions pass reads it.',
    `- CR-1: the class reads "rounding"; it is one of ${classes}.`,
    `- CR-2: the class reads ""; it is one of ${classes}.`,
    '- CR-3: the step reads "code review"; it is one of own-review, lint, skill-rule, test, tdd-red, judge-only.',
  ])
})

test("a clean lint on an issue's branch logs each finding's agent, class, step and outcome, never its text, and a failing or --no-log one logs nothing", () => {
  // Given a pack on issue 42's branch holding a fixed finding, a dismissal, a refactor and a mutant triager's re-run row, one row's class and step in backticks as the reference shows them
  const dir = gitProject({ 'README.md': 'cart\n' })
  git(dir, 'switch', '-qc', '42-cart')
  run(
    [['code-reviewer-2', 'reviewer.jsonl', '2'], ['design-reviewer', 'reviewer.jsonl', '1'], ['mutant-triager (react web)', 'triager.jsonl', 'survivors react-web.survivors']],
    [
      ['CR-1', 'code-reviewer-2', 'the total rounds half down', 'round half up', 'FIXED: a total of 2.005 rounds to 2.01 — red red/CR-1.log', 'logic', 'test'],
      ['CR-2', 'code-reviewer-2', 'the helper duplicates format()', 'call format()', 'Dismissed: format() pads to 8', 'design', 'own-review'],
      ['DR-1', 'design-reviewer', 'invoiceSummary formats cents by hand', 'call formatCents', 'REFACTORED: 1a2b3c4 — check red/CR-1.log', 'design', 'lint'],
      ['MT-1', 'mutant-triager (react web)', 'src/cart.ts:3 real gap', 'test the boundary', 'FIXED: a total of 2.005 rounds to 2.01 — red red/CR-1.log', 'test-gap', 'tdd-red'],
      ['MT-2', 'mutant-triager (react web)', 'src/cart.ts:9 equivalent', 'none', 'Equivalent: reduce from 0 returns 0', '`test-gap`', '`judge-only`'],
    ],
    dir
  )

  // When it is linted clean, again with --no-log as the conformance check lints it, then once more after a row loses its class
  const clean = runScript(SCRIPT, dir, ['pack.md'])
  const unlogged = runScript(SCRIPT, dir, ['--no-log', 'pack.md'])
  writeFileSync(join(dir, 'pack.md'), readFileSync(join(dir, 'pack.md'), 'utf8').replace('| logic | test |', '|  | test |'))
  const failing = runScript(SCRIPT, dir, ['pack.md'])

  // Then the first clean run logged one findings event, each row with its outcome and bare class and none of its text, and the others none
  assert.deepEqual([clean.status, unlogged.status, failing.status], [0, 0, 1], clean.stdout)
  const events = readEvents(join(dir, '.git', 'skrymer-ai', 'events', '42.jsonl')).filter(({ type }) => type === 'findings')
  assert.deepEqual(
    events.map(({ by, rows }) => [by, rows]),
    [
      [
        'pack-lint',
        [
          { id: 'CR-1', agent: 'code-reviewer-2', class: 'logic', step: 'test', outcome: 'fixed' },
          { id: 'CR-2', agent: 'code-reviewer-2', class: 'design', step: 'own-review', outcome: 'other' },
          { id: 'DR-1', agent: 'design-reviewer', class: 'design', step: 'lint', outcome: 'refactored' },
          { id: 'MT-1', agent: 'mutant-triager (react web)', class: 'test-gap', step: 'tdd-red', outcome: 'fixed' },
          { id: 'MT-2', agent: 'mutant-triager (react web)', class: 'test-gap', step: 'judge-only', outcome: 'other' },
        ],
      ],
    ]
  )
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

const WEAKENING = ['test-weakening', 'test-weakening.log', 'weakened test-weakening.tsv']

test('a test weakening finding is restored, citing the re-run, or justified by the criterion that changed the behaviour', () => {
  // Given the test weakening source's two findings, one restored citing a re-run that no longer lists it and one justified by a criterion the issue states
  const rows = [
    ['TW-1', 'test-weakening', 'web/src/cart.test.ts:4 skipped cart > adds', 'restore the test', 'RESTORED: 1a2b3c4 — rerun test-weakening-2.log'],
    ['TW-2', 'test-weakening', 'api/src/test/kotlin/CartTest.kt:7 deleted CartTest > totals', 'restore the test', 'JUSTIFIED: "An empty cart shows no total" — the issue removes the total the test pinned'],
  ]
  const dir = run([...SOURCES, WEAKENING], [...ROWS, ...rows])

  // When it is linted against the issue
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md', '--issue', 'issue.md'])

  // Then it is clean
  assert.deepEqual([status, stdout], [0, 'pack lint: 7 rows from 3 sources, clean.\n'])
})

const FORM = (cell) => `a test weakening finding is restored, "RESTORED: <commit> — rerun <log path>", or justified by the criterion that changed the behaviour, "JUSTIFIED: \"<the criterion, quoted from the issue>\" — <why>", not "${cell}".`

test('the lint fails on a test weakening finding with no row, in another form, justified by words the issue does not state, or restored citing no re-run that drops it', () => {
  // Given a findings file of two tests, one no row names, and rows: FIXED, dismissed, justified unquoted, a missing log, a quote the issue lacks, the first run cited, and a re-run that still lists the test
  const rows = [
    ['TW-1', 'test-weakening', 'web/src/cart.test.ts:4 skipped cart > adds', 'restore the test', 'FIXED: cart adds — red red/CR-1.log'],
    ['TW-2', 'test-weakening', 'api/src/test/kotlin/CartTest.kt:7 deleted', 'restore the test', 'Dismissed: the test was redundant'],
    ['TW-3', 'test-weakening', 'api/src/test/kotlin/CartTest.kt:7 deleted', 'restore the test', 'JUSTIFIED: the test was redundant'],
    ['TW-4', 'test-weakening', 'api/src/test/kotlin/CartTest.kt:7 deleted', 'restore the test', 'RESTORED: 1a2b3c4 — rerun gone.log'],
    ['TW-5', 'test-weakening', 'api/src/test/kotlin/CartTest.kt:7 deleted', 'restore the test', 'JUSTIFIED: "the test was flaky" — covered elsewhere'],
    ['TW-6', 'test-weakening', 'web/src/cart.test.ts:4 skipped cart > adds', 'restore the test', 'RESTORED: 1a2b3c4 — rerun test-weakening.log'],
    ['TW-7', 'test-weakening', 'web/src/cart.test.ts:4 skipped cart > adds', 'restore the test', 'RESTORED: 1a2b3c4 — rerun test-weakening-3.log'],
  ]
  const dir = run([...SOURCES, WEAKENING], [...ROWS, ...rows])

  // When it is linted against the issue
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md', '--issue', 'issue.md'])

  // Then the miscount, the test no row names and each row out of form are named
  assert.equal(status, 1)
  assert.deepEqual(stdout.trimEnd().split('\n'), [
    'pack lint: 9 problems. Fix the pack before the resolutions pass reads it.',
    '- test-weakening: test-weakening.tsv has 2 weakened tests, and the pack rows 7.',
    '- test-weakening: no row names CartTest > totals, which test-weakening.tsv lists.',
    `- TW-1: ${FORM('FIXED: cart adds — red red/CR-1.log')}`,
    `- TW-2: ${FORM('Dismissed: the test was redundant')}`,
    `- TW-3: ${FORM('JUSTIFIED: the test was redundant')}`,
    '- TW-4: the RESTORED cell cites gone.log, which does not exist.',
    '- TW-5: the JUSTIFIED cell quotes "the test was flaky", which issue.md does not state.',
    '- TW-6: the RESTORED cell cites test-weakening.log, which is not a labelled re-run, test-weakening-<n>.log.',
    '- TW-7: the re-run at test-weakening-3.log still lists cart > adds.',
  ])
})

test('a justified test weakening finding needs the issue to check its criterion against', () => {
  // Given a pack whose test weakening finding is justified by a quoted criterion
  const rows = [
    ['TW-1', 'test-weakening', 'web/src/cart.test.ts:4 skipped cart > adds', 'restore the test', 'RESTORED: 1a2b3c4 — rerun test-weakening-2.log'],
    ['TW-2', 'test-weakening', 'api/src/test/kotlin/CartTest.kt:7 deleted CartTest > totals', 'restore the test', 'JUSTIFIED: "An empty cart shows no total" — the issue removes the total the test pinned'],
  ]
  const dir = run([...SOURCES, WEAKENING], [...ROWS, ...rows])

  // When it is linted without the issue
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then the row is named, with the flag that gives the issue
  assert.equal(status, 1)
  assert.match(stdout, /\n- TW-2: a JUSTIFIED cell is checked against the issue's text; lint with --issue <file>\.\n/)
})
