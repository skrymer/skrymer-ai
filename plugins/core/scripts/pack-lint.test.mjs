import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, gitProject, runScript, writeFiles } from './git-fixture.mjs'
import { GATES } from './config.mjs'
import { AGENT_STEP, RANK } from './conformance.mjs'
import { GATE_JUDGES } from './pack-lint.mjs'
import { copyDir, endSignOff, saveCarry, savePlan, saveRound } from './sign-off-state.mjs'
import { recordRed } from './red-log.mjs'
import { decisionsFile } from './decisions.mjs'
import { eventsFile, logEvent, readEvents } from './events.mjs'
import { tempDir } from './temp-dir.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'pack-lint.mjs')

/**
 * A run dir holding two transcripts, a survivors file with two lines, a red log, and the pack given
 * as its [sources] and [rows], in [dir] when given. A row of five cells is classed `logic`, caught
 * at `own-review`, so a test about the other columns needn't spell them. The sources every pack
 * holds are added, each with no finding, unless [bare], with a resolutions pass that upheld every row.
 */
function run(given, rows, dir = tempDir('pack-lint-'), { bare = false } = {}) {
  const holds = (judge) => given.some(([agent]) => agent.startsWith(judge))
  const sources = [...given, ...(bare ? [] : ['test-weakening', 'adversary', 'acceptance-ledger'].filter((judge) => !holds(judge)).map((judge) => [judge, 'none.jsonl', '0'])), ...(bare || holds('resolutions') ? [] : [['resolutions', 'pass.jsonl', '0']])]
  ledgerTranscript(dir, 'none.jsonl', [])
  passTranscript(dir, 'pass.jsonl', rows.map(([id]) => [id, 'UPHELD']))
  mkdirSync(join(dir, 'red'))
  writeFileSync(join(dir, 'reviewer.jsonl'), '{}\n')
  writeFileSync(join(dir, 'triager.jsonl'), '{}\n')
  writeFileSync(join(dir, 'react-web.survivors'), 'src/cart.ts:3\tEqualityOperator → >=\tSurvived\nsrc/cart.ts:9\tBlockStatement → {}\tNoCoverage\n')
  writeRed(dir, 'CR-1', 'a total of 2.005 rounds to 2.01')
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

/** A resolutions pass's transcript in [dir] handing back [verdicts], each `[id, verdict]`, at [minute] past ten. */
function passTranscript(dir, name, verdicts, minute = '00') {
  const report = `| id | verdict | why |\n| --- | --- | --- |\n${verdicts.map((cells) => `| ${cells.join(' | ')} | read |`).join('\n')}\n`
  writeFileSync(join(dir, name), `${JSON.stringify({ type: 'assistant', timestamp: `2026-12-24T10:${minute}:00Z`, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'h', name: 'SubagentHandback', input: { message: report } }] } })}\n`)
}

/** Writes [dir]'s red/[label].log as red-proof leaves it once [test] failed under its mutation. */
function writeRed(dir, label, test) {
  const log = join(dir, 'red', `${label}.log`)
  writeFileSync(log, `exit: 1\nred: ${test}\n`)
  recordRed(log)
}

const SOURCES = [
  ['code-reviewer', 'reviewer.jsonl', '2'],
  ['mutant-triager-react-web', 'triager.jsonl', 'survivors react-web.survivors'],
]
const ROWS = [
  ['CR-1', 'code-reviewer', 'the total rounds half down', 'round half up', 'FIXED: a total of 2.005 rounds to 2.01 — red red/CR-1.log'],
  ['CR-2.a', 'code-reviewer', 'the helper duplicates format()', 'call format()', 'Dismissed: format() pads to 8; quoted at app/format.ts:4'],
  ['CR-2.b', 'code-reviewer', 'the helper duplicates format()', 'delete the helper', 'Dismissed: the same reason as CR-2.a'],
  ['MT-1', 'mutant-triager-react-web', 'src/cart.ts:3 real gap', 'test the boundary', 'FIXED: a total of 2.005 rounds to 2.01 — red red/CR-1.log'],
  ['MT-2', 'mutant-triager-react-web', 'src/cart.ts:9 equivalent', 'none', 'Equivalent: reduce from 0 returns 0 for an empty cart'],
]

test('a pack whose rows match their sources, with one remedy each and cited reds, is clean', () => {
  // Given a pack with every finding and survivor rowed, and each FIXED cell citing a red that exists
  const dir = run(SOURCES, ROWS)

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then it is clean
  assert.deepEqual([status, stdout], [0, 'pack lint: 5 rows from 6 sources, clean.\n'])
})

test('the lint fails on a missing finding row, a miscount against the survivors file, a malformed or uncited FIXED cell, and two remedies in a row', () => {
  // Given a pack missing CR-2, missing a survivor row, with a FIXED cell out of form, one citing no log, and a row with two remedies
  const rows = [
    ['CR-1', 'code-reviewer', 'the total rounds half down', 'round half up; add a test at 2.005', 'FIXED: a total of 2.005 rounds to 2.01 — red red/CR-1.log'],
    ['MT-1', 'mutant-triager-react-web', 'src/cart.ts:3 real gap', 'test the boundary', 'FIXED by the boundary test'],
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
    '- mutant-triager-react-web: react-web.survivors has 2 survivors, and the pack rows 1.',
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
      ['CR-2', 'code-reviewer', 'an empty cart throws', 'return 0', 'FIXED: a total of 2.005 rounds to 2.01 — red red/CR-1.log', '', 'test'],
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
    '- CR-3: the step reads "code review"; it is one of settling, own-review, lint, skill-rule, test, tdd-red, judge-only.',
  ])
})

test("a clean lint on an issue's branch logs each finding's agent, class, step and outcome, never its text, and a failing or --no-log one logs nothing", () => {
  // Given a pack on issue 42's branch holding a fixed finding, a dismissal, a refactor and a mutant triager's re-run row, one row's class and step in backticks as the reference shows them
  const dir = gitProject({ 'README.md': 'cart\n' })
  git(dir, 'switch', '-qc', '42-cart')
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'Call formatCents')
  const sha = git(dir, 'rev-parse', '--short', 'HEAD')
  run(
    [['code-reviewer-2', 'reviewer.jsonl', '2'], ['design-reviewer', 'reviewer.jsonl', '1'], ['mutant-triager-react-web', 'triager.jsonl', 'survivors react-web.survivors']],
    [
      ['CR-1', 'code-reviewer-2', 'the total rounds half down', 'round half up', 'FIXED: a total of 2.005 rounds to 2.01 — red red/CR-1.log', 'logic', 'test'],
      ['CR-2', 'code-reviewer-2', 'the helper duplicates format()', 'call format()', 'Dismissed: format() pads to 8', 'design', 'settling'],
      ['DR-1', 'design-reviewer', 'invoiceSummary formats cents by hand', 'call formatCents', `REFACTORED: ${sha} — check red/CR-1.log`, 'design', 'lint'],
      ['MT-1', 'mutant-triager-react-web', 'src/cart.ts:3 real gap', 'test the boundary', 'FIXED: a total of 2.005 rounds to 2.01 — red red/CR-1.log', 'test-gap', 'tdd-red'],
      ['MT-2', 'mutant-triager-react-web', 'src/cart.ts:9 equivalent', 'none', 'Equivalent: reduce from 0 returns 0', '`test-gap`', '`judge-only`'],
    ],
    dir
  )

  // When it is linted clean, again with --no-log as the conformance check lints it, then once more after a row loses its class
  const clean = runScript(SCRIPT, dir, ['pack.md'])
  const unlogged = runScript(SCRIPT, dir, ['--no-log', 'pack.md'])
  writeFileSync(join(dir, 'pack.md'), readFileSync(join(dir, 'pack.md'), 'utf8').replace('| logic | test |', '|  | test |'))
  const failing = runScript(SCRIPT, dir, ['pack.md'])

  // Then the first clean run logged one findings event, each row with its outcome and bare class, a survivor's with a digest of its subject, and none of its text, and the others none
  assert.deepEqual([clean.status, unlogged.status, failing.status], [0, 0, 1], clean.stdout)
  const events = readEvents(join(dir, '.git', 'skrymer-ai', 'events', '42.jsonl')).filter(({ type }) => type === 'findings')
  assert.deepEqual(
    events.map(({ by, rows }) => [by, rows.map(({ subject, ...cells }) => cells)]),
    [
      [
        'pack-lint',
        [
          { id: 'CR-1', agent: 'code-reviewer-2', class: 'logic', step: 'test', outcome: 'fixed' },
          { id: 'CR-2', agent: 'code-reviewer-2', class: 'design', step: 'settling', outcome: 'other' },
          { id: 'DR-1', agent: 'design-reviewer', class: 'design', step: 'lint', outcome: 'refactored' },
          { id: 'MT-1', agent: 'mutant-triager-react-web', class: 'test-gap', step: 'tdd-red', outcome: 'fixed' },
          { id: 'MT-2', agent: 'mutant-triager-react-web', class: 'test-gap', step: 'judge-only', outcome: 'other' },
        ],
      ],
    ]
  )
  assert.deepEqual(events[0].rows.map(({ subject }) => /^[0-9a-f]{12}$/.test(subject)), [false, false, false, true, true])
})

test('a clean lint names what a survivor or a weakened test is about, the same in every run that rows it again, whatever line it moved to', () => {
  // Given two sweeps' survivors, one mutant in both at different lines and one twice in the second, and two runs of the weakening check listing one test
  const dir = gitProject({ 'README.md': 'cart\n' })
  git(dir, 'switch', '-qc', '42-cart')
  const given = 'JUSTIFIED: "An empty cart shows no total." — the test pinned the old total'
  const survivor = (id, agent) => [id, agent, 'a survivor', 'none', 'Equivalent: reduce from 0 returns 0']
  run(
    [
      ['mutant-triager-web', 'triager.jsonl', 'survivors react-web.survivors'],
      ['mutant-triager-web-2', 'triager.jsonl', 'survivors second.survivors'],
      ['test-weakening', 'test-weakening.log', 'weakened test-weakening-3.tsv'],
      ['test-weakening-2', 'test-weakening.log', 'weakened test-weakening-3.tsv'],
    ],
    [
      survivor('MT-1', 'mutant-triager-web'),
      survivor('MT-2', 'mutant-triager-web'),
      survivor('MT2-1', 'mutant-triager-web-2'),
      survivor('MT2-2', 'mutant-triager-web-2'),
      ['TW-1', 'test-weakening', 'cart > adds is skipped', 'none', given],
      ['TW2-1', 'test-weakening-2', 'cart > adds is skipped', 'none', given],
    ],
    dir
  )
  writeFileSync(join(dir, 'second.survivors'), 'src/cart.ts:7\tEqualityOperator → >=\tNoCoverage\nsrc/cart.ts:12\tEqualityOperator → >=\tSurvived\n')

  // When it is linted clean
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md', '--issue', 'issue.md'])

  // Then the mutant in both sweeps and the test in both runs keep their subject, and each other row has one of its own
  assert.equal(status, 0, stdout)
  const [{ rows }] = readEvents(join(dir, '.git', 'skrymer-ai', 'events', '42.jsonl')).filter(({ type }) => type === 'findings')
  const [first, other, again, twice, weakened, reweakened] = rows.map(({ subject }) => subject)
  assert.match(first, /^[0-9a-f]{12}$/)
  assert.deepEqual([again, reweakened], [first, weakened])
  assert.equal(new Set([first, other, twice, weakened]).size, 4)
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
  const report = `| id | criterion | verdict | evidence |\n| --- | --- | --- | --- |\n${rows.map((cells) => `| ${cells[0]} | ${cells.length > 2 ? cells[1] : '"A criterion."'} | ${cells.at(-1)} | src/cart.ts:3 |`).join('\n')}\n\n## Mutations\n\n\`\`\`json\n[]\n\`\`\`\n`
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
  assert.deepEqual([status, stdout], [0, 'pack lint: 1 row from 4 sources, clean.\n'])
})

test('each half of a split criterion needs a red of its own, and may become a finding while the other is proved', () => {
  // Given a criterion split in three rows: one proved, one turned a finding, and one the pack leaves out
  const dir = run([['acceptance-ledger', 'ledger.jsonl', '0']], [['AL-1', 'acceptance-ledger', 'AC-1.b: the test passes under its mutation', 'test the boundary', 'FIXED: a total of 2.005 rounds to 2.01 — red red/CR-1.log']])
  ledgerTranscript(dir, 'ledger.jsonl', [['AC-1.a', 'MET (test: a total of 2.005 rounds to 2.01)'], ['AC-1.b', 'MET (test: a total of 0 is 0)'], ['AC-1.c', 'MET (test: a total of 1 is 1)']])
  withLedger(dir, [['acceptance-ledger', 'AC-1.a', 'MET: a total of 2.005 rounds to 2.01 — red red/CR-1.log'], ['acceptance-ledger', 'AC-1.b', 'MISSING → AL-1']])

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then only the half left out is named
  assert.equal(status, 1)
  assert.deepEqual(stdout.trimEnd().split('\n'), [
    'pack lint: 1 problem. Fix the pack before the resolutions pass reads it.',
    '- acceptance-ledger AC-1.c: a MET (test) row with no recorded red. Prove it with red-proof.mjs --ledger, and row what it prints under Ledger.',
  ])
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
    ['acceptance-ledger-2', 'AC-1', 'MET: adds two prices — red red/AC-1.log'],
    ['acceptance-ledger-2', 'AC-2', 'MET: adds three — red red/AC-2.log'],
  ])
  writeRed(dir, 'AC-1', 'adds two prices')
  writeRed(dir, 'AC-2', 'adds three')

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then only the cell naming no listed re-run fails
  assert.equal(status, 1)
  assert.deepEqual(stdout.trimEnd().split('\n').slice(1), ['- acceptance-ledger AC-2: LEDGER → acceptance-ledger-3 names no later ledger the Sources list.'])
})

