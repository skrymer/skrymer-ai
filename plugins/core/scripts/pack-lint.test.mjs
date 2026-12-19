import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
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
