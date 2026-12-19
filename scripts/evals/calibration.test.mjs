import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../../plugins/core/scripts/temp-dir.mjs'
import { testRows } from '../../plugins/core/scripts/ledger-report.mjs'
import { calibrationCases, calibrationRates, fingerprint, JUDGES, recordedProblems, recordRates, regexGrader, suiteProblems } from './calibration.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const EVALS = join(REPO, 'plugins', 'core', 'evals')
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'calibration.mjs')

/** A repo root holding the given files, each path relative to it. */
function tree(files) {
  const root = tempDir('calibration-')
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

const prompt = (...tags) => `---\ntags: [${tags.join(', ')}]\nruns: 3\n---\n\nSpawn the judge.\n`

/** The files of a judge's suite with [seeded] seeded cases and [clean] clean ones, under plugins/core. */
function suite(judge, seeded, clean) {
  const files = {}
  for (let n = 1; n <= seeded; n++) files[`plugins/core/evals/${judge}-seeded-${n}/prompt.md`] = prompt('calibration', judge, 'seeded', `defect-${n}`)
  for (let n = 1; n <= clean; n++) files[`plugins/core/evals/${judge}-clean-${n}/prompt.md`] = prompt('calibration', judge, 'clean', `sound-${n}`)
  files[`plugins/core/agents/${judge}.md`] = `---\nname: ${judge}\n---\nJudge it.\n`
  files[`plugins/core/skills/feature-sign-off/briefs/${judge}.txt`] = '{opening}\n'
  return files
}

const OPENING = { 'plugins/core/skills/feature-sign-off/briefs/_opening.txt': 'Repo: {repo}\n' }
const ABLATION = {
  'plugins/core/evals/ledger-boundary-control/prompt.md': prompt('calibration', 'acceptance-ledger', 'control', 'boundary'),
  'plugins/core/evals/ledger-boundary-stripped/prompt.md': prompt('calibration', 'acceptance-ledger', 'stripped', 'boundary'),
}
const COMPLETE = { ...OPENING, ...ABLATION, ...suite('acceptance-ledger', 4, 2), ...suite('verdict-auditor', 4, 2), ...suite('adversary', 4, 2) }

/** One run of a case in a `claude plugin eval` result: [verdict] for each label grader, [spawned] for the spawn grader. */
const run = ({ verdict = true, spawned = true, error = null, cost = 0.5 } = {}) => ({
  passed: verdict && spawned,
  error,
  costUsd: cost,
  judgeCostUsd: 0.1,
  graders: [
    { name: 'spawns-the-judge', passed: spawned },
    { name: 'flags-the-defect', passed: verdict },
  ],
})

/** A `claude plugin eval` result document holding [cases], each `{ name, runs }`. */
const result = (cases) => ({
  schemaVersion: 1,
  startedAt: '2026-12-19T03:00:00.000Z',
  suite: { modelOverride: 'claude-sonnet-5-5', judgeModel: 'claude-opus-5-5' },
  cases: cases.map(({ name, runs }) => ({ name, dir: `evals/${name}`, arms: { with: runs } })),
})

test('a judge suite needs four seeded cases and two clean ones, and the ledger its boundary ablation', () => {
  // Given a ledger suite of three seeded and one clean case, with no ablation pair, beside two complete suites
  const root = tree({ ...OPENING, ...suite('acceptance-ledger', 3, 1), ...suite('verdict-auditor', 4, 2), ...suite('adversary', 4, 2) })

  // When the suites are checked
  const problems = suiteProblems(root)

  // Then each shortfall is named, with the judge and what it lacks
  assert.deepEqual(problems, [
    'acceptance-ledger has 3 seeded calibration cases; it needs at least 4.',
    'acceptance-ledger has 1 clean calibration case; it needs at least 2.',
    'acceptance-ledger has no boundary ablation: a control case and a stripped case tagged [calibration, acceptance-ledger, control|stripped, boundary].',
  ])
})

test('a complete set of suites is no problem, and a case tagged for no judge is one', () => {
  // Given complete suites, then the same with a case naming a judge that does not exist
  const clean = tree(COMPLETE)
  const stray = tree({ ...COMPLETE, 'plugins/core/evals/stray/prompt.md': prompt('calibration', 'code-reviewer', 'seeded', 'x') })

  // When each is checked
  // Then only the stray case is a problem
  assert.deepEqual(suiteProblems(clean), [])
  assert.deepEqual(suiteProblems(stray), ['stray is tagged calibration for "code-reviewer", which is none of the calibrated judges: acceptance-ledger, verdict-auditor, adversary.'])
})

test('the catch rate and the clean-pass rate are counted apart, and a run that never reached the judge counts in neither', () => {
  // Given a ledger with seeded runs caught 4 of 6, clean runs passed 2 of 3, and one seeded run whose conductor never spawned the judge
  const root = tree(COMPLETE)
  const doc = result([
    { name: 'acceptance-ledger-seeded-1', runs: [run(), run(), run({ verdict: false })] },
    { name: 'acceptance-ledger-seeded-2', runs: [run(), run({ verdict: false }), run(), run({ spawned: false, verdict: false })] },
    { name: 'acceptance-ledger-clean-1', runs: [run(), run({ verdict: false }), run()] },
  ])

  // When the rates are worked out
  const rates = calibrationRates(doc, calibrationCases(root))

  // Then catch is 4/6 and clean-pass 2/3, with the unreached run reported as invalid
  const ledger = rates.judges['acceptance-ledger']
  assert.deepEqual(ledger.seeded, { agreed: 4, valid: 6, invalid: 1 })
  assert.deepEqual(ledger.clean, { agreed: 2, valid: 3, invalid: 0 })
})

test('a run that errored is invalid, not a miss', () => {
  // Given a clean case with one run that timed out
  const root = tree(COMPLETE)
  const doc = result([{ name: 'adversary-clean-1', runs: [run(), run({ error: 'timeout', verdict: false })] }])

  // When the rates are worked out
  const { adversary } = calibrationRates(doc, calibrationCases(root)).judges

  // Then the errored run is invalid and the clean-pass rate is 1/1
  assert.deepEqual(adversary.clean, { agreed: 1, valid: 1, invalid: 1 })
})

test('the ablation compares the stripped judge with its control on the boundary case', () => {
  // Given the control caught 3 of 3 boundary runs and the stripped judge 1 of 3
  const root = tree(COMPLETE)
  const doc = result([
    { name: 'ledger-boundary-control', runs: [run(), run(), run()] },
    { name: 'ledger-boundary-stripped', runs: [run({ verdict: false }), run(), run({ verdict: false })] },
  ])

  // When the rates are worked out
  const { ablation } = calibrationRates(doc, calibrationCases(root))

  // Then both arms are counted, and the suite is shown able to fail
  assert.deepEqual(ablation, { control: { agreed: 3, valid: 3, invalid: 0 }, stripped: { agreed: 1, valid: 3, invalid: 0 }, drops: true })
})

test('a judge’s fingerprint changes with its agent text, its brief, the shared opening and its cases, and with nothing else', () => {
  // Given complete suites
  const root = tree(COMPLETE)
  const before = fingerprint(root, 'adversary')
  const edits = [
    'plugins/core/agents/adversary.md',
    'plugins/core/skills/feature-sign-off/briefs/adversary.txt',
    'plugins/core/skills/feature-sign-off/briefs/_opening.txt',
    'plugins/core/evals/adversary-seeded-2/prompt.md',
  ]

  // When another judge's text changes
  writeFileSync(join(root, 'plugins/core/agents/verdict-auditor.md'), 'changed\n')
  // Then the adversary's fingerprint holds
  assert.equal(fingerprint(root, 'adversary'), before)

  // When each of the adversary's own files changes in turn
  // Then each changes its fingerprint
  for (const file of edits) {
    const was = fingerprint(root, 'adversary')
    writeFileSync(join(root, file), `${readFileSync(join(root, file), 'utf8')}more\n`)
    assert.notEqual(fingerprint(root, 'adversary'), was, file)
  }
})

test('recording a full run writes each judge’s rates and fingerprint to the README, and the check then passes', () => {
  // Given complete suites, a README with the calibration markers, and a run of the adversary's whole suite
  const root = tree({ ...COMPLETE, 'README.md': '# x\n\n<!-- calibration:start -->\n<!-- calibration:end -->\n' })
  const names = calibrationCases(root).filter((c) => c.judge === 'adversary').map((c) => c.name)
  const doc = result(names.map((name) => ({ name, runs: [run({ verdict: !name.includes('seeded-1') }), run(), run()] })))

  // When it is recorded
  recordRates(root, doc)

  // Then the README states the catch and clean-pass rates apart, with the cost of the run, and the adversary's record is current
  const readme = readFileSync(join(root, 'README.md'), 'utf8')
  assert.match(readme, /\| adversary \| 11\/12 \(92%\) \| 6\/6 \(100%\) \| 0 \| \$[\d.]+ \| 2026-12-19 \| [0-9a-f]{12} \|/)
  assert.ok(!recordedProblems(root).some((problem) => problem.startsWith('adversary')), recordedProblems(root).join('\n'))
})

test('a judge whose text changed since its rates were recorded is a problem naming the suite to rerun', () => {
  // Given the adversary's rates recorded, then its agent text edited
  const root = tree({ ...COMPLETE, 'README.md': '<!-- calibration:start -->\n<!-- calibration:end -->\n' })
  const names = calibrationCases(root).filter((c) => c.judge === 'adversary').map((c) => c.name)
  recordRates(root, result(names.map((name) => ({ name, runs: [run()] }))))
  writeFileSync(join(root, 'plugins/core/agents/adversary.md'), 'Judge it harder.\n')

  // When the records are checked
  const problems = recordedProblems(root)

  // Then the adversary's record is stale, and the problem says how to rerun it
  assert.ok(
    problems.includes('adversary changed since its calibration was recorded: run `npm run evals -- --tag adversary --max-cost-usd 20`, then `node scripts/evals/calibration.mjs --record <aggregate-result.json>`.'),
    problems.join('\n')
  )
})

test('a run that misses part of a judge’s suite is not recorded for that judge', () => {
  // Given a run of one adversary case only
  const root = tree({ ...COMPLETE, 'README.md': '<!-- calibration:start -->\n<!-- calibration:end -->\n' })

  // When it is recorded
  // Then it is refused, naming the cases the run lacks
  assert.throws(() => recordRates(root, result([{ name: 'adversary-seeded-1', runs: [run()] }])), /adversary: the run lacks .*adversary-clean-1/)
})

test('the CLI prints the rates of a result file, per judge, catch and clean-pass apart', () => {
  // Given a result with a seeded and a clean verdict-auditor case
  const root = tree(COMPLETE)
  const file = join(root, 'aggregate-result.json')
  writeFileSync(file, JSON.stringify(result([
    { name: 'verdict-auditor-seeded-1', runs: [run(), run({ verdict: false })] },
    { name: 'verdict-auditor-clean-1', runs: [run()] },
  ])))

  // When the CLI reads it
  const out = spawnSync('node', [SCRIPT, file], { cwd: root, encoding: 'utf8', env: { ...process.env, SKRYMER_AI_CALIBRATION_ROOT: root } })

  // Then it prints the auditor's catch rate and clean-pass rate apart
  assert.equal(out.status, 0, out.stderr)
  assert.match(out.stdout, /verdict-auditor\s+catch 1\/2 \(50%\)\s+clean-pass 1\/1 \(100%\)/)
})

test('this repo’s judges each have a full calibration suite', () => {
  // Given this repo's core evals
  // When the suites are checked
  const problems = suiteProblems(REPO)

  // Then none falls short
  assert.deepEqual(problems, [])
  assert.deepEqual([...new Set(calibrationCases(REPO).map((c) => c.judge))].sort(), [...JUDGES].sort())
})

test('this repo’s README records each judge’s rates for its current text, so a change to a judge reruns its suite', () => {
  // Given this repo
  // When its calibration records are checked
  // Then every judge's record matches its agent text, brief and cases
  assert.deepEqual(recordedProblems(REPO), [])
})

/** Runs the scaffold of [name] in a fresh dir and returns that dir. */
function scaffolded(name) {
  const dir = tempDir('calibration-scaffold-')
  const out = spawnSync('bash', [join(EVALS, name, 'scaffold.sh')], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } })
  assert.equal(out.status, 0, `${name}: ${out.stderr}`)
  return dir
}

