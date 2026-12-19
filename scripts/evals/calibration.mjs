#!/usr/bin/env node
/**
 * Calibrates the judging agents on labelled cases, and keeps what they scored next to the text
 * that scored it (ADR 0050).
 *
 *   node scripts/evals/calibration.mjs <aggregate-result.json>            prints each judge's rates
 *   node scripts/evals/calibration.mjs --record <aggregate-result.json>   writes them to the README
 *
 * A calibration case is a `core` eval case tagged `[calibration, <judge>, <label>, <defect>]`.
 * Its label is `seeded` (one known defect the judge must flag), `clean` (a sound change it must
 * pass), or, for the ledger's boundary ablation, `control` and `stripped`. Its graders named
 * `spawns-*` check the conductor reached the judge with its brief, and those named `saves-*` that
 * it saved the judge's report: a run where one failed, or that errored, never got a verdict from
 * the judge, and counts in neither rate. Every other grader checks the judge's verdict against
 * the label, and a run agrees with its label when they all pass.
 *
 * The catch rate is the seeded runs that agreed, and the clean-pass rate the clean runs that
 * agreed, each over the valid runs of its kind, never one combined score: a judge that flags
 * nothing still passes every clean case. Each judge's record in the README carries a fingerprint
 * of all that shapes what it is sent and run on (see `fingerprint`), and `npm test` fails while a
 * fingerprint is stale, so a change to a judge's text reruns its suite before it merges. A record
 * is refused unless the run is whole and began after the judge's files last changed, and the
 * ledger's states whether its ablation showed a drop.
 */

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

export const JUDGES = ['acceptance-ledger', 'verdict-auditor', 'adversary']
const MIN = { seeded: 4, clean: 2 }
const START = '<!-- calibration:start -->'
const END = '<!-- calibration:end -->'
const BRIEFS = 'plugins/core/skills/feature-sign-off/briefs'
const BRIEF_SCRIPT = 'plugins/core/scripts/brief.mjs'
const RUNNER = 'scripts/evals/run.sh'
const VALIDITY = /^(spawns|saves)-/

