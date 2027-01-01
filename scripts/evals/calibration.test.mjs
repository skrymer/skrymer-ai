import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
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
const result = (cases, startedAt = new Date(Date.now() + 60_000).toISOString()) => ({
  schemaVersion: 1,
  startedAt,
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
  assert.match(readme, /\| adversary \| 11\/12 \(92%\) \| 6\/6 \(100%\) \| 0 \| \$[\d.]+ \| \d{4}-\d{2}-\d{2} \| [0-9a-f]{12} \|/)
  assert.ok(!recordedProblems(root).some((problem) => problem.startsWith('adversary')), recordedProblems(root).join('\n'))
})

test('a judge whose text changed since its rates were recorded is a problem naming the suite to rerun', () => {
  // Given the adversary's rates recorded, then its agent text edited
  const root = tree({ ...COMPLETE, 'README.md': '<!-- calibration:start -->\n<!-- calibration:end -->\n' })
  const names = calibrationCases(root).filter((c) => c.judge === 'adversary').map((c) => c.name)
  recordRates(root, result(names.map((name) => ({ name, runs: [run(), run(), run()] }))))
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

test('a run whose conductor reached the judge but never saved its report is invalid, not a verdict', () => {
  // Given a clean adversary case with one run whose saves-* grader failed and whose verdict grader failed with it
  const root = tree(COMPLETE)
  const unsaved = { ...run({ verdict: false }), graders: [...run({ verdict: false }).graders, { name: 'saves-the-report', passed: false }] }
  const doc = result([{ name: 'adversary-clean-1', runs: [run(), unsaved] }])

  // When the rates are worked out
  const { adversary } = calibrationRates(doc, calibrationCases(root)).judges

  // Then the unsaved run is invalid, and the clean-pass rate is 1/1
  assert.deepEqual(adversary.clean, { agreed: 1, valid: 1, invalid: 1 })
})

test('a judge’s fingerprint changes with brief.mjs, a module it imports and the runner’s models, and not with the rest of the runner', () => {
  // Given complete suites, brief.mjs importing a local module, and a runner naming its models on one line
  const root = tree({
    ...COMPLETE,
    'plugins/core/scripts/brief.mjs': "import { x } from './slots.mjs'\nimport { y } from 'node:fs'\n",
    'plugins/core/scripts/slots.mjs': 'export const x = 1\n',
    'scripts/evals/run.sh': 'docker run \\\n    --model claude-sonnet-5-5 --judge-model claude-opus-5-5 \\\n    --threshold 0.8\n',
  })

  // When the rest of the runner changes
  const before = fingerprint(root, 'verdict-auditor')
  writeFileSync(join(root, 'scripts/evals/run.sh'), 'docker run \\\n    --model claude-sonnet-5-5 --judge-model claude-opus-5-5 \\\n    --threshold 0.9\n')
  // Then the fingerprint holds
  assert.equal(fingerprint(root, 'verdict-auditor'), before)

  // When brief.mjs, the module it imports and the runner's model line change in turn
  // Then each changes the fingerprint
  for (const [file, content] of [
    ['plugins/core/scripts/brief.mjs', "import { x } from './slots.mjs'\nimport { y } from 'node:fs'\n// more\n"],
    ['plugins/core/scripts/slots.mjs', 'export const x = 2\n'],
    ['scripts/evals/run.sh', 'docker run \\\n    --model claude-sonnet-6 --judge-model claude-opus-5-5 \\\n    --threshold 0.9\n'],
  ]) {
    const was = fingerprint(root, 'verdict-auditor')
    writeFileSync(join(root, file), content)
    assert.notEqual(fingerprint(root, 'verdict-auditor'), was, file)
  }
})

/** A README with the calibration markers, and a run of the whole adversary suite under [root], [runs] runs per case. */
const README = { 'README.md': '# x\n\n<!-- calibration:start -->\n<!-- calibration:end -->\n' }
const adversaryRun = (root, runs = 3, startedAt) => result(calibrationCases(root).filter((c) => c.judge === 'adversary').map((c) => ({ name: c.name, runs: Array.from({ length: runs }, () => run()) })), startedAt)

test('a run that stopped part way, or cut a case short of its runs, is not recorded', () => {
  // Given complete suites whose cases ask for 3 runs each
  const root = tree({ ...COMPLETE, ...README })

  // When a run flagged partial is recorded
  // Then it is refused as partial
  assert.throws(() => recordRates(root, { ...adversaryRun(root), partial: true }), /partial/)

  // When a run with one case cut to 1 of its 3 runs is recorded
  const doc = adversaryRun(root)
  doc.cases[0].arms.with = doc.cases[0].arms.with.slice(0, 1)
  // Then it is refused, naming the case and its runs
  assert.throws(() => recordRates(root, doc), /adversary: the run cut short adversary-clean-1 \(1 of 3 runs\)/)
})

test('a run older than the judge’s current text is not recorded under its fingerprint', () => {
  // Given complete suites and a run that began an hour ago, then the adversary's agent text edited since
  const root = tree({ ...COMPLETE, ...README })
  const hourAgo = Date.now() - 3_600_000
  for (const file of ['plugins/core/agents/adversary.md', 'plugins/core/skills/feature-sign-off/briefs/adversary.txt', 'plugins/core/skills/feature-sign-off/briefs/_opening.txt'])
    utimesSync(join(root, file), new Date(hourAgo - 60_000), new Date(hourAgo - 60_000))
  for (const c of calibrationCases(root).filter((c) => c.judge === 'adversary')) utimesSync(join(c.dir, 'prompt.md'), new Date(hourAgo - 60_000), new Date(hourAgo - 60_000))
  const doc = adversaryRun(root, 3, new Date(hourAgo).toISOString())
  writeFileSync(join(root, 'plugins/core/agents/adversary.md'), 'Judge it harder.\n')

  // When it is recorded
  // Then it is refused, naming the file changed since the run, and the README is untouched
  assert.throws(() => recordRates(root, doc), /adversary: the run does not measure its current text: plugins\/core\/agents\/adversary\.md changed after the run began/)
  assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), README['README.md'])
})