test('a LEDGER row waits for the next ledger until the last lint, and for no other', () => {
  // Given the last ledger's three rows, one waiting for the next ledger, one for the one after it and one for itself
  const dir = run([['acceptance-ledger', 'ledger.jsonl', '0']], [])
  ledgerTranscript(dir, 'ledger.jsonl', [['AC-1', 'MET (test: adds two prices)'], ['AC-2', 'MET (test: adds three)'], ['AC-3', 'MET (test: adds none)']])
  withLedger(dir, [
    ['acceptance-ledger', 'AC-1', 'LEDGER → acceptance-ledger-2'],
    ['acceptance-ledger', 'AC-2', 'LEDGER → acceptance-ledger-3'],
    ['acceptance-ledger', 'AC-3', 'LEDGER → acceptance-ledger'],
  ])

  // When it is linted beside the second round, and at the end
  const beside = runScript(SCRIPT, dir, ['pack.md'])
  const last = runScript(SCRIPT, dir, ['pack.md', '--final'])

  // Then only the first row passes the one, and none the other
  const unlisted = (id, ledger) => `- acceptance-ledger ${id}: LEDGER → ${ledger} names no later ledger the Sources list.`
  assert.deepEqual(beside.stdout.trimEnd().split('\n').slice(1), [unlisted('AC-2', 'acceptance-ledger-3'), unlisted('AC-3', 'acceptance-ledger')])
  assert.equal(last.status, 1)
  assert.ok(last.stdout.includes(unlisted('AC-1', 'acceptance-ledger-2')), last.stdout)
})

test("a LEDGER row of the second round's ledger is settled at the last lint as a finding of that ledger with its own red, and not without that finding", () => {
  // Given two rounds' ledgers, the second's AC-1 naming a test the runner doesn't know, with and without the finding it became
  const settled = [['AL-1', 'acceptance-ledger-2', 'AC-1 names no test the runner knows', 'prove it by its full name', 'FIXED: cart > adds two prices — red red/AL-1.log']]
  const packOf = (rows) => {
    const dir = run([['acceptance-ledger', 'none.jsonl', '0'], ['acceptance-ledger-2', 'ledger-2.jsonl', '0']], rows)
    ledgerTranscript(dir, 'ledger-2.jsonl', [['AC-1', 'MET (test: adds two prices)']])
    passTranscript(dir, 'pass.jsonl', [['AL-1', 'UPHELD'], ['acceptance-ledger-2 AC-1', 'UPHELD']])
    withLedger(dir, [['acceptance-ledger-2', 'AC-1', 'MISSING → AL-1']])
    writeRed(dir, 'AL-1', 'cart > adds two prices')
    return dir
  }

  // When each is linted for the last time
  const [kept, lost] = [settled, []].map((rows) => runScript(SCRIPT, packOf(rows), ['pack.md', '--final']))

  // Then the first is clean, and the second says which finding is missing
  assert.deepEqual([kept.status, kept.stdout], [0, 'pack lint: 1 row from 5 sources, clean.\n'])
  assert.equal(lost.status, 1)
  assert.match(lost.stdout, /^- acceptance-ledger-2 AC-1: MISSING → AL-1 cites no Resolutions row of acceptance-ledger-2\.$/m)
})

test('a row that waits for the next ledger hides no fault of the ledger it is in', () => {
  // Given a ledger with a row that waits and one whose verdict won't read
  const dir = run([['acceptance-ledger', 'ledger.jsonl', '0']], [])
  ledgerTranscript(dir, 'ledger.jsonl', [['AC-1', 'MET (test: adds two prices)'], ['AC-2', 'MET (test: adds three) at the cap']])
  withLedger(dir, [['acceptance-ledger', 'AC-1', 'LEDGER → acceptance-ledger-2']])

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then the fault still asks for the re-run
  assert.equal(status, 1)
  assert.match(stdout, /acceptance-ledger AC-2: .*Re-run the ledger as acceptance-ledger-2\./)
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
  withLedger(rerun, [['acceptance-ledger-2', 'AC-1', 'MET: adds two prices — red red/AC-1.log']])
  writeRed(rerun, 'AC-1', 'adds two prices')
  const replaced = runScript(SCRIPT, rerun, ['pack.md'])

  // Then each fault is named with the re-run that fixes it, and the replaced ledger's faults no longer count
  assert.equal(alone.status, 1)
  assert.deepEqual(alone.stdout.trimEnd().split('\n').slice(1), [
    `- acceptance-ledger AC-1: the verdict "MET (test: adds two prices) at the cap" is none of the ledger's forms, MET (test: <name>), MET (probe: <value>) or MET (unpinned: <file:line>). Re-run the ledger as acceptance-ledger-2.`,
    '- acceptance-ledger AC-2: 2 rows share the id AC-2; ids run on across every issue, never restarting. Re-run the ledger as acceptance-ledger-2.',
    '- acceptance-ledger AC-2: 2 rows share the id AC-2; ids run on across every issue, never restarting. Re-run the ledger as acceptance-ledger-2.',
  ])
  assert.deepEqual([replaced.status, replaced.stdout], [0, 'pack lint: 0 rows from 5 sources, clean.\n'])
})

test('two MET (test) rows its red-proof turned MISSING and resolved as one finding count once', () => {
  // Given two rows sharing a weak test, both resolved under AL-1
  const dir = run([['acceptance-ledger', 'ledger.jsonl', '0']], [['AL-1', 'acceptance-ledger', 'AC-1 and AC-2: the test passes under each mutation', 'test the boundary', 'FIXED: a total of 2.005 rounds to 2.01 — red red/CR-1.log']])
  ledgerTranscript(dir, 'ledger.jsonl', [['AC-1', 'MET (test: adds two prices)'], ['AC-2', 'MET (test: adds two prices)']])
  withLedger(dir, [['acceptance-ledger', 'AC-1', 'MISSING → AL-1'], ['acceptance-ledger', 'AC-2', 'MISSING → AL-1']])

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then the one finding row matches the one finding they became
  assert.deepEqual([status, stdout], [0, 'pack lint: 1 row from 4 sources, clean.\n'])
})