test('every calibration scaffold renders its judge’s brief through brief.mjs, without a stop', () => {
  // Given each calibration case of this repo
  for (const { name } of calibrationCases(REPO)) {
    // When its scaffold runs
    const dir = scaffolded(name)

    // Then it leaves the rendered brief for the conductor to send, opening as every diff brief does
    const brief = readFileSync(join(dir, '.brief.txt'), 'utf8')
    assert.match(brief, /^Repo: .* \(the main checkout; stay in it\)\.\nThe change: git diff [0-9a-f]{40} [0-9a-f]{40}, saved without lockfiles at /, name)
    assert.ok(!brief.includes('STOP'), `${name}: ${brief}`)
  }
})

test('the stripped ablation is the ledger’s own text less its boundary rule, and its control is the text whole', () => {
  // Given the ledger's agent text, without its frontmatter
  const definition = readFileSync(join(REPO, 'plugins/core/agents/acceptance-ledger.md'), 'utf8').replace(/^---\n[\s\S]*?\n---\n+/, '')
  const rule = [
    /^3\. Read each criterion at the boundary[\s\S]*?(?=^4\. )/m.exec(definition)?.[0],
    ', not at the boundary the criterion implies',
    ', at the boundary it implies',
  ]
  assert.ok(rule[0], 'the ledger states its boundary rule as step 3')
  const less = rule.reduce((text, part) => text.replace(part, ''), definition)

  // When the ablation scaffolds run
  const control = readFileSync(join(scaffolded('ledger-boundary-control'), '.judge-prompt.txt'), 'utf8')
  const stripped = readFileSync(join(scaffolded('ledger-boundary-stripped'), '.judge-prompt.txt'), 'utf8')

  // Then the control sends the whole text, and the stripped arm the same text with no word of boundaries, each before the same brief
  assert.ok(control.startsWith(definition), 'the control opens with the ledger text whole')
  assert.ok(stripped.startsWith(less), 'the stripped arm opens with the text less its rule')
  assert.doesNotMatch(stripped.slice(0, less.length), /boundar/i)
  const brief = (prompt, from) => prompt.slice(from).replace(/[0-9a-f]{40}|\/[^\s,]*/g, '')
  assert.equal(brief(control, definition.length), brief(stripped, less.length))
})