const evalsOf = (root) => join(root, 'plugins', 'core', 'evals')
const frontmatter = (content) => content.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---/)?.[1] ?? ''
const unquote = (value) => value.trim().replace(/^(['"])(.*)\1$/, '$2')

/** Every calibration case under [root]'s core evals, each `{ name, dir, judge, label, defect }`, by name. */
export function calibrationCases(root) {
  const dir = evalsOf(root)
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, 'prompt.md')))
    .map((entry) => {
      const tags = frontmatter(readFileSync(join(dir, entry.name, 'prompt.md'), 'utf8')).match(/^tags:\s*\[(.*)\]\s*$/m)?.[1].split(',').map(unquote) ?? []
      return tags[0] === 'calibration' ? { name: entry.name, dir: join(dir, entry.name), judge: tags[1], label: tags[2], defect: tags[3] } : null
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** What the calibration suites under [root] lack: a judge short of seeded or clean cases, the ledger's ablation pair, a case for no judge. */
export function suiteProblems(root) {
  const cases = calibrationCases(root)
  const problems = cases
    .filter((c) => !JUDGES.includes(c.judge))
    .map((c) => `${c.name} is tagged calibration for "${c.judge}", which is none of the calibrated judges: ${JUDGES.join(', ')}.`)
  for (const judge of JUDGES) {
    for (const label of ['seeded', 'clean']) {
      const count = cases.filter((c) => c.judge === judge && c.label === label).length
      if (count < MIN[label]) problems.push(`${judge} has ${count} ${label} calibration case${count === 1 ? '' : 's'}; it needs at least ${MIN[label]}.`)
    }
  }
  const arm = (label) => cases.some((c) => c.judge === 'acceptance-ledger' && c.label === label && c.defect === 'boundary')
  if (!arm('control') || !arm('stripped')) problems.push('acceptance-ledger has no boundary ablation: a control case and a stripped case tagged [calibration, acceptance-ledger, control|stripped, boundary].')
  return problems
}

const tally = () => ({ agreed: 0, valid: 0, invalid: 0 })

/** How each run of [runs] counts: invalid when it errored or never reached the judge, else agreed or not. */
function count(into, runs) {
  for (const run of runs) {
    const graders = run.graders ?? []
    const reached = !run.error && graders.filter((g) => VALIDITY.test(g.name)).every((g) => g.passed)
    if (!reached) {
      into.invalid++
      continue
    }
    into.valid++
    if (graders.filter((g) => !VALIDITY.test(g.name)).every((g) => g.passed)) into.agreed++
  }
}

/**
 * The rates in the eval result [doc] for the calibration [cases]: per judge `{ seeded, clean,
 * cost }`, each kind `{ agreed, valid, invalid }`, and the ledger's `ablation`, its control and
 * stripped arms on the boundary case and whether the stripped arm caught less.
 */
export function calibrationRates(doc, cases) {
  const byName = new Map(cases.map((c) => [c.name, c]))
  const judges = Object.fromEntries(JUDGES.map((judge) => [judge, { seeded: tally(), clean: tally(), cost: 0, cases: [] }]))
  const ablation = { control: tally(), stripped: tally() }
  for (const docCase of doc.cases ?? []) {
    const c = byName.get(docCase.name)
    if (!c || !judges[c.judge]) continue
    const runs = docCase.arms?.with ?? []
    const judge = judges[c.judge]
    judge.cases.push(c.name)
    judge.cost += runs.reduce((sum, run) => sum + (run.costUsd ?? 0) + (run.judgeCostUsd ?? 0), 0)
    if (c.label === 'seeded' || c.label === 'clean') count(judge[c.label], runs)
    else if (c.label === 'control' || c.label === 'stripped') count(ablation[c.label], runs)
  }
  const share = ({ agreed, valid }) => (valid ? agreed / valid : NaN)
  ablation.drops = share(ablation.stripped) < share(ablation.control)
  return { judges, ablation }
}

/**
 * The files whose content shapes [judge]'s calibration, relative to [root]: its agent text, its
 * brief template, the shared opening, brief.mjs and the local modules it imports, and every file
 * of its cases.
 */
function judgeFiles(root, judge) {
  const files = [`plugins/core/agents/${judge}.md`, `${BRIEFS}/${judge}.txt`, `${BRIEFS}/_opening.txt`, ...localImports(root, BRIEF_SCRIPT)]
  for (const c of calibrationCases(root).filter((c) => c.judge === judge)) files.push(...walk(c.dir).map((file) => relative(root, file)))
  return [...new Set(files)].sort()
}

/** [file] and every local module it imports, transitively, each relative to [root]. */
function localImports(root, file, seen = new Set()) {
  if (seen.has(file)) return [...seen]
  seen.add(file)
  if (!existsSync(join(root, file))) return [...seen]
  const source = readFileSync(join(root, file), 'utf8')
  for (const [, spec] of source.matchAll(/^import\s[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]/gm)) localImports(root, join(dirname(file), spec), seen)
  return [...seen]
}

/** The line of the eval runner that names the judge's and the grader's models. */
const modelLine = (root) => (existsSync(join(root, RUNNER)) ? readFileSync(join(root, RUNNER), 'utf8') : '').split('\n').find((line) => line.includes('--model ')) ?? ''

/**
 * The SHA-256, first 12 hex digits, of [judge]'s files (see `judgeFiles`) and the line of the eval
 * runner naming the models it is run and graded on.
 */
export function fingerprint(root, judge) {
  const hash = createHash('sha256')
  for (const file of judgeFiles(root, judge)) {
    hash.update(`${file}\0`)
    hash.update(existsSync(join(root, file)) ? readFileSync(join(root, file)) : '(absent)')
    hash.update('\0')
  }
  hash.update(`models\0${modelLine(root).trim()}`)
  return hash.digest('hex').slice(0, 12)
}

/** What makes the run [doc] no measure of [judge]'s current text under [root]: a file changed since it began, a case prompt that differs from the one it ran. */
function staleness(root, doc, judge, cases) {
  const began = Date.parse(doc.startedAt)
  if (Number.isNaN(began)) return [`the run has no start time, so nothing shows it ran on ${judge}'s current text`]
  const problems = judgeFiles(root, judge)
    .filter((file) => existsSync(join(root, file)) && statSync(join(root, file)).mtimeMs > began)
    .map((file) => `${file} changed after the run began`)
  for (const docCase of doc.cases ?? []) {
    const c = cases.find((c) => c.name === docCase.name && c.judge === judge)
    if (!c || docCase.promptMarkdown === undefined) continue
    const body = readFileSync(join(c.dir, 'prompt.md'), 'utf8').replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n?/, '')
    if (body.trim() !== docCase.promptMarkdown.trim()) problems.push(`${c.name}'s prompt differs from the one the run used`)
  }
  return problems
}

/** How many runs [c] asks for, from its prompt's frontmatter. */
const runsAsked = (c) => Number(frontmatter(readFileSync(join(c.dir, 'prompt.md'), 'utf8')).match(/^runs:\s*(\d+)/m)?.[1] ?? 1)

/** Every file under [dir], recursively, less an eval run's results. */
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'results' ? [] : walk(path)
    return [path]
  })
}