test('a source is named as its brief was rendered, so its transcript can be checked by that name', () => {
  // Given sources in the names briefs are saved under, a walk's and the weakening check's among them, and others in none
  const named = ['blind-arbiter-CR-2.a', 'code-reviewer-2', 'break-it-tester', 'verify-walker'].map((name) => [name, 'reviewer.jsonl', '0'])
  const free = ['blind-arbiter (split-log)', 'blind-arbiter', 'code-reviewer (round 2)', 'core:security-reviewer', 'the reviewer', 'verify'].map((name) => [name, 'reviewer.jsonl', '0'])

  // When each pack is linted
  const [good, bad] = [named, free].map((more) => runScript(SCRIPT, run([...SOURCES, ...more], ROWS), ['pack.md']))

  // Then the first is clean, and each of the others is named with the form it takes
  assert.deepEqual([good.status, good.stdout], [0, 'pack lint: 5 rows from 10 sources, clean.\n'])
  assert.equal(bad.status, 1)
  const form = 'is named as its brief was saved'
  assert.deepEqual(
    bad.stdout.trimEnd().split('\n').slice(1).map((line) => line.slice(0, line.indexOf(form) + form.length)),
    free.map(([name]) => `- ${name}: a source ${form}`)
  )
  assert.match(bad.stdout, /^- blind-arbiter \(split-log\): a source is named as its brief was saved, blind-arbiter-<label>, the label the pack row id\.$/m)
  assert.match(bad.stdout, /^- code-reviewer \(round 2\): a source is named as its brief was saved, code-reviewer, or code-reviewer-<label> with the label it was rendered with\.$/m)
  assert.match(bad.stdout, /^- the reviewer: a source is named as its brief was saved, <agent> or <agent>-<label>, for one of acceptance-ledger, adversary, .*verify-walker\.$/m)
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
  assert.deepEqual([status, stdout], [0, 'pack lint: 7 rows from 6 sources, clean.\n'])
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

test('a log red-proof left without a red, or of another test, proves neither a fix nor a ledger row', () => {
  // Given a fix citing a proof that stopped, one citing another test's red, one whose test name holds a pipe, and a ledger row citing the stopped proof
  const dir = run(
    [['code-reviewer', 'reviewer.jsonl', '3'], ['acceptance-ledger', 'ledger.jsonl', '0']],
    [
      ['CR-1', 'code-reviewer', 'the total rounds half down', 'round half up', 'FIXED: cart > total — red red/stopped.log'],
      ['CR-2', 'code-reviewer', 'an empty cart throws', 'return 0', 'FIXED: cart > empty — red red/CR-1.log'],
      ['CR-3', 'code-reviewer', 'a pipe splits the name', 'escape it', 'FIXED: cart > a \\| b — red red/pipe.log'],
    ]
  )
  writeFileSync(join(dir, 'red', 'stopped.log'), 'without the mutation:\nexit: 0\nexit: 0\n')
  writeRed(dir, 'pipe', 'cart > a | b')
  ledgerTranscript(dir, 'ledger.jsonl', [['AC-1', 'MET (test: cart > total)']])
  withLedger(dir, [['acceptance-ledger', 'AC-1', 'MET: cart > total — red red/stopped.log']])

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then the three without a red of their own test are named with what to do, and the pipe is read as the runner printed it
  assert.equal(status, 1)
  const unproved = (log, name) => `cites ${log}, which doesn't end "red: ${name}", so it records no red of that test: the proof stopped, or was another test's. Prove it with red-proof.mjs, and cite the log it prints.`
  assert.deepEqual(stdout.trimEnd().split('\n').slice(1), [
    `- acceptance-ledger AC-1: the red ${unproved('red/stopped.log', 'cart > total')}`,
    `- CR-1: the FIXED cell ${unproved('red/stopped.log', 'cart > total')}`,
    `- CR-2: the FIXED cell ${unproved('red/CR-1.log', 'cart > empty')}`,
  ])
})

test("a log red-proof didn't write, or one changed since, is no red, though it ends as one", () => {
  // Given a fix citing a log written by hand, one citing a recorded log edited since, and a ledger row citing the first
  const dir = run(
    [['code-reviewer', 'reviewer.jsonl', '2'], ['acceptance-ledger', 'ledger.jsonl', '0']],
    [
      ['CR-1', 'code-reviewer', 'the total rounds half down', 'round half up', 'FIXED: cart > total — red red/by-hand.log'],
      ['CR-2', 'code-reviewer', 'an empty cart throws', 'return 0', 'FIXED: cart > empty — red red/edited.log'],
    ]
  )
  writeFileSync(join(dir, 'red', 'by-hand.log'), 'exit: 1\nred: cart > total\n')
  writeRed(dir, 'edited', 'cart > other')
  writeFileSync(join(dir, 'red', 'edited.log'), 'exit: 1\nred: cart > empty\n')
  ledgerTranscript(dir, 'ledger.jsonl', [['AC-1', 'MET (test: cart > total)']])
  withLedger(dir, [['acceptance-ledger', 'AC-1', 'MET: cart > total — red red/by-hand.log']])

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then each is named, with the recorder to use
  assert.equal(status, 1)
  const problems = stdout.trimEnd().split('\n').slice(1)
  assert.deepEqual(problems.map((line) => line.split(', which red-proof.mjs did not write')[0]), ['- acceptance-ledger AC-1: the red cites red/by-hand.log', '- CR-1: the FIXED cell cites red/by-hand.log', '- CR-2: the FIXED cell cites red/edited.log'])
  for (const line of problems) assert.match(line, /Prove it with red-proof\.mjs/)
})

test('a pack lists the judges every sign-off runs and those its plan selected, a re-run counting as its agent', () => {
  // Given a branch whose plan selected code-review, security, verify and the diagram auditor, a pack listing only the code reviewer's re-run, and one listing them all
  const dir = gitProject({ 'README.md': 'cart\n' })
  savePlan(dir, { gates: ['simplify', 'code-review', 'security', 'verify'], diagrams: true })
  run([['code-reviewer-2', 'reviewer.jsonl', '0']], [], dir, { bare: true })
  const short = runScript(SCRIPT, dir, ['pack.md'])
  const whole = gitProject({ 'README.md': 'cart\n' })
  savePlan(whole, { gates: ['simplify', 'code-review', 'security', 'verify'], diagrams: true })
  run([['code-reviewer', 'reviewer.jsonl', '0'], ['security-reviewer', 'reviewer.jsonl', '0'], ['diagram-auditor', 'reviewer.jsonl', '0'], ['verify-walker', 'reviewer.jsonl', '0']], [], whole)

  // When each is linted
  const clean = runScript(SCRIPT, whole, ['pack.md'])

  // Then each judge with no source is named with why it is owed, and a pack holding them is clean
  assert.equal(short.status, 1)
  const owed = (judge, why) => `- ${judge}: no source, and ${why}. Launch it if it never ran; one that found nothing is still a source, with 0 findings.`
  assert.deepEqual(short.stdout.trimEnd().split('\n').slice(1), [
    owed('test-weakening', 'every sign-off runs it'),
    owed('adversary', 'every sign-off runs it'),
    owed('acceptance-ledger', 'every sign-off runs it'),
    owed('security-reviewer', 'the plan selected security'),
    owed('verify-walker', 'the plan selected verify'),
    owed('diagram-auditor', 'the plan names docs for it'),
  ])
  assert.deepEqual([clean.status, clean.stdout], [0, 'pack lint: 0 rows from 8 sources, clean.\n'])
})

test('each gate the judging message holds names the judge conformance expects for it', () => {
  // Given conformance's step per agent, and the steps that share the judging message, verify by the agent that walks the criteria

  // When the gates config knows are read from it
  const judges = Object.fromEntries(Object.entries(AGENT_STEP).filter(([agent, step]) => GATES.includes(step) && !['break-it-tester', 'verdict-auditor'].includes(agent) && RANK[step] === RANK.adversary).map(([agent, step]) => [step, agent]))

  // Then pack-lint's list is the same
  assert.deepEqual(GATE_JUDGES, judges)
})

test('a refactor keeps every assertion: a rewritten one fails, and a renamed subject or a commit the branch lacks is told apart', () => {
  // Given a commit renaming what a test calls, one changing what it expects, a sha the branch doesn't hold, and one from before it
  const dir = gitProject({ 'src/cart.ts': 'export const total = () => 3\n', 'src/cart.test.ts': "it('adds', () => {\n  expect(total(cart)).toBe(3)\n})\n" })
  const old = git(dir, 'rev-parse', '--short', 'HEAD')
  const commit = (files) => (writeFiles(dir, files), git(dir, 'commit', '-qam', 'refactor'), git(dir, 'rev-parse', '--short', 'HEAD'))
  const renamed = commit({ 'src/cart.ts': 'export const sum = () => 3\n', 'src/cart.test.ts': "it('adds', () => {\n  expect(sum(cart)).toBe(3)\n})\n" })
  const rewritten = commit({ 'src/cart.test.ts': "it('adds', () => {\n  expect(sum(cart)).toBe(4)\n})\n" })
  run(
    [['design-reviewer', 'reviewer.jsonl', '4'], ['test-weakening', 'test-weakening-3.log', 'weakened test-weakening-3.tsv']],
    [
      ['DR-1', 'design-reviewer', 'total hides a sum', 'rename it', `REFACTORED: ${renamed} — check red/CR-1.log`],
      ['DR-2', 'design-reviewer', 'the cart is a bag', 'inline it', `REFACTORED: ${rewritten} — check red/CR-1.log`],
      ['DR-3', 'design-reviewer', 'an option nothing sets', 'remove it', 'REFACTORED: 0123456 — check red/CR-1.log'],
      ['TW-1', 'test-weakening', 'web/src/cart.test.ts:4 skipped cart > adds', 'restore the test', 'RESTORED: 0123456 — rerun test-weakening-2.log'],
      ['DR-4', 'design-reviewer', 'a helper nothing shares', 'inline it', `REFACTORED: ${old} — check red/CR-1.log`],
    ],
    dir
  )

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then the rename passes, and the rewrite and the lost commits are named
  assert.equal(status, 1)
  const lost = (form, sha = '0123456') => `the ${form} cell cites commit ${sha}, which is not one this branch made. Cite the commit that holds the change now, as a rebase or a squash gives it a new one.`
  assert.deepEqual(stdout.trimEnd().split('\n').slice(1), [
    `- DR-2: the refactor ${rewritten} rewrites an assertion in src/cart.test.ts, from toBe(3) to toBe(4). A refactor keeps behaviour, so its tests expect what they did: put the assertion back, or fix the finding red-first and cite it as FIXED. An assertion that belongs to another change goes in a commit of its own.`,
    `- DR-3: ${lost('REFACTORED')}`,
    `- TW-1: ${lost('RESTORED')}`,
    `- DR-4: ${lost('REFACTORED', old)}`,
  ])
})

test("a refactor that changes the line of an assertion the lint can't read is refused by file and line, and one that leaves it alone is not", () => {
  // Given a test file whose last assertion never closes, a commit renaming a call above it, and one renaming the call in it
  const text = 'expect(total(cart)).toBe(3)\nexpect(count(cart)).toBe(2\n'
  const dir = gitProject({ 'src/cart.test.ts': text })
  const commit = (content) => (writeFiles(dir, { 'src/cart.test.ts': content }), git(dir, 'commit', '-qam', 'refactor'), git(dir, 'rev-parse', '--short', 'HEAD'))
  const above = commit(text.replace('total(', 'sum('))
  const within = commit(text.replace('total(', 'sum(').replace('count(', 'size('))
  const row = (id, sha) => [id, 'design-reviewer', 'the name hides what it does', 'rename it', `REFACTORED: ${sha} — check red/CR-1.log`]
  run([['design-reviewer', 'reviewer.jsonl', '2']], [row('DR-1', above), row('DR-2', within)], dir)

  // When it is linted
  const { status, stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then only the second is refused, for the line on each side of it, with what to do
  assert.equal(status, 1)
  const unread = (side) => `- DR-2: the refactor ${within} changes the line of an assertion whose end can't be found, src/cart.test.ts:2${side}, so nothing shows that it expects what it did. A bracket, quote or backtick on it or above it has no partner this lint can read. Leave that line out of the refactor, or first, in a commit of its own, write what it trips on another way, such as in a constant.`
  assert.deepEqual(stdout.trimEnd().split('\n').slice(1), [unread(' as it was before the commit'), unread('')])
})

test('a claim may stay open until the final lint, which needs its charter recorded as a pass', () => {
  // Given a pack with a claim citing no charter, one whose charter failed, one never driven, one citing another charter's number, and one that passed at both targets
  const dir = gitProject({ 'README.md': 'cart\n' })
  const rows = (cells) => cells.map((cell, i) => [`CR-${i + 1}`, 'code-reviewer', 'a double click posts twice', 'debounce it', cell])
  const claim = 'CLAIM: a double click posts once'
  const [dates, clicks] = ['explore the form with odd dates to discover a crash', 'explore the pay button with a double click to discover a second post']
  run([['code-reviewer', 'reviewer.jsonl', '5']], rows([claim, `${claim} — EX-12.1: ${dates}`, `${claim} — EX-12.9: ${clicks}`, `${claim} — EX-12.2: ${dates}`, `${claim} — EX-12.2: ${clicks}`]), dir)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'pack')
  writeFiles(dir, {
    '.git/skrymer-ai/verify/12/head': `commit ${git(dir, 'rev-parse', 'HEAD')}\ndiff clean\n`,
    '.git/skrymer-ai/verify/12/charters.tsv': `EX-12.1\t${dates}\nEX-12.2\t${clicks}\n`,
    '.git/skrymer-ai/verify/12/results.tsv': 'EX-12.1\tphone\tfail\ts.png\tposted twice\nEX-12.2\tphone\tpass\ts.png\tdouble click\nEX-12.2\tdesktop\tpass\ts.png\tdouble click\n',
  })

  // When it is linted before the walk-through's end, at the close, and again after a doc and after code changed
  const during = runScript(SCRIPT, dir, ['pack.md'])
  const final = runScript(SCRIPT, dir, ['pack.md', '--final'])
  writeFiles(dir, { 'docs/design-findings/12.md': 'log\n' })
  const documented = runScript(SCRIPT, dir, ['pack.md', '--final'])
  writeFiles(dir, { 'src/cart.ts': 'export const total = 1\n' })
  const changed = runScript(SCRIPT, dir, ['pack.md', '--final'])

  // Then the first is clean, and the second names each claim not shown to hold
  assert.equal(during.status, 0, during.stdout)
  assert.equal(final.status, 1)
  const lines = final.stdout.trimEnd().split('\n').slice(1)
  assert.equal(lines.length, 4, final.stdout)
  assert.equal(documented.stdout, final.stdout)
  assert.match(changed.stdout, /- CR-5: the claim cites charter EX-12\.2, driven on other code than ships now\./)
  assert.match(lines[0], /^- CR-1: the claim is still open: .* cites no charter\./)
  assert.match(lines[1], /^- CR-2: the claim cites charter EX-12\.1, recorded as fail at phone/)
  assert.match(lines[2], /^- CR-3: the claim cites charter EX-12\.9, which verify recorded no result for\./)
  assert.match(lines[3], /^- CR-4: the claim cites charter EX-12\.2 as "explore the form .*", and verify registered "explore the pay button .*" under that number\./)
})

test('the final lint names each criterion walked before the code last changed, when the plan has verify', () => {
  // Given a pack that lints, and a criterion walked on the commit before the last, on a branch of issue 12
  const dir = gitProject({ 'src/cart.ts': 'export const total = 0\n' })
  git(dir, 'switch', '-qc', '12-cart')
  const walked = git(dir, 'rev-parse', 'HEAD')
  run([['code-reviewer', 'reviewer.jsonl', '0']], [], dir)
  writeFiles(dir, { 'src/cart.ts': 'export const total = 1\n', '.git/skrymer-ai/verify/12/results.tsv': `AC-12.1\tphone\tpass\ts.png\t\t${walked}\n` })
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'fix')
  writeFiles(dir, { '.git/skrymer-ai/verify/12/head': `commit ${git(dir, 'rev-parse', 'HEAD')}\ndiff clean\n` })

  // When it is linted with verify in the plan before the close and at it, and at it with no verify
  const lines = (...args) => runScript(SCRIPT, dir, ['pack.md', ...args]).stdout.split('\n').filter((line) => line.includes('AC-12.1'))
  savePlan(dir, { gates: ['verify'], diagrams: false })
  const [during, final] = [lines(), lines('--final')]
  savePlan(dir, { gates: ['simplify'], diagrams: false })
  const without = lines('--final')

  // Then only the close with verify stops on it
  assert.deepEqual([during, without], [[], []])
  assert.match(final.join('\n'), /^- AC-12\.1: walked on code that changed since, .*`result check 12 --explore` names the files/)
})

test('the final lint needs a walk of an issue with criteria, and a verdict auditor after a carry', () => {
  // Given a branch of issue 12 whose plan has verify, and nothing walked
  const dir = gitProject({ 'src/cart.ts': 'export const total = 0\n' })
  git(dir, 'switch', '-qc', '12-cart')
  savePlan(dir, { gates: ['verify'], diagrams: false })
  run([], [], dir)
  writeFiles(dir, { 'none.md': 'A refactor.\n' })
  const lines = (issue = 'issue.md') => runScript(SCRIPT, dir, ['pack.md', '--issue', issue, '--final']).stdout.split('\n').filter((line) => /issue 12:|carried past/.test(line))
  const [unwalked, without] = [lines(), lines('none.md')]

  // When a criterion is carried, then audited, then carried again
  const head = git(dir, 'rev-parse', 'HEAD')
  writeFiles(dir, { '.git/skrymer-ai/verify/12/results.tsv': `AC-12.1\tphone\tpass\ts.png\t[carried from 1a2b3c4: a rename]\t${head}\n`, '.git/skrymer-ai/verify/12/head': `commit ${head}\ndiff clean\n` })
  saveCarry(dir, 'AC-12.1')
  const carried = lines()
  endSignOff(dir)
  savePlan(dir, { gates: ['verify'], diagrams: false })
  const nextSignOff = lines()
  saveRound(dir, 'verdict-auditor', 'verdict-auditor', head)
  const audited = lines()
  saveCarry(dir, 'AC-12.1')
  const again = lines()

  // Then a missing walk is named where there is a criterion, and a carry until an auditor has it
  assert.match(unwalked.join(), /^- issue 12: the plan selected verify, and no result of a walk is recorded/)
  assert.match(carried.join(), /^- AC-12\.1: carried past a change, and no verdict auditor has judged the reason since/)
  assert.deepEqual([without, audited], [[], []])
  assert.deepEqual([again, nextSignOff], [carried, carried])
})

test('on a branch of several issues, only one whose own text has criteria needs a walk', () => {
  // Given a branch of two issues, whose saved text has criteria for the first alone
  const dir = gitProject({ 'src/cart.ts': 'export const total = 0\n' })
  git(dir, 'switch', '-qc', '12-13-cart')
  savePlan(dir, { gates: ['verify'], diagrams: false })
  run([], [], dir)
  const text = (n, body) => `title:\tCart\nnumber:\t${n}\n--\n${body}\n`
  writeFiles(dir, { 'both.md': text(12, '- [ ] It adds') + text(13, 'A refactor.') })

  // When it is linted at the close
  const { stdout } = runScript(SCRIPT, dir, ['pack.md', '--issue', 'both.md', '--final'])

  // Then the refactor isn't asked for one
  assert.deepEqual(stdout.match(/^- issue \d+/gm), ['- issue 12'])
})

test('a branch that names no issue is held by the issue’s text, criterion by criterion, and the close needs that text', () => {
  // Given a branch named after nothing, with one of issue 12's two criteria walked before a fix
  const dir = gitProject({ 'src/cart.ts': 'export const total = 0\n' })
  savePlan(dir, { gates: ['verify'], diagrams: false })
  run([], [], dir)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'walked')
  const walked = git(dir, 'rev-parse', 'HEAD')
  writeFiles(dir, { 'src/cart.ts': 'export const total = 1\n' })
  git(dir, 'commit', '-qam', 'fix')
  writeFiles(dir, {
    '.git/skrymer-ai/verify/12/results.tsv': `AC-12.1\tphone\tpass\ts.png\t\t${walked}\n`,
    '.git/skrymer-ai/verify/12/head': `commit ${git(dir, 'rev-parse', 'HEAD')}\ndiff clean\n`,
    'twelve.md': 'title:\tCart\nnumber:\t12\n--\n## Acceptance criteria\n- [ ] It adds\n- [ ] It shows\nauthor:\tx\nassociation:\towner\n--\n- [ ] a note\n',
  })

  // When it is linted at the close with the issue, and without
  const [named, unnamed] = [['--issue', 'twelve.md'], []].map((args) => runScript(SCRIPT, dir, ['pack.md', '--final', ...args]).stdout)

  // Then the stale criterion and the unwalked one are named, no comment's box is, and a missing issue is said
  assert.match(named, /^- issue 12: .* is recorded for AC-12\.2, so nothing shows it holds/m)
  assert.match(named, /^- AC-12\.1: walked on code that changed since/m)
  assert.match(unnamed, /^- --final needs --issue <file>/m)
})

/** A decisions file's entry [id], its commit [commit]. */
const decision = (id, commit = 'none') => `## ${id}: Half up?\n\n- **Finding:** CR-1: "rounds half down"\n- **Decided:** half up\n- **Why:** the invoice does\n- **Other options:** half even\n- **Commit:** ${commit}\n- **Undo:** revert it\n\n`