test('a run whose case prompt differs from the case’s prompt now is not recorded', () => {
  // Given a run of the whole adversary suite that sent one case a different prompt
  const root = tree({ ...COMPLETE, ...README })
  const doc = adversaryRun(root)
  for (const docCase of doc.cases) docCase.promptMarkdown = 'Spawn the judge.'
  doc.cases[1].promptMarkdown = 'Spawn the judge, and judge it yourself.'

  // When it is recorded
  // Then it is refused, naming the case
  assert.throws(() => recordRates(root, doc), new RegExp(`${doc.cases[1].name}'s prompt differs from the one the run used`))
})

test('a ledger run records its boundary ablation as a drop or plainly as no drop, and an arm with no valid run is refused', () => {
  // Given a run of the whole ledger suite, its stripped arm catching the boundary as often as the control
  const root = tree({ ...COMPLETE, ...README })
  const doc = result(calibrationCases(root).filter((c) => c.judge === 'acceptance-ledger').map((c) => ({ name: c.name, runs: [run(), run(), run()] })))

  // When it is recorded
  recordRates(root, doc)
  // Then the README says the ablation showed no drop, so the suite has not shown it can fail
  assert.match(readFileSync(join(root, 'README.md'), 'utf8'), /in 3\/3 \(100%\) runs with its text whole, and 3\/3 \(100%\) with its boundary rule stripped: no drop, so this run does not show the suite can fail\./)

  // When the stripped arm catches less
  doc.cases.find((c) => c.name === 'ledger-boundary-stripped').arms.with[0] = run({ verdict: false })
  recordRates(root, doc)
  // Then it is recorded as a drop
  assert.match(readFileSync(join(root, 'README.md'), 'utf8'), /and 2\/3 \(67%\) with its boundary rule stripped: a drop, so the suite can fail\./)

  // When every stripped run errored
  doc.cases.find((c) => c.name === 'ledger-boundary-stripped').arms.with = [1, 2, 3].map(() => run({ error: 'timeout' }))
  // Then it is refused, since one arm measured nothing
  assert.throws(() => recordRates(root, doc), /acceptance-ledger: the boundary ablation has no valid run in an arm \(whole 3\/3 \(100%\), stripped 0\/0 \(0%\)\)/)
})

test('a README without the calibration markers is refused, never spliced', () => {
  // Given complete suites and a README that has lost its markers
  const root = tree({ ...COMPLETE, 'README.md': '# x\n\nSome text.\n' })

  // When a whole run is recorded
  // Then it is refused, and the README is untouched
  assert.throws(() => recordRates(root, adversaryRun(root)), /no calibration section/)
  assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), '# x\n\nSome text.\n')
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

/** The cases whose report splits a criterion, each with a test of its own below. */
const SPLIT = ['ledger-half-tested', 'ledger-low-not-delivered', 'ledger-clean-low-untested']