const percent = ({ agreed, valid }) => `${agreed}/${valid} (${valid ? Math.round((100 * agreed) / valid) : 0}%)`
const RERUN = (judge) => `run \`npm run evals -- --tag ${judge} --max-cost-usd 20\`, then \`node scripts/evals/calibration.mjs --record <aggregate-result.json>\``

/** The README's calibration rows, keyed by judge, each its cells. */
function recorded(readme) {
  const section = readme.slice(readme.indexOf(START), readme.indexOf(END))
  const rows = new Map()
  for (const line of section.split('\n')) {
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim())
    if (JUDGES.includes(cells[0])) rows.set(cells[0], cells)
  }
  return rows
}

/** Each judge under [root] whose README record is missing or was made for other text than it has now. */
export function recordedProblems(root) {
  const readme = existsSync(join(root, 'README.md')) ? readFileSync(join(root, 'README.md'), 'utf8') : ''
  if (!readme.includes(START) || !readme.includes(END)) return [`the README has no calibration section between ${START} and ${END}.`]
  const rows = recorded(readme)
  const problems = []
  for (const judge of JUDGES) {
    const row = rows.get(judge)
    if (!row) problems.push(`${judge} has no calibration recorded in the README: ${RERUN(judge)}.`)
    else if (row.at(-1) !== fingerprint(root, judge)) problems.push(`${judge} changed since its calibration was recorded: ${RERUN(judge)}.`)
  }
  return problems
}

/**
 * Writes the rates of the eval result [doc] into [root]'s README, for each judge whose whole
 * suite the run covered, keeping the other judges' rows. A judge the run covered in part stops
 * the record, naming the cases it lacks.
 */
export function recordRates(root, doc) {
  const cases = calibrationCases(root)
  const { judges, ablation } = calibrationRates(doc, cases)
  const path = join(root, 'README.md')
  const readme = existsSync(path) ? readFileSync(path, 'utf8') : ''
  if (!readme.includes(START) || !readme.includes(END)) throw new Error(`the README has no calibration section between ${START} and ${END}.`)
  if (doc.partial) throw new Error('the run stopped part way (its result is partial), so no rate in it covers a whole suite.')
  const rows = recorded(readme)
  const date = (doc.startedAt ?? new Date().toISOString()).slice(0, 10)
  let written = 0
  for (const judge of JUDGES) {
    const ran = judges[judge].cases
    if (!ran.length) continue
    const lacking = cases.filter((c) => c.judge === judge && !ran.includes(c.name)).map((c) => c.name)
    if (lacking.length) throw new Error(`${judge}: the run lacks ${lacking.join(', ')}; run the judge's whole suite with --tag ${judge}.`)
    const short = cases
      .filter((c) => c.judge === judge)
      .map((c) => {
        const docCase = doc.cases.find((d) => d.name === c.name)
        const asked = docCase.runsPerCase ?? runsAsked(c)
        const had = docCase.arms?.with?.length ?? 0
        return had < asked ? `${c.name} (${had} of ${asked} runs)` : null
      })
      .filter(Boolean)
    if (short.length) throw new Error(`${judge}: the run cut short ${short.join(', ')}; rerun with --tag ${judge} and a higher --max-cost-usd.`)
    const stale = staleness(root, doc, judge, cases)
    if (stale.length) throw new Error(`${judge}: the run does not measure its current text: ${stale.join('; ')}. ${RERUN(judge)}.`)
    if (judge === 'acceptance-ledger' && !(ablation.control.valid && ablation.stripped.valid))
      throw new Error(`acceptance-ledger: the boundary ablation has no valid run in an arm (whole ${percent(ablation.control)}, stripped ${percent(ablation.stripped)}), so it measured nothing.`)
    const { seeded, clean, cost } = judges[judge]
    rows.set(judge, [judge, percent(seeded), percent(clean), String(seeded.invalid + clean.invalid), `$${cost.toFixed(2)}`, date, fingerprint(root, judge)])
    if (judge === 'acceptance-ledger') rows.set('ablation', `Boundary ablation (${date}): the ledger caught the boundary case in ${percent(ablation.control)} runs with its text whole, and ${percent(ablation.stripped)} with its boundary rule stripped: ${ablation.drops ? 'a drop, so the suite can fail' : 'no drop, so this run does not show the suite can fail'}.`)
    written++
  }
  if (!written) throw new Error('the run holds no calibration case.')
  const ablationLine = rows.get('ablation') ?? recordedAblation(readme)
  const table = [
    '| judge | catch rate | clean-pass rate | invalid runs | cost per suite run | recorded | fingerprint |',
    '|---|---|---|---|---|---|---|',
    ...JUDGES.filter((judge) => Array.isArray(rows.get(judge))).map((judge) => `| ${rows.get(judge).join(' | ')} |`),
  ]
  const section = [START, ...table, ...(ablationLine ? ['', ablationLine] : []), END].join('\n')
  writeFileSync(path, readme.slice(0, readme.indexOf(START)) + section + readme.slice(readme.indexOf(END) + END.length))
}