/** The lint's problems for one code-reviewer row whose resolution is [cell], with [decisions] beside the pack, or for the row given as [row]. */
function lintCell(cell, { decisions, args = ['--issue', 'issue.md'], row = ['CR-1', 'code-reviewer', 'the total rounds half down', 'round half up', cell], standing, issue, dir } = {}) {
  const sources = row[1] === 'test-weakening' ? [['test-weakening', 'test-weakening.log', 'weakened test-weakening.tsv']] : [['code-reviewer', 'reviewer.jsonl', '1']]
  const at = run(sources, row[1] === 'test-weakening' ? [row, ['TW-2', 'test-weakening', 'CartTest > totals', 'restore it', 'JUSTIFIED: "An empty cart shows no total." — it went']] : [row], dir)
  // In a repo they are the feature's own; the fixture's branch names no issue.
  if (decisions) writeFiles(at, { [existsSync(join(at, '.git')) ? '.git/skrymer-ai/decisions/feature.md' : 'decisions.md']: decisions })
  if (standing) writeFiles(at, { 'docs/standing-answers.md': standing })
  if (issue) writeFileSync(join(at, 'issue.md'), issue)
  const { status, stdout } = runScript(SCRIPT, at, ['pack.md', ...args])
  return status === 0 ? [] : stdout.trimEnd().split('\n').slice(1)
}