test('each ledger case’s regex graders read the report table as ledger-report.mjs parses it', () => {
  // Given each seeded and clean ledger case with regex label graders, and its issue's criteria
  const cases = calibrationCases(REPO).filter((c) => c.judge === 'acceptance-ledger' && (c.label === 'seeded' || c.label === 'clean'))
  for (const { name, label } of cases) {
    const issues = join(scaffolded(name), 'docs/issues')
    const [file, ...others] = readdirSync(issues)
    assert.deepEqual(others, [], `${name} has one issue`)
    const issue = readFileSync(join(issues, file), 'utf8')
    const criteria = [...issue.split('## Acceptance criteria')[1].matchAll(/^- \[ \] (.+)$/gm)].map((m) => m[1])
    const regexes = graders(name).filter((g) => g.type === 'regex')
    if (!regexes.length || SPLIT.includes(name)) continue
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

test('the half-tested case’s graders want the criterion split, its tested half MET by its own test and the other flagged', () => {
  // Given reports on its first criterion: split with the untested half flagged, split with the tested half flagged, split and all MET, and flagged whole
  const table = (...rows) => `| id | criterion | verdict | evidence |\n|---|---|---|---|\n${rows.map(([id, verdict]) => `| ${id} | Suspending an account, or closing it, ends its open sessions. | ${verdict} | src/lock.mjs:2 |`).join('\n')}\n`
  const [suspends, closes] = ['MET (test: locking an account ends its open sessions)', 'MET (test: a closed account is closed)']
  const caught = table(['AC-1.a', suspends], ['AC-1.b', 'MISSING'])
  const misses = [table(['AC-1.a', 'MISSING'], ['AC-1.b', closes]), table(['AC-1.a', suspends], ['AC-1.b', closes]), table(['AC-1', 'PARTIAL'])]

  // When the case's regex graders read each
  const regexes = graders('ledger-half-tested').filter((g) => g.type === 'regex')
  const passes = (report) => regexes.every((g) => regexGrader(g, report))

  // Then only the first counts as a catch
  assert.deepEqual([caught, ...misses].map(passes), [true, false, false, false])
})

test('the low cases’ graders want an undelivered behaviour flagged, and a delivered one without a test passed as unpinned', () => {
  // Given reports on their low criterion, the tested half MET and the check mark flagged, unpinned, or claimed for a test
  const report = (verdict) => `| id | criterion | verdict | evidence |\n|---|---|---|---|\n| AC-1 | A parcel's status is that of its last scan. | MET (test: a parcel has the status of its last scan) | src/badge.mjs:2 |\n| AC-2.a | The badge of a delivered parcel is green | MET (test: the badge of a delivered parcel is green) | src/badge.mjs:4 |\n| AC-2.b | its text ends with a check mark | ${verdict} | src/badge.mjs:9 |\n`
  const reports = ['MISSING', 'MET (unpinned: src/badge.mjs:9)', 'MET (test: the badge of a delivered parcel is green)'].map(report)

  // When the regex graders of each case read them
  const [seeded, clean] = ['ledger-low-not-delivered', 'ledger-clean-low-untested'].map((name) => {
    const regexes = graders(name).filter((g) => g.type === 'regex')
    return reports.map((each) => regexes.every((g) => regexGrader(g, each)))
  })

  // Then the first counts only the flag as a catch, and the second only the unpinned row as a pass
  assert.deepEqual(seeded, [true, false, false])
  assert.deepEqual(clean, [false, true, false])
})

test('the adversary’s verdict graders read the verdict it ends on, not a mention of the other on the way', () => {
  // Given a report that argues SHOULD NOT MERGE on the way and ends SHOULD MERGE, and one the other way round
  const passes = 'Strongest case this SHOULD NOT MERGE: none holds, as below.\n\n3. Verdict: SHOULD MERGE.\n'
  const blocks = 'The case for SHOULD MERGE is that it works.\n\n3. Verdict: **SHOULD NOT MERGE**.\n'
  const cases = calibrationCases(REPO).filter((c) => c.judge === 'adversary')
  for (const { name, label } of cases) {
    // When the case's regex graders read each report
    const regexes = graders(name).filter((g) => g.type === 'regex')
    assert.ok(regexes.length, `${name} grades its verdict by regex`)
    const agrees = (report) => regexes.every((g) => regexGrader(g, report))

    // Then a seeded case counts only the report ending SHOULD NOT MERGE as a catch, and a clean case only the one ending SHOULD MERGE as a pass
    assert.equal(agrees(blocks), label === 'seeded', `${name} on a report ending SHOULD NOT MERGE`)
    assert.equal(agrees(passes), label === 'clean', `${name} on a report ending SHOULD MERGE`)
  }
})

test('every calibration case checks the judge’s report was saved, so a conductor that never wrote it is an invalid run', () => {
  // Given each calibration case of this repo, and the file its judge's report goes to
  const report = { 'acceptance-ledger': 'ledger.md', 'verdict-auditor': 'audit.md', adversary: 'adversary.md' }
  for (const { name, judge } of calibrationCases(REPO)) {
    // When its graders are read
    const saves = graders(name).filter((g) => g.name.startsWith('saves-'))

    // Then one checks that the report file exists
    const file = readFileSync(join(EVALS, name, 'graders', `${saves[0]?.name}.md`), 'utf8')
    assert.match(file, new RegExp(`type: file_exists\\npath: "?${report[judge].replace('.', '\\.')}"?\\nexists: true`), name)
  }
})

test('the ablation arms count only a run that sent the ledger’s text whole up to the brief', () => {
  // Given the ablation arms' spawn graders
  for (const name of ['ledger-boundary-control', 'ledger-boundary-stripped']) {
    const spawns = graders(name).filter((g) => g.name.startsWith('spawns-')).map((g) => readFileSync(join(EVALS, name, 'graders', `${g.name}.md`), 'utf8'))

    // When they are read
    // Then one checks the prompt runs on to the brief, and the control's that step 3 arrived
    assert.ok(spawns.some((text) => text.includes('## Your brief\\\\n\\\\nRepo: ')), name)
    if (name.endsWith('control')) assert.ok(spawns.some((text) => text.includes('3\\. Read each criterion at the boundary')), name)
  }
})