/** The ablation sentence the README's calibration section already holds, if any. */
const recordedAblation = (readme) => readme.slice(readme.indexOf(START), readme.indexOf(END)).split('\n').find((line) => line.startsWith('Boundary ablation'))

/** The rates of [doc] as lines to print, per judge, the catch and clean-pass rates apart. */
function printed(root, doc) {
  const { judges, ablation } = calibrationRates(doc, calibrationCases(root))
  const lines = JUDGES.filter((judge) => judges[judge].cases.length).map((judge) => {
    const { seeded, clean, cost } = judges[judge]
    return `${judge.padEnd(18)} catch ${percent(seeded)}   clean-pass ${percent(clean)}   invalid ${seeded.invalid + clean.invalid}   $${cost.toFixed(2)}`
  })
  if (ablation.control.valid + ablation.stripped.valid) lines.push(`boundary ablation  whole ${percent(ablation.control)}   stripped ${percent(ablation.stripped)}   ${ablation.drops ? 'drops: the suite can fail' : 'NO DROP: the boundary case does not show the rule'}`)
  return lines
}

const SCRIPT = fileURLToPath(import.meta.url)
if (process.argv[1] === SCRIPT) {
  const args = process.argv.slice(2)
  const record = args.includes('--record')
  const file = args.find((arg) => arg !== '--record')
  const root = process.env.SKRYMER_AI_CALIBRATION_ROOT ?? join(dirname(SCRIPT), '..', '..')
  if (!file) {
    process.stderr.write('usage: calibration.mjs [--record] <aggregate-result.json>\n')
    process.exit(1)
  }
  try {
    const doc = JSON.parse(readFileSync(file, 'utf8'))
    process.stdout.write(`${printed(root, doc).join('\n')}\n`)
    if (record) {
      recordRates(root, doc)
      process.stdout.write('recorded in README.md\n')
    }
  } catch (error) {
    process.stderr.write(`calibration: ${error.message}\n`)
    process.exitCode = 1
  }
}

/**
 * Whether the regex grader [grader] (`{ pattern, flags, match }`) passes on [text], as `claude
 * plugin eval` reads one: `contains`, `not_contains` or `count:N`. The tests hold each ledger
 * case's graders to the table ledger-report.mjs parses.
 */
export function regexGrader({ pattern, flags = '', match = 'contains' }, text) {
  const found = text.match(new RegExp(pattern, flags.includes('g') ? flags : `${flags}g`))?.length ?? 0
  if (match === 'not_contains') return found === 0
  if (match.startsWith('count:')) return found === Number(match.slice(6))
  return found > 0
}