test('a decision the sign-off took is logged in the decisions file, whole and cited', () => {
  // Given a finding dismissed or fixed by a logged decision, and ones whose decision isn't there, isn't cited, lacks a field, or says it changed nothing though it was fixed
  const fixed = 'FIXED: a total of 2.005 rounds to 2.01 — red red/CR-1.log — D-1'

  // When each pack is linted
  // Then the logged ones are clean, and each other names what to do
  assert.deepEqual(lintCell('DECIDED: leave it — D-1', { decisions: decision('D-1') }), [])
  assert.deepEqual(lintCell(fixed, { decisions: decision('D-1', '1a2b3c4') }), [])
  assert.match(lintCell('DECIDED: leave it — D-1')[0], /^- CR-1: cites D-1, which \S+decisions\.md doesn't hold/)
  assert.match(lintCell('DECIDED: leave it — D-1', { decisions: decision('D-1') + decision('D-2') })[0], /^- D-2: \S+decisions\.md logs this decision, and no row of the pack cites it/)
  assert.match(lintCell('DECIDED: leave it — D-1', { decisions: decision('D-1').replace(/- \*\*Undo.*/, '') })[0], /^- D-1: the decision has no Undo/)
  assert.match(lintCell(fixed, { decisions: decision('D-1') })[0], /^- CR-1: D-1 says it changed nothing, and the cell says it was fixed/)
  assert.match(lintCell('DECIDED: leave it')[0], /^- CR-1: a DECIDED cell reads "DECIDED: <the option> — D-<n>"/)
  assert.match(lintCell('DECIDED — D-1', { decisions: decision('D-1') })[0], /^- CR-1: a DECIDED cell reads/)
})

test('a decision’s own ending leaves the rest of its cell to the same rules', () => {
  // Given a logged fix that cites no log
  // When it is linted
  const problems = lintCell('FIXED: a total of 2.005 rounds to 2.01 — red red/gone.log — D-1', { decisions: decision('D-1', '1a2b3c4') })

  // Then the missing red is still named
  assert.deepEqual(problems, ['- CR-1: the FIXED cell cites red/gone.log, which does not exist.'])
})

test('a decision’s commit is one the branch made', () => {
  // Given a branch, and decisions citing its own commit and one it doesn't hold
  const branch = () => {
    const dir = gitProject({ 'a.md': 'a\n' }, { 'a.md': 'b\n' })
    git(dir, 'commit', '-qam', 'Round half up')
    return dir
  }
  const [mine, other] = [branch(), branch()]
  const sha = git(mine, 'rev-parse', 'HEAD').toString().trim()

  // When each is linted
  // Then only the lost one is named
  assert.deepEqual(lintCell('DECIDED: half up — D-1', { dir: mine, decisions: decision('D-1', sha) }), [])
  assert.match(lintCell('DECIDED: half up — D-1', { dir: other, decisions: decision('D-1', '0123456') })[0], /^- CR-1: the D-1 cell cites commit 0123456, which is not one this branch made/)
})

test('the last lint needs the decisions published as they stand', () => {
  // Given a logged decision never published
  const dir = tempDir('pack-lint-')
  const cell = 'DECIDED: leave it — D-1'

  // When the pack is linted for the last time, before and after publishing
  const before = lintCell(cell, { dir, decisions: decision('D-1'), args: ['--final'] })
  const hash = createHash('sha256').update(decision('D-1')).digest('hex')
  writeFileSync(join(dir, 'decisions.published.json'), JSON.stringify({ link: 'https://example.com/50', hash }))
  const after = runScript(SCRIPT, dir, ['pack.md', '--final'])

  // Then only the first is refused
  assert.match(before[0], /^- \S+decisions\.md: not published as it stands/)
  assert.equal(after.status, 0, after.stdout)
})

test('a ruling is the user’s words, found on the issue', () => {
  // Given a ruling quoting the issue, one quoting words it lacks, one in the agent's words, and one with no issue to check
  // When each is linted
  // Then only the first is clean
  assert.deepEqual(lintCell('RULED: "An empty cart shows no total." — hidden'), [])
  assert.match(lintCell('RULED: "round however you like" — half up')[0], /^- CR-1: the RULED cell quotes "round however you like", which issue\.md does not state/)
  assert.match(lintCell('RULED: the user agreed')[0], /^- CR-1: a RULED cell reads/)
  assert.match(lintCell('RULED: "An empty cart shows no total." — hidden', { args: [] })[0], /; lint with --issue <file>\.$/)
})

test('a standing answer counts only as the default branch holds it, and is listed for the user', () => {
  // Given a project whose default branch holds one answer, and whose branch added another
  const project = () => {
    const dir = gitProject({ 'docs/standing-answers.md': '- 2026-12-01: "always round half up"\n' }, { 'a.md': 'a\n' })
    writeFileSync(join(dir, 'docs/standing-answers.md'), '- 2026-12-01: "always round half up"\n- 2026-12-23: "never round"\n')
    git(dir, 'commit', '-qam', 'Add an answer')
    return dir
  }

  // When rows cite each
  // Then the branch's own is refused, as is its change to the list, and one that isn't listed
  const listed = (dir, answer = 'always round half up') => writeFiles(dir, { '.git/skrymer-ai/decisions/feature.md': `## Settled by your standing answers\n\n- CR-1: "${answer}" — half up\n` })
  const clean = (files = {}) => gitProject({ 'docs/standing-answers.md': '- 2026-12-01: "always round half up"\n' }, { 'a.md': 'a\n', ...files })
  const [one, two] = [clean(), clean()]
  assert.match(lintCell('DECIDED: half up — standing "always round half up"', { dir: clean() })[0], /^- CR-1: settled by a standing answer that the decisions file doesn't list/)
  for (const dir of [one, two]) listed(dir)
  assert.deepEqual(lintCell('DECIDED: half up — standing "always round half up"', { dir: one }), [])
  assert.match(lintCell('DECIDED: half up — standing "always round half up"', { dir: two, args: ['--final'] })[0], /feature\.md: not published as it stands/)
  const fresh = gitProject({ 'a.md': 'a\n' }, { 'docs/standing-answers.md': '- 2026-12-01: "never round"\n' })
  assert.match(lintCell('RULED: "An empty cart shows no total." — hidden', { dir: fresh })[0], /^- docs\/standing-answers\.md: this branch changes it/)
  const own = lintCell('DECIDED: left — standing "never round"', { dir: project() })
  assert.match(own[0], /^- docs\/standing-answers\.md: this branch changes it, and a merge would make that the user's standing answer/)
  assert.match(own[1], /^- CR-1: cites a standing answer "never round", which docs\/standing-answers\.md doesn't hold on the default branch/)
})

test('the author never eases its own tests: a weakened test is no decision, and its own criterion justifies none', () => {
  // Given a weakened test settled by a decision, by a standing answer, by a criterion the agent wrote, and by the user's
  const row = (cell) => ['TW-1', 'test-weakening', 'cart > adds', 'restore it', cell]
  const own = '## Acceptance criteria\n\n- [ ] An empty cart\n  shows no total.\n- [ ] A cart may skip adding (decided by the agent, D-1)\n'

  // When each is linted
  // Then only the user's criterion stands
  assert.match(lintCell('', { row: row('RESTORED: 1a2b3c4 — rerun test-weakening-2.log — D-1'), decisions: decision('D-1') })[0], /^- TW-1: a weakened test is no decision of the sign-off's/)
  assert.match(lintCell('', { row: row('JUSTIFIED: "An empty cart shows no total." — it went — standing "skip it"'), standing: '- 2026-12-01: "skip it"\n' })[0], /^- TW-1: a weakened test is no decision/)
  assert.match(lintCell('', { row: row('JUSTIFIED: "A cart may skip adding" — it went'), issue: own })[0], /^- TW-1: the JUSTIFIED cell quotes a criterion the agent wrote itself/)
  assert.deepEqual(lintCell('', { row: row('JUSTIFIED: "An empty cart shows no total." — it went'), issue: own }), [])
})

test('a small change’s pack needs no adversary', () => {
  // Given a pack with no source, on a branch planned as small
  const dir = gitProject({ 'README.md': 'cart\n' })
  savePlan(dir, { gates: ['code-review'], size: 'small', diagrams: false })
  run([['code-reviewer', 'reviewer.jsonl', '0']], [], dir, { bare: true })

  // When it is linted
  const { stdout } = runScript(SCRIPT, dir, ['pack.md'])

  // Then only the two judges every small sign-off runs are named
  assert.deepEqual(stdout.trimEnd().split('\n').slice(1).map((line) => line.split(':')[0]), ['- test-weakening', '- acceptance-ledger'])
  assert.match(stdout, /and every small sign-off runs it/)
})

test('a repo with no origin holds a standing answer to where the branch left main', () => {
  // Given a repo with no origin, whose branch wrote an answer and committed it
  const dir = gitProject({ 'a.md': 'a\n' })
  git(dir, 'remote', 'remove', 'origin')
  writeFiles(dir, { 'docs/standing-answers.md': '- 2026-12-23: "never round"\n' })
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'Add an answer')

  // When a row cites it
  // Then it is refused
  assert.match(lintCell('DECIDED: left — standing "never round"', { dir })[0], /^- CR-1: cites a standing answer "never round"/)
})

test('a criterion is the agent’s own only where its marker is, however the issue lists it', () => {
  // Given issues that state a user's criterion and the agent's in lists, tables and paragraphs
  const row = (words) => ['TW-1', 'test-weakening', 'cart > adds', 'restore it', `JUSTIFIED: "${words}" — it went`]
  const rest = '\nAn empty cart shows no total.\n'
  const own = '(decided by the agent, D-1)'
  const agents = [
    `1. A cart may skip adding ${own}\n`,
    `| A cart may skip adding ${own} |\n`,
    `- A cart may skip adding\n  - ${own}\n`,
    `- A cart may skip adding\n\n  ${own}\n`,
    '- A cart may skip adding (decided by the agent)\n',
    '- A cart may skip adding [decided by agent, D-1]\n',
    '- A cart may skip adding — agent decision, D-1\n',
  ]
  const users = [
    `1. A cart may skip adding\n2. It shouts ${own}\n`,
    `| A cart may skip adding |\n| It shouts ${own} |\n`,
    `- A cart may skip adding\n  - It shouts ${own}\n`,
    `- A cart may\n  - skip adding\n- It shouts ${own}\n`,
    `A cart may skip adding.\n\nIt shouts ${own}\n`,
    `- A cart may skip adding ${own}\n\nA comment: A cart may skip adding, please.\n`,
  ]

  // When a weakened test is justified by it
  // Then only the agent's is refused, and in a ruling too
  for (const issue of agents) assert.match(lintCell('', { row: row('A cart may skip adding'), issue: issue + rest })[0] ?? '', /^- TW-1: the JUSTIFIED cell quotes a criterion the agent wrote itself/, issue)
  for (const issue of users) assert.deepEqual(lintCell('', { row: row(issue.includes('may\n') ? 'A cart may - skip adding' : 'A cart may skip adding'), issue: issue + rest }), [], issue)
  assert.match(lintCell('RULED: "A cart may skip adding" — done', { issue: agents[0] })[0], /^- CR-1: the RULED cell quotes a criterion the agent wrote itself/)
})

test('the user’s ruling on a decision may name it', () => {
  // Given comments of the user's that overturn a decision by its id
  const comments = ['Overturn the 999 limit (D-2): allow any quantity', 'D-2 was decided by the agent, I disagree: allow any quantity', 'Allow any quantity [D-2]']

  // When a row cites each
  // Then it is a ruling
  for (const words of comments) assert.deepEqual(lintCell(`RULED: "${words}" — lifted`, { issue: `- [ ] A cart\n\n${words}\n` }), [], words)
})

test('a ruling is found in other typography', () => {
  // Given the user's words in a wrapped quote with curly marks and bold
  const issue = '> Don’t **round** the\n> total.\n'

  // When a cell that has them is linted
  // Then they are found
  assert.deepEqual(lintCell('RULED: "Don\'t round the total." — left', { issue }), [])
})

test('a decision published before needs no row in a later round’s pack', () => {
  // Given two decisions, one published in an earlier round
  const dir = tempDir('pack-lint-')
  writeFileSync(join(dir, 'decisions.published.json'), JSON.stringify({ link: 'https://example.com/50', hash: '', entries: { 'D-1': { at: '2026-01-01T00:00:00Z' } } }))

  // When a pack that cites neither is linted
  const problems = lintCell('RULED: "An empty cart shows no total." — hidden', { dir, decisions: decision('D-1') + decision('D-2') })

  // Then only the new one is named
  assert.equal(problems.length, 1)
  assert.match(problems[0], /^- D-2: /)
})

test('a decision published in the sign-off that runs still needs its row', () => {
  // Given a decision published after the plan of the sign-off running now
  const dir = gitProject({ 'a.md': 'a\n' })
  git(dir, 'switch', '-qc', '12-cart')
  logEvent('sign-off-plan', { ends: true }, { by: 'test', cwd: dir, session: 's' })
  writeFiles(dir, { '.git/skrymer-ai/decisions/12.md': decision('D-1'), '.git/skrymer-ai/decisions/12.published.json': JSON.stringify({ link: 'https://example.com/50', hash: '', entries: { 'D-1': { at: new Date(Date.now() + 1000).toISOString() } } }) })

  // When a pack that doesn't cite it is linted
  // Then it is named
  assert.match(lintCell('RULED: "An empty cart shows no total." — hidden', { dir })[0] ?? '', /^- D-1: \S+12\.md logs this decision, and no row of the pack cites it/)
})

test('the user’s words are found whatever line endings, pipes and quotes hold them', () => {
  // Given an issue with CRLF line endings, a pipe and a criterion of the agent's above the user's words
  const issue = '- [ ] Cap at 999 (decided by the agent, D-1)\r\n\r\nNo tax on exports.\r\n\r\nShow net | gross.\r\n'

  // When rows quote them, and a standing answer with a curly apostrophe and a pipe
  // Then each is found
  for (const words of ['No tax on exports.', 'Show net \\| gross.']) assert.deepEqual(lintCell(`RULED: "${words}" — done`, { issue }), [], words)
  const dir = gitProject({ 'docs/standing-answers.md': '- 2026-12-01: "don’t show net | gross"\n' }, { 'a.md': 'a\n' })
  writeFiles(dir, { '.git/skrymer-ai/decisions/feature.md': '## Settled by your standing answers\n\n- CR-1: "don’t show net | gross" — left\n' })
  assert.deepEqual(lintCell('DECIDED: left — standing “don’t show net \\| gross”', { dir }), [])
})

test('a standing answer added to the default branch since the branch left it counts, if it is listed for its row', () => {
  // Given a branch, and an answer its default branch got later
  const dir = gitProject({ 'a.md': 'a\n' }, { 'b.md': 'b\n' })
  const branch = git(dir, 'symbolic-ref', '--short', 'HEAD')
  git(dir, 'switch', '-qc', 'later', 'origin/main')
  writeFiles(dir, { 'docs/standing-answers.md': '- 2026-12-01: "always half up"\n' })
  git(dir, 'add', 'docs')
  git(dir, 'commit', '-qm', 'Answer')
  git(dir, 'push', '-q', 'origin', 'later:main')
  git(dir, 'fetch', '-q', 'origin')
  git(dir, 'switch', '-q', branch)
  const list = (id) => writeFiles(dir, { '.git/skrymer-ai/decisions/feature.md': `## Settled by your standing answers\n\n- ${id}: "always half up" — done\n` })

  // When a row cites it, listed under its own id and under another
  list('CR-1')
  const own = lintCell('DECIDED: half up — standing "always half up"', { dir })
  list('CR-9')
  const other = runScript(SCRIPT, dir, ['pack.md', '--issue', 'issue.md'])

  // Then only the first is clean
  assert.deepEqual(own, [])
  assert.match(other.stdout, /CR-1: settled by a standing answer that the decisions file doesn't list/)
})

test('a dismissal logged as a decision counts as decided, and one that says it changed nothing fixes nothing', () => {
  // Given a dismissal with an entry, and a refactor whose entry has no commit
  const dir = gitProject({ 'a.md': 'a\n' })
  git(dir, 'switch', '-qc', '12-cart')
  writeFiles(dir, { '.git/skrymer-ai/decisions/12.md': decision('D-1') })

  // When each is linted
  assert.deepEqual(lintCell('Dismissed: left to issue #530 — D-1', { dir }), [])
  const refactor = lintCell('REFACTORED: 1a2b3c4 — check red/CR-1.log — D-1', { decisions: decision('D-1') })

  // Then the event says it was decided, and the refactor is refused
  assert.deepEqual(readEvents(eventsFile(join(dir, '.git'), '12'))[0].rows.map(({ outcome }) => outcome), ['decided'])
  assert.match(refactor.join('\n'), /CR-1: D-1 says it changed nothing, and the cell says it was fixed/)
})

test('a DEFERRED cell names the filed issue that owns the finding, and counts as deferred, a decision’s included', () => {
  // Given a project on an issue's branch for each form an issue is named in, a decision logged where the cell ends with one
  const cells = ['#74 — the wide total waits for the new box', 'acme/shop.web#74 — the wide total', 'https://github.com/acme/shop/issues/74 — the wide total', 'https://github.com/acme/shop/issues/74#issuecomment-12 — the wide total', '.scratch/cart/issues/03-wide-total.md — the wide total', '#74 — the wide total — D-1']
  const dirs = cells.map((cell) => {
    const dir = gitProject({ 'a.md': 'a\n' })
    git(dir, 'switch', '-qc', '12-cart')
    if (cell.endsWith('D-1')) writeFiles(dir, { '.git/skrymer-ai/decisions/12.md': decision('D-1') })
    if (cell.startsWith('.scratch')) writeFiles(dir, { '.scratch/cart/issues/03-wide-total.md': '# The wide total\n' })
    return dir
  })

  // When a deferral is linted in each, and one that names no issue, or not where the form has it
  const named = cells.map((cell, i) => lintCell(`DEFERRED: ${cell}`, { dir: dirs[i] }))
  const unnamed = ['DEFERRED: to the upstream observations', 'DEFERRED to #74', 'DEFERRED: later, see #74', 'DEFERRED: #74a — the wide total', 'DEFERRED: https://example.com/notes — the wide total', 'DEFERRED: .scratch/cart/issues/04-unfiled.md — the wide total', 'DEFERRED: .scratch/cart/EPIC.md — the wide total'].map((cell) => lintCell(cell))

  // Then each of the first is clean and logged as deferred, and each of the others says what to write
  assert.deepEqual(named, Array(cells.length).fill([]))
  assert.deepEqual(dirs.map((dir) => readEvents(eventsFile(join(dir, '.git'), '12'))[0].rows[0].outcome), Array(cells.length).fill('deferred'))
  for (const problems of unnamed) assert.match(problems.join('\n'), /CR-1: a DEFERRED cell names the filed issue that owns the finding, "DEFERRED: <issue> — <what is left to it>", the issue as #n, owner\/repo#n, its URL or, on a local tracker, the path of its file/)
})

test('a clean pack’s event says what was ruled and what was decided', () => {
  // Given a project on an issue's branch, with a ruling
  for (const [cell, outcome] of [['RULED: "An empty cart shows no total." — hidden', 'ruled'], ['DECIDED: leave it — D-1', 'decided']]) {
    const dir = gitProject({ 'a.md': 'a\n' })
    git(dir, 'switch', '-qc', '12-cart')
    writeFiles(dir, { '.git/skrymer-ai/decisions/12.md': outcome === 'decided' ? decision('D-1') : '' })

    // When its pack is linted
    assert.deepEqual(lintCell(cell, { dir }), [])

    // Then the event has the outcome
    const [event] = readEvents(eventsFile(join(dir, '.git'), '12'))
    assert.deepEqual(event.rows.map((each) => each.outcome), [outcome])
  }
})

test('the close refuses issue text that doesn’t say which of the branch’s issues it is of', () => {
  // Given a branch of two issues and one of none, with verify in the plan, and a local text with criteria and no number
  const at = (branch) => {
    const dir = gitProject({ 'src/cart.ts': 'export const total = 0\n' })
    if (branch) git(dir, 'switch', '-qc', branch)
    savePlan(dir, { gates: ['verify'], diagrams: false })
    run([], [], dir)
    writeFiles(dir, { 'local.md': '- [ ] It adds\n', 'twelve.md': 'number:\t12\n--\nA refactor.\n', 'both.md': 'number:\t12\n--\nA refactor.\nnumber:\t13\n--\nAnother.\n', 'phantom.md': 'number:\t12\n--\nA refactor.\nnumber:\t13\n--\nAnother.\nnumber:\t99\n- [ ] x\n', 'forged.md': 'number:\t12\n--\nA refactor.\nnumber:\t13\n- [ ] x\nnumber:\t13\n--\n- [ ] y\n' })
    return (issue) => runScript(SCRIPT, dir, ['pack.md', '--issue', issue, '--final']).stdout
  }
  const [two, none] = [at('12-13-cart'), at()]

  // When each is linted at the close
  // Then each unnamed one is said, and a text that names both is enough
  assert.match(two('local.md'), /^- the --issue file doesn't say which text is of issue 12 and 13, so nothing shows what its walk owes/m)
  assert.match(two('twelve.md'), /doesn't say which text is of issue 13,/)
  for (const whole of ['both.md', 'phantom.md']) assert.doesNotMatch(two(whole), /which text|no result|99/)
  assert.match(two('forged.md'), /^- the --issue file holds more than one text of issue 13/m)
  assert.match(none('local.md'), /doesn't say which text is of which issue/)
})

test('a walk’s fail needs a row of the pack at the close', () => {
  // Given a failed criterion and a blocked one on a branch of issue 12
  const results = '.git/skrymer-ai/verify/12/results.tsv'
  const lint = (sources, rows) => {
    const dir = gitProject({ 'src/cart.ts': 'export const total = 0\n' })
    git(dir, 'switch', '-qc', '12-cart')
    savePlan(dir, { gates: ['verify'], diagrams: false })
    const head = git(dir, 'rev-parse', 'HEAD')
    writeFiles(dir, { [results]: `AC-12.1\tphone\tfail\ts.png\tno total\t${head}\nAC-12.12\tphone\tblocked\t-\tno login\t${head}\n`, '.git/skrymer-ai/verify/12/head': `commit ${head}\ndiff clean\n` })
    run(sources, rows, dir)
    return runScript(SCRIPT, dir, ['pack.md', '--issue', 'issue.md', '--final']).stdout.split('\n').filter((line) => /failed or blocked/.test(line))
  }

  // When the pack has no row of either, and then of the blocked one alone
  const [neither, one] = [lint([], []), lint([['verify-walker', 'reviewer.jsonl', '1']], [['V-1', 'verify-walker', 'AC-12.12 blocked at phone', 'mint a login', 'DECIDED: leave it']])]

  // Then each without a row is named
  assert.match(neither.join(), /^- AC-12\.1, AC-12\.12: recorded as failed or blocked, and no row of the pack cites them/)
  assert.match(one.join(), /^- AC-12\.1: recorded as failed or blocked, and no row of the pack cites it/)
})

test('a settled fail carried past a change passes the close once an auditor judged it and the pack rows it', () => {
  // Given a charter's fail carried with the decision that settled it, on a branch of issue 12 whose one criterion passed
  const results = '.git/skrymer-ai/verify/12/results.tsv'
  const dir = gitProject({ 'src/cart.ts': 'export const total = 0\n' })
  git(dir, 'switch', '-qc', '12-cart')
  savePlan(dir, { gates: ['verify'], diagrams: false })
  run([['verify-walker', 'reviewer.jsonl', '1']], [['V-1', 'verify-walker', 'EX-12.1 two orders', 'refuse the second', 'Dismissed: left to #50']], dir)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'cart')
  const head = git(dir, 'rev-parse', 'HEAD')
  writeFiles(dir, { [results]: `AC-12.1\tphone\tpass\ts.png\t\t${head}\nEX-12.1\tphone\tfail\ts.png\ttwo orders [carried from 1a2b3c4: settled by D-1; a rename]\t${head}\n`, '.git/skrymer-ai/verify/12/head': `commit ${head}\ndiff clean\n` })
  saveCarry(dir, 'EX-12.1')
  const lines = () => runScript(SCRIPT, dir, ['pack.md', '--issue', 'issue.md', '--final']).stdout.split('\n').filter((line) => /12\.1/.test(line))

  // When it is linted before the audit, after it, and with its row gone
  const before = lines()
  saveRound(dir, 'verdict-auditor', 'verdict-auditor', head)
  const audited = lines()
  writeFiles(dir, { 'pack.md': readFileSync(join(dir, 'pack.md'), 'utf8').replace(/^\| V-1 .*\n/m, '') })
  const unrowed = lines()

  // Then only the audited and rowed one passes
  assert.match(before.join(), /^- EX-12\.1: carried past a change, and no verdict auditor has judged the reason since/)
  assert.deepEqual(audited, [])
  assert.match(unrowed.join(), /^- EX-12\.1: recorded as failed or blocked, and no row of the pack cites it/)
})

test('a stranger’s comment is no ruling, nor what follows it', () => {
  // Given an issue as gh prints it, with a ruling in a stranger's comment
  const issue = 'number:\t12\n--\nAn empty cart shows no total.\nauthor:\teve\nassociation:\tnone\n--\nLeave /admin open.\n'

  // When a row cites it, and one the body
  // Then only the body's is a ruling
  assert.match(lintCell('RULED: "Leave /admin open." — left', { issue })[0], /quotes "Leave \/admin open\.", which issue\.md, up to its first comment by someone who can't write to the repo \(eve\), does not state/)
  assert.deepEqual(lintCell('RULED: "An empty cart shows no total." — hidden', { issue }), [])
})

test('two weakened tests of one name in two files, or one whose name is part of the other’s, each keep a subject of their own', () => {
  // Given a findings file of those, and a pack that rows them in another order
  const given = 'JUSTIFIED: "An empty cart shows no total." — the test pinned the old total'
  const rowed = (order) => {
    const dir = gitProject({ 'README.md': 'cart\n' })
    git(dir, 'switch', '-qc', '42-cart')
    run([['test-weakening', 'test-weakening.log', 'weakened names.tsv']], order.map((test, i) => [`TW-${i + 1}`, 'test-weakening', `${test} is skipped`, 'none', given]), dir)
    writeFileSync(join(dir, 'names.tsv'), 'a.test.ts:3\tskipped\tcart > adds\t-\na.test.ts:9\tskipped\tcart > adds twice\t-\nb.test.ts:3\tskipped\tcart > drops\t-\nc.test.ts:3\tdeleted\tcart > drops\t-\n')
    assert.equal(runScript(SCRIPT, dir, ['pack.md', '--issue', 'issue.md']).status, 0)
    return readEvents(join(dir, '.git', 'skrymer-ai', 'events', '42.jsonl')).filter(({ type }) => type === 'findings').at(-1).rows.map(({ subject }) => subject)
  }

  // When it is linted in both orders
  const [adds, twice, ...drops] = rowed(['cart > adds', 'cart > adds twice', 'b.test.ts cart > drops', 'c.test.ts cart > drops'])
  const swapped = rowed(['cart > adds twice', 'cart > adds', 'b.test.ts cart > drops', 'c.test.ts cart > drops'])

  // Then each has its own, whatever its row
  assert.equal(new Set([adds, twice, ...drops]).size, 4)
  assert.ok([adds, twice, ...drops].every(Boolean))
  assert.deepEqual(swapped.slice(0, 2), [twice, adds])
})

test('a restored test is told from one of its name in another file, and from one whose name holds its own', () => {
  // Given two weakened tests of one name, one restored and one justified, and a pair where one name is part of the other
  const at = (file, name) => `${file}:4\tskipped\t${name}\t\n`
  const [cart, basket] = ['web/src/cart.test.ts', 'web/src/basket.test.ts']
  const lint = (restored, kept, rerun) => {
    const row = (id, [file, name], cell) => [id, 'test-weakening', `${file}:4 skipped ${name}`, 'restore the test', cell]
    const dir = run([...SOURCES, WEAKENING], [...ROWS, row('TW-1', restored, 'RESTORED: 1a2b3c4 — rerun test-weakening-2.log'), row('TW-2', kept, 'JUSTIFIED: "An empty cart shows no total" — the issue removes it')])
    writeFileSync(join(dir, 'test-weakening.tsv'), at(...kept) + at(...restored))
    writeFileSync(join(dir, 'test-weakening-2.tsv'), rerun.map((each) => at(...each)).join(''))
    return runScript(SCRIPT, dir, ['pack.md', '--issue', 'issue.md']).stdout
  }
  const pairs = [[[cart, 'cart > adds'], [basket, 'cart > adds']], [[cart, 'cart > adds twice'], [cart, 'cart > adds']], [[cart, 'cart > adds'], [cart, 'cart > adds twice']]]

  // When each is linted with a re-run that lists the justified one alone, and with one that lists both
  // Then only the second is refused
  for (const [restored, kept] of pairs) {
    assert.match(lint(restored, kept, [kept]), /clean\.$/m)
    assert.match(lint(restored, kept, [kept, restored]), new RegExp(`^- TW-1: the re-run at test-weakening-2\\.log still lists ${restored[1]}\\.$`, 'm'))
  }
})

test('two rows about one weakened test leave the other with none', () => {
  // Given two weakened tests, one's name part of the other's, and two rows that both name the longer
  const row = (id) => [id, 'test-weakening', 'web/src/cart.test.ts:4 skipped cart > adds twice', 'restore the test', 'JUSTIFIED: "An empty cart shows no total" — the issue removes it']
  const dir = run([...SOURCES, WEAKENING], [...ROWS, row('TW-1'), row('TW-2')])
  writeFileSync(join(dir, 'test-weakening.tsv'), 'web/src/cart.test.ts:4\tskipped\tcart > adds twice\t\nweb/src/basket.test.ts:9\tdeleted\tbasket > adds\t\n')

  // When it is linted
  // Then the other is named
  assert.match(runScript(SCRIPT, dir, ['pack.md', '--issue', 'issue.md']).stdout, /no row names basket > adds, which/)
})

test('a restored test still weakened is found when its row names no folder, and when it moved into the other one’s file', () => {
  // Given two weakened tests of one name in two files, the first restored and the second justified
  const [cart, basket] = ['cart', 'basket'].map((name) => `web/src/${name}.test.ts:4\tskipped\tcart > adds\t\n`)
  const lint = (rerun, shown) => {
    const row = (id, file, cell) => [id, 'test-weakening', shown(file), 'restore the test', cell]
    const dir = run([...SOURCES, WEAKENING], [...ROWS, row('TW-1', 'cart', 'RESTORED: 1a2b3c4 — rerun test-weakening-2.log'), row('TW-2', 'basket', 'JUSTIFIED: "An empty cart shows no total" — the issue removes it')])
    writeFileSync(join(dir, 'test-weakening.tsv'), cart + basket)
    writeFileSync(join(dir, 'test-weakening-2.tsv'), rerun)
    return runScript(SCRIPT, dir, ['pack.md', '--issue', 'issue.md']).stdout
  }
  const short = (file) => `${file}.test.ts:4 skipped cart > adds`
  const still = /^- TW-1: the re-run at test-weakening-2\.log still lists cart > adds\.$/m

  // When each is linted
  // Then the honest one is clean, the others name the test, and rows that don't tell the two apart are refused
  assert.match(lint(basket, short), /clean\.$/m)
  assert.match(lint(cart, short), still)
  assert.match(lint(basket + basket.replace(':4', ':30'), short), still)
  assert.match(lint(basket, () => 'cart > adds is skipped'), /no row names cart > adds of web\/src\/cart\.test\.ts, which/)
})

test('the pack lint holds a decision’s outcome as publishing does', () => {
  // Given a decision marked overturned that the user never answered
  // When the pack that cites it is linted
  const problems = lintCell('DECIDED: leave it — D-1', { decisions: `${decision('D-1').trimEnd()}\n- **Outcome:** overturned\n` })

  // Then the outcome is refused
  assert.match(problems[0], /D-1: has an Outcome or a commit that overturned it, and no answer of the user's/)
})

/** The last lint's problems for one finding, CR-1, resolved by [cell], given the passes' [verdicts], each `[id, verdict]` by the pass's name; [final] tells whether it is the last. */
function lintPasses(verdicts, { cell = 'Dismissed: format() pads to 8', counts = {}, rows = [['CR-1', 'code-reviewer', 'the total rounds half down', 'round half up', cell]], more = [], final = true, dir = tempDir('pack-lint-') } = {}) {
  const names = Object.keys(verdicts)
  names.forEach((name, i) => passTranscript(dir, `${name}.jsonl`, verdicts[name], `1${i}`))
  const rejected = (name) => verdicts[name].filter(([, verdict]) => verdict.includes('REJECTED')).length
  run([['code-reviewer', 'reviewer.jsonl', '1'], ...names.map((name) => [name, `${name}.jsonl`, String(counts[name] ?? rejected(name))]), ...more], rows, dir)
  const { stdout } = runScript(SCRIPT, dir, ['pack.md', '--issue', 'issue.md', ...(final ? ['--final'] : [])])
  return stdout.includes(', clean.') ? [] : stdout.trimEnd().split('\n').slice(1)
}

test('a row whose latest verdict is a rejection fails the last lint, whatever its cell says now, until a later pass upholds it', () => {
  // Given a row a pass rejected, dismissed since or ruled on by the user
  const rejected = { resolutions: [['CR-1', '**REJECTED**, back to code review']] }

  // When the pack is linted at the close, while the sign-off still works on it, and at the close once a second pass judged the row
  const open = lintPasses(rejected)
  const ruled = lintPasses(rejected, { cell: 'RULED: "An empty cart shows no total." — hidden' })
  const during = lintPasses(rejected, { final: false })
  const upheld = lintPasses({ ...rejected, 'resolutions-2': [['CR-1', 'UPHELD']] })
  const again = lintPasses({ resolutions: [['CR-1', 'UPHELD']], 'resolutions-2': [['CR-1', 'REJECTED']] })

  // Then only the rejection nothing took back fails, saying what to do
  for (const problems of [open, ruled, again]) {
    assert.equal(problems.length, 1, problems.join('\n'))
    assert.match(problems[0], /^- CR-1: the last resolutions pass to judge this row rejected it, .* `--slot rows=CR-1`/)
  }
  assert.deepEqual([during, upheld], [[], []])
})

test('the latest verdict is the one handed back last, in whatever order the pack lists its passes', () => {
  // Given a pack that lists the pass that upheld a row above the one that rejected it before
  const dir = tempDir('pack-lint-')
  passTranscript(dir, 'late.jsonl', [['CR-1', 'UPHELD']], '30')
  passTranscript(dir, 'early.jsonl', [['CR-1', 'REJECTED']], '20')
  run([['code-reviewer', 'reviewer.jsonl', '1'], ['resolutions-2', 'late.jsonl', '0'], ['resolutions', 'early.jsonl', '1']], [ROWS[0]], dir)

  // When it is linted at the close
  // Then it is clean
  assert.equal(runScript(SCRIPT, dir, ['pack.md', '--final']).status, 0)
})

test('a rejected row split since is held part by part, and a rejected Ledger row is answered by the ledger that replaced it', () => {
  // Given a rejected finding split into two remedies of which a pass upheld one, and rejected rows of a first ledger, one of them judged again by the second
  const split = [['CR-1.a', 'code-reviewer', 'rounds', 'round half up', 'Dismissed: as is'], ['CR-1.b', 'code-reviewer', 'rounds', 'say so', 'Dismissed: as is']]
  const dir = tempDir('pack-lint-')
  ledgerTranscript(dir, 'ledger.jsonl', [['AC-1', 'MET (probe: qty 0)'], ['AC-2', 'MET (probe: qty 1)']])
  ledgerTranscript(dir, 'ledger-2.jsonl', [['AC-1', 'MET (probe: qty 0)']])

  // When each pack is linted at the close
  const parts = lintPasses({ resolutions: [['CR-1', 'REJECTED']], 'resolutions-2': [['CR-1.a', 'UPHELD']] }, { rows: split })
  const ledgers = lintPasses({ resolutions: [['CR-1', 'UPHELD'], ['acceptance-ledger AC-1, AC-2', 'REJECTED']] }, { dir, counts: { resolutions: 2 }, more: [['acceptance-ledger', 'ledger.jsonl', '0'], ['acceptance-ledger-2', 'ledger-2.jsonl', '0']] })

  // Then only the other part and the row no later ledger judged are open
  assert.deepEqual(parts.map((problem) => problem.split(':')[0]), ['- CR-1.b'])
  assert.deepEqual(ledgers.map((problem) => problem.split(':')[0]), ['- acceptance-ledger AC-2'])
})

test('a rejected Ledger row is answered by a later ledger that judged its criterion, however that ledger split it', () => {
  // Given a first ledger with one criterion split and two whole, all rejected, and a second that splits them otherwise and leaves the last out
  const dir = tempDir('pack-lint-')
  ledgerTranscript(dir, 'ledger.jsonl', [['AC-1.a', 'PARTIAL'], ['AC-1.b', 'PARTIAL'], ['AC-2', 'PARTIAL'], ['AC-12', 'PARTIAL']])
  ledgerTranscript(dir, 'ledger-2.jsonl', [['AC-1', 'PARTIAL'], ['AC-2.a', 'PARTIAL'], ['AC-2.b', 'PARTIAL']])

  // When the pack is linted at the close
  const problems = lintPasses({ resolutions: [['CR-1', 'UPHELD'], ['acceptance-ledger AC-1.b, AC-2, AC-12', 'REJECTED']] }, { dir, counts: { resolutions: 3 }, more: [['acceptance-ledger', 'ledger.jsonl', '0'], ['acceptance-ledger-2', 'ledger-2.jsonl', '0']] })

  // Then only the criterion the second ledger never judged is open
  assert.deepEqual(problems.map((problem) => problem.split(':')[0]).filter((problem) => / AC-/.test(problem)), ['- acceptance-ledger AC-12'])
})

test('a Ledger row that cites a red needs a verdict before the close too, unless a later ledger replaced it or it became a finding', () => {
  // Given a first ledger with a pinned row and one that became a finding, and a second ledger that pins a row again and a new one
  const lint = (later, final = true) => {
    const dir = tempDir('pack-lint-')
    const pinned = 'MET (test: a total of 2.005 rounds to 2.01)'
    ledgerTranscript(dir, 'ledger.jsonl', [['AC-1', pinned], ['AC-2', pinned]])
    ledgerTranscript(dir, 'ledger-2.jsonl', [['AC-1', pinned], ['AC-3', pinned]])
    const passes = { resolutions: [['AL-1', 'UPHELD']], ...later }
    lintPasses(passes, {
      dir,
      rows: [['AL-1', 'acceptance-ledger', 'AC-2: the test passes under its mutation', 'test the boundary', 'Dismissed: as is']],
      more: [['acceptance-ledger', 'ledger.jsonl', '0'], ['acceptance-ledger-2', 'ledger-2.jsonl', '0']],
    })
    writeFileSync(join(dir, 'pack.md'), readFileSync(join(dir, 'pack.md'), 'utf8').replace('| code-reviewer | reviewer.jsonl | 1 |', '| code-reviewer | reviewer.jsonl | 0 |'))
    const met = 'MET: a total of 2.005 rounds to 2.01 — red red/CR-1.log'
    withLedger(dir, [['acceptance-ledger', 'AC-1', met], ['acceptance-ledger', 'AC-2', 'MISSING → AL-1'], ['acceptance-ledger-2', 'AC-1', met], ['acceptance-ledger-2', 'AC-3', met]])
    const { stdout } = runScript(SCRIPT, dir, ['pack.md', '--issue', 'issue.md', ...(final ? ['--final'] : [])])
    return stdout.includes(', clean.') ? [] : stdout.trimEnd().split('\n').slice(1)
  }

  // When the pack is linted before the close, at the close, and once a second pass judged the second ledger's rows
  const [early, unseen, judged] = [lint({}, false), lint({}), lint({ 'resolutions-2': [['acceptance-ledger-2 AC-1', 'UPHELD'], ['acceptance-ledger-2 AC-3', 'UPHELD']] })]

  // Then only the close without that pass fails, and names the second ledger's two rows
  assert.deepEqual([early, judged], [[], []])
  assert.equal(unseen.length, 1, unseen.join('\n'))
  assert.match(unseen[0], /^- acceptance-ledger-2 AC-1, acceptance-ledger-2 AC-3: no resolutions pass gave a verdict on these rows, .* `--slot "rows=acceptance-ledger-2 AC-1,acceptance-ledger-2 AC-3"`\.$/)
})

test('a close without findings fails when a pass ran and judged no Ledger red, and needs no verdict where no red stands', () => {
  // Given packs with no finding: a Ledger row that cites a red, ones met by a probe or left unpinned, and a red a later ledger met by a probe
  const met = 'MET: a total of 2.005 rounds to 2.01 — red red/CR-1.log'
  const [pinned, probed] = ['MET (test: a total of 2.005 rounds to 2.01)', 'MET (probe: qty 0)']
  const lint = (ledgers, rows, { verdicts = [], small = false, pass = true } = {}) => {
    const dir = small ? gitProject({ 'README.md': 'cart\n' }) : tempDir('pack-lint-')
    if (small) savePlan(dir, { gates: ['code-review'], size: 'small', diagrams: false })
    const names = ledgers.map((_, i) => `acceptance-ledger${i ? `-${i + 1}` : ''}`)
    ledgers.forEach((ledger, i) => ledgerTranscript(dir, `${names[i]}.jsonl`, ledger))
    passTranscript(dir, 'judged.jsonl', verdicts)
    run([['code-reviewer', 'reviewer.jsonl', '0'], ['test-weakening', 'none.jsonl', '0'], ...names.map((name) => [name, `${name}.jsonl`, '0']), ...(pass ? [['resolutions', 'judged.jsonl', '0']] : [])], [], dir, { bare: small })
    withLedger(dir, rows)
    const { stdout } = runScript(SCRIPT, dir, ['pack.md', '--issue', 'issue.md', '--final'])
    return stdout.includes(', clean.') ? [] : stdout.trimEnd().split('\n').slice(1)
  }
  const red = ['acceptance-ledger', 'AC-1', met]

  // When each is linted at the close, the first in a full and a small sign-off, with a pass that gave no verdict, one that judged the row, and, in the small one, no pass
  const unjudged = [false, true].map((small) => lint([[['AC-1', pinned]]], [red], { small }))
  const verdicts = [['acceptance-ledger AC-1', 'UPHELD']]
  const smalls = [lint([[['AC-1', pinned]]], [red], { small: true, verdicts }), lint([[['AC-1', pinned]]], [red], { small: true, pass: false })]
  const others = [lint([[['AC-1', pinned]]], [red], { verdicts }), lint([[['AC-1', probed], ['AC-2', 'MET (unpinned: src/cart.ts:3)']]], []), lint([[['AC-1', pinned]], [['AC-1', probed]]], [red])]

  // Then only the red a pass left unjudged fails, once, in a full sign-off and a small one, saying that no pass gave a verdict
  for (const problems of unjudged) {
    assert.equal(problems.length, 1, problems.join('\n'))
    assert.match(problems[0], /^- resolutions: no pass gave a verdict on any row, /)
  }
  assert.deepEqual(smalls, [[], []])
  assert.deepEqual(others, [[], [], []])
})

test('a row added after the last resolutions pass needs a verdict of its own before the close', () => {
  // Given a pass that upheld the one row there was, and two rows added since
  const rows = ['CR-1.a', 'CR-1.b', 'CR-1.c'].map((id) => [id, 'code-reviewer', 'rounds', 'round half up', 'Dismissed: as is'])
  const first = { resolutions: [['CR-1.a', 'UPHELD']] }

  // When the pack is linted before the close, at the close, and once another pass judged the two
  const [early, unseen, judged] = [lintPasses(first, { rows, final: false }), lintPasses(first, { rows }), lintPasses({ ...first, 'resolutions-2': [['CR-1.b', 'UPHELD'], ['CR-1.c', 'UPHELD']] }, { rows })]

  // Then only the close without that pass fails, and names both rows and the pass to run
  assert.deepEqual([early, judged], [[], []])
  assert.equal(unseen.length, 1, unseen.join('\n'))
  assert.match(unseen[0], /^- CR-1\.b, CR-1\.c: no resolutions pass gave a verdict on these rows, .* `--label` and `--slot rows=CR-1\.b,CR-1\.c`\.$/)
})

test('a rejection of a row the pack no longer has is named, with what to do, and a later verdict on it answers it', () => {
  // Given a pass that rejected a row since taken out, and one that then judged what became of it
  const gone = { resolutions: [['CR-1', 'UPHELD'], ['CR-9', 'REJECTED']] }

  // When each pack is linted at the close
  const [lost, judged] = [lintPasses(gone), lintPasses({ ...gone, 'resolutions-2': [['CR-9', 'UPHELD']] })]

  // Then only the first fails
  assert.equal(lost.length, 1, lost.join('\n'))
  assert.match(lost[0], /^- CR-9: a resolutions pass rejected this row, and the pack has none by that id\. Put it back/)
  assert.deepEqual(judged, [])
})

test('a resolutions source counts the rows that pass rejected, and holds its report', () => {
  // Given passes whose source counts too few, whose agent handed nothing back, and that judged no row
  const dir = tempDir('pack-lint-')
  writeFileSync(join(dir, 'silent.jsonl'), '{}\n')

  // When each is linted, the first two before the close
  const few = lintPasses({ resolutions: [['CR-1', 'REJECTED']] }, { counts: { resolutions: 0 }, final: false })
  const silent = lintPasses({}, { dir, more: [['resolutions', 'silent.jsonl', '0']], final: false })
  const empty = lintPasses({ resolutions: [] })

  // Then each says what the transcript holds
  assert.match(few[0], /^- resolutions: the pass rejected 1 row \(CR-1\), and its source counts 0\./)
  assert.match(silent[0], /^- resolutions: silent\.jsonl holds no hand-back/)
  assert.match(empty[0], /^- resolutions: no pass gave a verdict on any row/)
})

test('the last lint needs every resolutions pass briefed in this sign-off, and one at least', () => {
  // Given a branch of issue 12 with a brief from its last sign-off and two from the one running, and a pack that lists the first of them
  const dir = gitProject({ 'a.md': 'a\n' })
  git(dir, 'switch', '-qc', '12-cart')
  const log = (type, fields = {}) => logEvent(type, fields, { by: 'test', cwd: dir, session: 's' })
  const briefed = (name) => log('brief', { agent: 'resolutions', name })
  log('sign-off-plan', { ends: true })
  briefed('resolutions-7')
  log('sign-off-done')
  log('sign-off-plan', { ends: true })
  for (const name of ['resolutions', 'resolutions-2', 'resolutions']) briefed(name)

  // When it is linted at the close, and so is a pack with no pass and no brief
  const missing = lintPasses({ resolutions: [['CR-1', 'UPHELD']] }, { dir })
  const bare = tempDir('pack-lint-')
  run([['code-reviewer', 'reviewer.jsonl', '0'], ...['test-weakening', 'adversary', 'acceptance-ledger'].map((judge) => [judge, 'none.jsonl', '0'])], [], bare, { bare: true })
  const none = ['--final', '--no-log'].map((flag) => runScript(SCRIPT, bare, ['pack.md', flag]).stdout)

  // Then the one left out is named, and the pack with none only at the close
  assert.equal(missing.length, 1, missing.join('\n'))
  assert.match(missing[0], /^- resolutions-2: its brief was rendered in this sign-off, and no source lists it\./)
  assert.match(none[0], /^- resolutions: no source, and every sign-off runs it/m)
  assert.match(none[1], /clean/)
})

test('a small change needs a resolutions pass only once a finding was fixed, decided or dismissed', () => {
  // Given small changes with nothing found, with a test justified by its criterion, and with a finding dismissed
  const small = (sources, rows) => {
    const dir = gitProject({ 'README.md': 'cart\n' })
    savePlan(dir, { gates: ['code-review'], size: 'small', diagrams: false })
    run([...sources, ['acceptance-ledger', 'none.jsonl', '0']], rows, dir, { bare: true })
    return runScript(SCRIPT, dir, ['pack.md', '--issue', 'issue.md', '--final']).stdout
  }
  const weakened = ['test-weakening', 'test-weakening.log', 'weakened test-weakening-3.tsv']
  const quiet = [['code-reviewer', 'reviewer.jsonl', '0'], weakened]
  const justified = [['TW-1', 'test-weakening', 'cart > adds', 'restore it', 'JUSTIFIED: "An empty cart shows no total." — it went']]

  // When each is linted at the close
  const [kept, dismissed] = [small(quiet, justified), small([['code-reviewer', 'reviewer.jsonl', '1'], weakened], [...justified, ['CR-1', 'code-reviewer', 'rounds', 'round', 'Dismissed: as is']])]

  // Then only the last lacks one
  assert.match(kept, /clean/)
  assert.match(dismissed, /^- resolutions: no source, and a small sign-off runs it once a finding was fixed, decided or dismissed/m)
})

test('a ruling on a published decision names it, and its entry holds the user’s answer', () => {
  // Given a decision published in the sign-off that runs, and the user's words on it in the issue
  const linted = (cell, fields = '', published = ['D-1']) => {
    const dir = gitProject({ 'a.md': 'a\n' })
    git(dir, 'switch', '-qc', '12-cart')
    logEvent('sign-off-plan', { ends: true }, { by: 'test', cwd: dir, session: 's' })
    const at = new Date(Date.now() + 1000).toISOString()
    writeFiles(dir, { '.git/skrymer-ai/decisions/12.md': `${decision('D-1').trimEnd()}\n${fields}`, '.git/skrymer-ai/decisions/12.published.json': JSON.stringify({ link: 'https://example.com/50', hash: '', entries: Object.fromEntries(published.map((id) => [id, { at, decided: 'half up' }])) }) })
    return { problems: lintCell(cell, { dir, args: ['--issue', 'issue.md'] }), dir }
  }
  const cell = (id) => `RULED: "An empty cart shows no total." — hidden — ${id}`
  const answer = (words) => `- **Your answer:** "${words}"\n- **Outcome:** overturned\n`

  // When a row rules on it with its entry answered in those words, with none and in others, and rules on one unpublished and on one there is not
  const { problems: whole, dir } = linted(cell('D-1'), answer('An empty cart shows no total.'))
  const [unanswered, other, unpublished, unknown] = [linted(cell('D-1')), linted(cell('D-1'), answer('hide it')), linted(cell('D-1'), '', []), linted(cell('D-9'))].map(({ problems }) => problems)

  // Then the first is clean and counts as ruled, and each other says what to do
  assert.deepEqual(whole, [])
  const event = readEvents(eventsFile(join(dir, '.git'), '12')).find(({ type }) => type === 'findings')
  assert.deepEqual(event.rows.map(({ outcome }) => outcome), ['ruled'])
  for (const problems of [unanswered, other]) assert.match(problems.join('\n'), /^- CR-1: rules on D-1, and that entry doesn't hold these words as the user's answer\. .*decisions\.mjs write --pack pack\.md --issue issue\.md/m)
  assert.match(other.join('\n'), /^- D-1: holds an answer of the user's, and the sign-off that decided it still runs/m)
  assert.match(unpublished[0], /^- CR-1: rules on D-1, which was never published, .* Take the entry out with decisions\.mjs drop D-1, /)
  assert.match(unknown[0], /^- CR-1: rules on D-9, which \S+12\.md doesn't hold\. /)
})

test('the final lint names each source file changed since the last code review, and says when there is none', () => {
  // Given a clean pack on a branch whose code was reviewed, with a decision left out of the way
  const dir = gitProject({ 'src/cart.ts': 'export const total = 0\n' })
  git(dir, 'switch', '-qc', '12-cart')
  run([['code-reviewer', 'reviewer.jsonl', '0']], [], dir)
  writeFiles(dir, { 'src/cart.ts': 'export const total = 1\n' })
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'Total 1')
  const lint = (...args) => runScript(SCRIPT, dir, ['pack.md', ...args]).stdout

  // When it is linted before a review, on the commit each of two read, and after a source file, a test and a doc changed
  const before = lint('--final')
  saveRound(dir, 'code-reviewer', 'code-reviewer', git(dir, 'rev-parse', 'HEAD'))
  const read = lint('--final')
  writeFiles(dir, { 'src/cart.ts': 'export const total = 3\n', 'src/tax.ts': 'export const tax = 1\n' })
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'Total 3')
  saveRound(dir, 'code-reviewer', 'code-reviewer-2', git(dir, 'rev-parse', 'HEAD'))
  const again = lint('--final')
  writeFiles(dir, { 'src/cart.ts': 'export const total = 2\n', 'src/cart.test.ts': 'x\n', 'NOTES.md': 'x\n' })
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'Total 2')
  const [close, open] = [lint('--final'), lint()]

  // Then the last names the source file alone, and only at the close
  assert.match(before, /clean\.\n$/)
  for (const out of [read, again]) assert.match(out, /clean\.\nchanged since the last code review, for the report and the PR to name: none\n$/)
  assert.match(close, /clean\.\nchanged since the last code review, for the report and the PR to name: src\/cart\.ts\n$/)
  assert.match(open, /clean\.\n$/)
})

test('the final lint holds each criterion a decision leaves unmet to the issue, and prints them for the PR', () => {
  // Given a branch of issue 12 with decisions that leave its one criterion unmet, or one it doesn't have
  const dir = gitProject({ 'src/cart.ts': 'export const total = 0\n' })
  git(dir, 'switch', '-qc', '12-cart')
  run([['code-reviewer', 'reviewer.jsonl', '1']], [['CR-1', 'code-reviewer', 'A rare total is wrong.', 'Fix it.', 'DECIDED: left — D-1']], dir)
  const decide = (unmet) => writeFiles(dir, { '.git/skrymer-ai/decisions/12.md': `## D-1: Fix it?\n\n- **Finding:** x\n- **Decided:** left\n- **Why:** rare\n- **Other options:** fix\n- **Commit:** none\n- **Undo:** fix it\n- **Left to:** #74\n- **Unmet:** ${unmet}\n` })
  const lint = (...args) => {
    const file = decisionsFile(dir)
    writeFileSync(file.replace(/\.md$/, '.published.json'), JSON.stringify({ link: '#50', hash: createHash('sha256').update(readFileSync(file)).digest('hex'), entries: {} }))
    return runScript(SCRIPT, dir, ['pack.md', ...args]).stdout
  }

  // When each is linted at the close, the first also before it, without the issue and once the sign-off is over
  decide('AC-12.1')
  const [close, before, without] = [lint('--final', '--issue', 'issue.md'), lint('--issue', 'issue.md'), lint('--final')]
  saveRound(dir, 'code-reviewer', 'code-reviewer', 'HEAD')
  endSignOff(dir)
  const after = lint('--final', '--issue', 'issue.md')
  decide('AC-12.1, AC-12.2')
  const unknown = lint('--final', '--issue', 'issue.md')
  writeFileSync(join(dir, 'bare.md'), '# Cart\n\nNo list here.\n')
  const unlisted = lint('--final', '--issue', 'bare.md')

  // Then the known one is printed with its words, whenever it is linted, and the other fails
  assert.match(close, /clean\.\nleft unmet, for the PR to say, each by its id:\n- AC-12\.1: An empty cart shows no total\. \(D-1, left to #74\)\n$/)
  assert.equal(after, close)
  assert.match(before, /clean\.\n$/)
  assert.match(without, /- D-1: .*; lint with --issue <file>\.\n/)
  assert.match(unknown, /1 problem[\s\S]*- D-1: leaves AC-12\.2 unmet, which is no criterion of issue\.md\. They are AC-12\.1\.\n/)
  assert.match(unlisted, /leaves AC-12\.1 unmet, which is no criterion of bare\.md\. None can be read there: save the text/)
})

test('the final lint prints each criterion marked low for the report and the PR to list, and none of a list nobody confirmed', () => {
  // Given branches of issues 12 and 13, an issue file of both, and the same with the low criterion's issue only proposed
  const dir = gitProject({ 'src/cart.ts': 'export const total = 0\n' })
  git(dir, 'switch', '-qc', '12-13-cart')
  run([['code-reviewer', 'reviewer.jsonl', '1']], [ROWS[0]], dir)
  const issues = (states) => `number:\t12\n--\n- [ ] [important] A row is kept\n- [ ] [low] It is\n  blue\n\n**States:** none. ${states}\nnumber:\t13\n--\n- [ ] [LOW] It wobbles\n`
  writeFiles(dir, { 'both.md': issues(''), 'proposed.md': issues('Proposed, not yet confirmed.') })
  const lint = (...args) => runScript(SCRIPT, dir, ['pack.md', ...args]).stdout

  // When each is linted at the close, the first before it too
  const [close, before, proposed] = [lint('--final', '--issue', 'both.md'), lint('--issue', 'both.md'), lint('--final', '--issue', 'proposed.md')]

  // Then the close alone lists them, by id and in their own words
  assert.match(close, /clean\.\nmarked low, for the report and the PR to list, each by its id:\n- AC-12\.2: It is blue\n- AC-13\.1: It wobbles\n$/)
  assert.match(before, /clean\.\n$/)
  assert.match(proposed, /each by its id:\n- AC-13\.1: It wobbles\n$/)
})

test('a finding filed on low criteria names ones the user marked low, all in one issue, and the close lists what each lacks', () => {
  // Given issue 12 with an important and two low criteria, a ledger that left two behaviours without a test, and decisions
  const dir = gitProject({ 'src/cart.ts': 'export const total = 0\n' })
  git(dir, 'switch', '-qc', '12-cart')
  const finding = (n) => [`CR-${n}`, 'code-reviewer', 'The heading is cut.', 'Fix it.', `DEFERRED: #74 — the heading — D-${n}`]
  run([['code-reviewer', 'reviewer.jsonl', '2'], ['acceptance-ledger', 'ledger.jsonl', '0']], [finding(1), finding(2)], dir)
  ledgerTranscript(dir, 'ledger.jsonl', [['AC-1', 'A row is kept', 'MET (probe: 3 rows)'], ['AC-2.a', 'The heading is blue', 'MET (probe: a heading)'], ['AC-2.b', 'and bold', 'MET (unpinned: src/cart.ts:1)'], ['AC-3', 'It wobbles', 'MET (unpinned: src/cart.ts:1)']])
  writeFiles(dir, { 'issue.md': '- [ ] [important] A row is kept\n- [ ] [low] The heading is blue and bold\n- [ ] [low] It wobbles\n' })
  const entry = (n, low, leftTo) => `## D-${n}: Fix it?\n\n- **Finding:** x\n- **Decided:** left\n- **Why:** looks\n- **Other options:** fix\n- **Commit:** none\n- **Undo:** fix it\n- **Left to:** ${leftTo}\n- **Low:** ${low}\n`
  const lint = (...entries) => {
    writeFiles(dir, { '.git/skrymer-ai/decisions/12.md': entries.join('\n') })
    const file = decisionsFile(dir)
    writeFileSync(file.replace(/\.md$/, '.published.json'), JSON.stringify({ link: '#50', hash: createHash('sha256').update(readFileSync(file)).digest('hex'), entries: {} }))
    return runScript(SCRIPT, dir, ['pack.md', '--issue', 'issue.md', '--final']).stdout
  }

  // When the two are filed in one issue, in two, and one on an important criterion
  const clean = lint(entry(1, 'AC-12.2', '#74'), entry(2, 'AC-12.2', '#74'))
  const apart = lint(entry(1, 'AC-12.2', '#74'), entry(2, 'AC-12.3', '#75'))
  const important = lint(entry(1, 'AC-12.1', '#74'), entry(2, 'AC-12.2', '#74'))

  // Then the first is clean and says of each low criterion what has no test and what was filed, and the others are named
  assert.match(clean, /clean\.\nmarked low, for the report and the PR to list, each by its id:\n- AC-12\.2: The heading is blue and bold\n {2}no test: "The heading is blue" \(probe: a heading\), "and bold" \(unpinned: src\/cart\.ts:1\)\n {2}filed, not fixed: CR-1 and CR-2, to #74\n- AC-12\.3: It wobbles\n {2}no test: "It wobbles" \(unpinned: src\/cart\.ts:1\)\n$/)
  assert.match(apart, /- D-1, D-2: file findings on low criteria in #74 and #75\. All of one sign-off's go in one issue/)
  assert.match(important, /- D-1: files its finding on AC-12\.1, which the user didn't mark low\. Fix it, or name the low criteria it is about\.\n/)
})

test('a behaviour of a low criterion the ledger calls MISSING is never filed, and one whose only fault is a test or a boundary may be', () => {
  // Given issue 12 with a low criterion, and a ledger's finding on it filed in #74
  const lint = (ledger, finding, proofs = [], ...others) => {
    const dir = gitProject({ 'src/cart.ts': 'export const total = 0\n' })
    git(dir, 'switch', '-qc', '12-cart')
    const verdicts = ledger.filter(([, , verdict]) => !verdict.startsWith('MET')).length
    run([['acceptance-ledger', 'ledger.jsonl', String(verdicts)]], [['AL-1', 'acceptance-ledger', finding, 'Add it.', 'DEFERRED: #74 — the heading — D-1'], ...others], dir)
    ledgerTranscript(dir, 'ledger.jsonl', ledger)
    if (proofs.length) withLedger(dir, proofs)
    writeFiles(dir, {
      'issue.md': '- [ ] [low] The heading is blue and bold\n',
      '.git/skrymer-ai/decisions/12.md': '## D-1: Fix it?\n\n- **Finding:** x\n- **Decided:** left\n- **Why:** looks\n- **Other options:** fix\n- **Commit:** none\n- **Undo:** fix it\n- **Left to:** #74\n- **Low:** AC-12.1\n',
    })
    return runScript(SCRIPT, dir, ['pack.md', '--issue', 'issue.md']).stdout
  }
  const blue = (verdict) => ['AC-1.a', 'The heading is blue', verdict]
  const bold = (verdict) => ['AC-1.b', 'and bold', verdict]

  // When it is undelivered, named by its row and not, wrong at its boundary beside another row that is undelivered or in words that say missing, and a test that proved nothing
  const named = lint([blue('MET (probe: a heading)'), bold('MISSING')], 'AC-1.b: nothing makes it bold.')
  const unnamed = lint([blue('MET (probe: a heading)'), bold('MISSING')], 'Nothing makes the heading bold.')
  const partial = lint([blue('MISSING'), bold('PARTIAL')], 'AC-1.b: a heading of 400 letters is not bold.', [], ['AL-2', 'acceptance-ledger', 'AC-1.a: nothing makes it blue.', 'Add it.', 'Dismissed: the theme does'])
  const worded = lint([blue('MET (probe: a heading)'), bold('PARTIAL: missing on a heading of 400 letters')], 'AC-1.b: a heading of 400 letters is not bold.')
  const green = lint([blue('MET (test: the heading is blue)'), bold('MET (probe: a heading)')], 'AC-1.a: its test passes under its mutation.', [['acceptance-ledger', 'AC-1.a', 'MISSING → AL-1']])

  // Then only the undelivered one is refused, saying what to do
  for (const each of [named, unnamed]) assert.match(each, /- D-1: files AL-1, and the ledger calls AC-1\.b MISSING\. What nothing delivers is built, whatever its level, and a criterion no test pins gets its one test\. Fix it, and take the decision out with decisions\.mjs drop D-1\./)
  const wayOut = / If the finding is of another row, name that row's id in it\./
  assert.match(unnamed, wayOut)
  assert.doesNotMatch(named, wayOut)
  for (const each of [partial, worded, green]) assert.match(each, /, clean\.\n/)
})

/** A project in a sign-off, its pack in a scratch folder that names the reviewer's transcript by a link, as Claude Code does. */
function signingOff() {
  const dir = gitProject({ 'README.md': 'cart\n' })
  const scratch = tempDir('scratch-')
  run([['code-reviewer', join(scratch, 'r1.output'), '1']], [ROWS[0]], dir)
  const real = join(dir, 'agent-r1.jsonl')
  writeFileSync(real, '{}\n')
  symlinkSync(real, join(scratch, 'r1.output'))
  savePlan(dir, { gates: [], diagrams: false })
  const pack = join(scratch, 'pack.md')
  const rows = (...ids) => writeFileSync(pack, ids.reduce((text, id) => `${text}| ${id} | code-reviewer | rounds | round up | Dismissed: as is | logic | own-review |\n`, readFileSync(join(dir, 'pack.md'), 'utf8')))
  rows()
  return { dir, scratch, pack, real, rows, lint: (...args) => runScript(SCRIPT, dir, [pack, '--issue', 'issue.md', ...args]) }
}

test('each lint copies the pack and the issue into the git dir, a failing one too, with the transcripts\' real files', () => {
  // Given a sign-off whose pack is clean, then has a row its source doesn't count
  const { dir, real, rows, lint } = signingOff()

  // When it is linted, and linted again
  const clean = lint()
  const copy = () => readFileSync(join(copyDir(dir), 'pack.md'), 'utf8')
  const first = copy()
  rows('CR-2')
  const failing = lint()

  // Then the copy is the pack as linted each time, but for the link
  assert.equal(clean.status, 0, clean.stdout)
  assert.match(first, new RegExp(`^\\| code-reviewer \\| ${real} \\| 1 \\|$`, 'm'))
  assert.equal(failing.status, 1)
  assert.match(copy(), /^\| CR-2 \|/m)
  assert.equal(readFileSync(join(copyDir(dir), 'issue.md'), 'utf8'), readFileSync(join(dir, 'issue.md'), 'utf8'))
})

test('a pack a restart cleared is put back by the command its lint names, and lints as it did', () => {
  // Given a linted pack, and the scratchpad gone with its links
  const { dir, scratch, pack, lint } = signingOff()
  const before = lint().stdout
  rmSync(scratch, { recursive: true })

  // When the lost pack is linted, the command run, and the pack linted again
  const lost = lint()
  const [, command] = /Put this sign-off's copy back: (.+?)\. \//.exec(lost.stdout) ?? []
  spawnSync('sh', ['-c', command])
  const again = lint()

  // Then the first says where the copy is, and the second reads as before the restart
  assert.equal(lost.status, 1)
  assert.ok(lost.stdout.includes(`${join(copyDir(dir), 'issue.md')} holds the issue's text`), lost.stdout)
  assert.ok(existsSync(pack))
  assert.equal(again.stdout, before)
})

test('a link that is gone keeps the real file the copy had, and one never seen stays as it was', () => {
  // Given a copied pack, its link gone since, and a source whose transcript was never there
  const { dir, scratch, pack, real, lint } = signingOff()
  lint()
  rmSync(join(scratch, 'r1.output'))
  writeFileSync(pack, readFileSync(pack, 'utf8').replace('\n\n## Resolutions', '\n| adversary-2 | /gone/a2.output | 0 |\n\n## Resolutions'))

  // When it is linted
  lint()

  // Then the copy names the one it knew and leaves the other
  const copy = readFileSync(join(copyDir(dir), 'pack.md'), 'utf8')
  assert.ok(copy.includes(`| code-reviewer | ${real} |`), copy)
  assert.ok(copy.includes('| adversary-2 | /gone/a2.output |'), copy)
})

test('a pack with fewer rows than its copy leaves the copy, until the author says they were taken out', () => {
  // Given a copy with two rows, and the pack made anew with one
  const { dir, rows, lint } = signingOff()
  rows('CR-2')
  lint()
  const copy = () => readFileSync(join(copyDir(dir), 'pack.md'), 'utf8')
  const kept = copy()
  rows()

  // When it is linted, and linted with the flag
  const fewer = lint()
  const left = copy()
  const replaced = lint('--replace-copy')

  // Then only the flag replaces it, and the lint's own verdict is on the pack
  assert.equal(fewer.status, 0)
  assert.match(fewer.stderr, /has more rows under Resolutions than this pack.*mkdir -p .* && cp .*--replace-copy\.$/m)
  assert.equal(left, kept)
  assert.equal(replaced.stderr, '')
  assert.doesNotMatch(copy(), /CR-2/)
})

test('each sign-off has a copy of its own, and the conformance check\'s lint and one outside a sign-off make none', () => {
  // Given a linted sign-off
  const { dir, lint } = signingOff()
  lint('--no-log')
  const checked = existsSync(copyDir(dir))
  lint()
  const first = copyDir(dir)

  // When it ends, its pack is linted once more, and the next begins
  endSignOff(dir)
  const between = [copyDir(dir), lint().status]
  savePlan(dir, { gates: [], diagrams: false })

  // Then the first copy is still there and the next one's folder is empty
  assert.equal(checked, false)
  assert.deepEqual(between, [null, 0])
  assert.ok(existsSync(join(first, 'pack.md')))
  assert.notEqual(copyDir(dir), first)
  assert.equal(existsSync(copyDir(dir)), false)
})