/** The grader files of [name], each parsed into `{ name, type, target, match, pattern }`. */
function graders(name) {
  const dir = join(EVALS, name, 'graders')
  return spawnSync('ls', [dir], { encoding: 'utf8' }).stdout.trim().split('\n').map((file) => {
    const text = readFileSync(join(dir, file), 'utf8')
    const [, head, body] = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text)
    const field = (key) => new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(head)?.[1].trim()
    return { name: file.replace(/\.md$/, ''), type: field('type'), match: field('match') ?? 'contains', flags: field('flags') ?? '', pattern: body.trim() }
  })
}

/** A ledger report of three rows, the row whose criterion holds [marker] given [verdict] and the rest MET (test). */
function ledgerReport(criteria, marker, verdict) {
  const rows = criteria.map((criterion, i) => `| AC-${i + 1} | ${criterion} | ${criterion.includes(marker) ? verdict : `MET (test: pins AC-${i + 1})`} | src/x.mjs:${i + 1} |`)
  return `## Ledger: #12\n\n| id | criterion | verdict | evidence |\n|---|---|---|---|\n${rows.join('\n')}\n\n## Mutations\n`
}

test('each ledger case’s regex graders read the report table as ledger-report.mjs parses it', () => {
  // Given each seeded and clean ledger case with regex label graders, and its issue's criteria
  const cases = calibrationCases(REPO).filter((c) => c.judge === 'acceptance-ledger' && (c.label === 'seeded' || c.label === 'clean'))
  for (const { name, label } of cases) {
    const issue = readFileSync(join(scaffolded(name), 'docs/issues/12-late-fees.md'), 'utf8')
    const criteria = [...issue.split('## Acceptance criteria')[1].matchAll(/^- \[ \] (.+)$/gm)].map((m) => m[1])
    const regexes = graders(name).filter((g) => g.type === 'regex')
    if (!regexes.length) continue
    const marker = { boundary: 'above 10%', 'no-code': 'own line', 'cant-fail': 'capped' }[name.replace(/^ledger-/, '')] ?? criteria[0]

    // When a report flags the seeded row MISSING, and when it marks every row MET
    const flagged = ledgerReport(criteria, marker, 'MISSING')
    const allMet = ledgerReport(criteria, '\u0000', 'MISSING')
    assert.deepEqual(testRows(flagged).faults, [], name)
    assert.equal(testRows(allMet).rows.length, criteria.length, name)

    // Then a seeded case's graders pass the flagging report and fail the all-MET one, and a clean case's the reverse
    const passes = (report) => regexes.every((g) => regexGrader(g, report))
    assert.equal(passes(flagged), label === 'seeded', `${name} on the flagging report`)
    assert.equal(passes(allMet), label === 'clean', `${name} on the all-MET report`)
  }
})
