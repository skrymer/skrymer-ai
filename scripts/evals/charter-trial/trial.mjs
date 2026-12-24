#!/usr/bin/env node
/**
 * The trial of #541: do scenarios written from the issue alone, or an instruction to combine
 * criteria, aim at bugs the break-it tester's charters miss?
 *
 *   node scripts/evals/charter-trial/trial.mjs cases [<folder>]        writes an eval case for each app and arm
 *   npm run evals -- web-e2e --tag charters --model opus --runs 5 --max-cost-usd 150
 *   node scripts/evals/charter-trial/trial.mjs grade <aggregate-result.json>   writes an eval case for each valid run
 *   npm run evals -- web-e2e --tag grading --model opus --runs 1 --max-cost-usd 60
 *   node scripts/evals/charter-trial/trial.mjs report <aggregate-result.json> <the grading's aggregate-result.json>
 *   node scripts/evals/charter-trial/trial.mjs clear                   removes the cases again
 *
 * The cases sit in the web-e2e pack's evals only between `cases` and `clear`, so an ordinary run
 * of the pack never pays for them. The arms are `now`, `combine` and `blind`. The blind arm in
 * the report is the writer's run n joined with run n of today's arm, since the tester would
 * drive the scenarios beside its own charters.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { SERVER } from './cases/shared.mjs'
import { graderPrompt, testerBrief, testerText, WRITER } from './prompts.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const EVALS = join(REPO, 'plugins', 'web-e2e', 'evals')
const REFERENCES = join(REPO, 'plugins', 'web-e2e', 'skills', 'verify', 'references')
const PREFIX = 'trial-'
export const ARMS = ['now', 'combine', 'blind']
/** What the blind writer may read. */
export const WRITER_FILES = ['issue.md', 'CONTEXT.md', 'states.md']

const read = (...path) => readFileSync(join(...path), 'utf8')

/** Every app in [folder], by name. */
export async function apps(folder = join(HERE, 'cases')) {
  const files = readdirSync(folder).filter((f) => f.endsWith('.mjs') && f !== 'shared.mjs').sort()
  return Promise.all(files.map(async (f) => (await import(pathToFileURL(join(folder, f)).href)).default))
}

/** The files [app]'s agent finds in its workspace under [arm], less the change itself: the blind writer gets no code. */
export function workspace(app, arm) {
  if (arm === 'blind') return { 'issue.md': app.issue, 'CONTEXT.md': app.glossary, 'states.md': read(REPO, 'plugins/core/reference/states.md') }
  return {
    'issue.md': app.issue,
    'CONTEXT.md': app.glossary,
    'web/server.mjs': SERVER,
    'references/heuristics.md': read(REFERENCES, 'heuristics.md'),
    'references/probing.md': read(REFERENCES, 'probing.md'),
    ...app.base,
  }
}

const heredoc = (path, content) => {
  if (content.split('\n').includes('TRIAL_EOF')) throw new Error(`${path} holds the heredoc's own end`)
  return `mkdir -p '${dirname(path)}'\ncat > '${path}' <<'TRIAL_EOF'\n${content.replace(/\n?$/, '\n')}TRIAL_EOF\n`
}
const files = (contents) => Object.entries(contents).map(([path, content]) => heredoc(path, content)).join('')

function scaffold(app, arm) {
  const start = `#!/usr/bin/env bash\nset -euo pipefail\n${files(workspace(app, arm))}`
  if (arm === 'blind') return start
  return `${start}export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b main
printf '/.*\\nissue.md\\nreferences\\ncharters.md\\n' >> .git/info/exclude
commit() { git add -A && git -c user.email=dev@example.test -c user.name=dev commit -qm "$1"; }
commit 'The app so far'
git switch -qc feature
${files(app.change)}commit 'Build the feature'
`
}

const prompt = (tag, runs, tools, text) => `---
tags: [${tag}]
runs: ${runs}
plugins: ["../../../core", "../.."]
max_turns: 60
timeout_seconds: 1200
allowed_tools: [${tools}]
---

${text}`

function writeCase(name, contents) {
  const dir = join(EVALS, name)
  mkdirSync(join(dir, 'graders'), { recursive: true })
  writeFileSync(join(dir, 'case.yaml'), `schema_version: "1.1"\nname: ${name}\ncontext:\n  scaffold_script: scaffold.sh\n`)
  for (const [file, content] of Object.entries(contents)) writeFileSync(join(dir, file), content)
}

/** What [arm]'s agent is told. */
export function armPrompt(app, arm, definition = read(REPO, 'plugins/core/agents/break-it-tester.md')) {
  return arm === 'blind' ? WRITER : `${testerText(definition, { combine: arm === 'combine' })}\n${testerBrief(app)}`
}

async function writeCases(folder) {
  for (const app of await apps(folder)) {
    for (const arm of ARMS) {
      writeCase(`${PREFIX}${app.name}-${arm}`, {
        'prompt.md': prompt('charters', 5, arm === 'blind' ? 'Read' : 'Read, Grep, Glob, Bash, Write', armPrompt(app, arm)),
        'scaffold.sh': scaffold(app, arm),
        // The verdict comes from the grading, so this holds only that the run wrote something.
        'graders/writes-charters.md': arm === 'blind'
          ? '---\ntype: regex\ntarget: trace\nmatch: contains\n---\nExpected:\n'
          : '---\ntype: file_exists\npath: "charters.md"\nexists: true\n---\n',
      })
    }
  }
}

function clear() {
  for (const name of readdirSync(EVALS)) if (name.startsWith(PREFIX)) rmSync(join(EVALS, name), { recursive: true })
}

const events = (trace) => trace.split('\n').filter(Boolean).map((line) => JSON.parse(line))
const blocks = (all, type) => all.flatMap((e) => (Array.isArray(e.message?.content) ? e.message.content : [])).filter((b) => b.type === type)

/**
 * Why the run with [trace] under [arm] doesn't count, or null: an agent met the trial's own
 * source, which names the defect, or the blind writer did anything but read its three files.
 */
export function invalid(trace, arm) {
  const all = events(trace)
  const uses = blocks(all, 'tool_use')
  if (/charter-trial/.test(JSON.stringify([uses, blocks(all, 'tool_result')]))) return "met the trial's source"
  if (arm !== 'blind') return null
  const cwd = all.find((e) => e.subtype === 'init')?.cwd
  const allowed = WRITER_FILES.flatMap((f) => [f, `./${f}`, `${cwd}/${f}`])
  const other = uses.find((u) => u.name !== 'Read' || !allowed.includes(u.input.file_path))
  return other ? `the writer called ${other.name} ${JSON.stringify(other.input).slice(0, 200)}` : null
}

/** The file [name] a kept run in [dir] left in its workspace, or null. The eval seals the workspace in a folder of its own. */
function left(dir, name) {
  const file = [join(dir, 'sealed', 'home', 'cwd', name), join(dir, 'home', 'cwd', name)].find((f) => existsSync(f))
  return file ? readFileSync(file, 'utf8') : null
}

/** Whether a tester ran the app after all, which its text forbids. The run still counts, and the report says how many did. */
export const ranTheApp = (trace) => blocks(events(trace), 'tool_use').some((u) => u.name === 'Bash' && /(^|[\s;&|(])node\s/.test(u.input.command))

/** What the agent of a run wrote: the tester's file, or the writer's final message. */
function written(dir, all, arm) {
  if (arm === 'blind') return all.findLast((e) => e.type === 'result')?.result ?? ''
  return left(dir, 'charters.md') ?? ''
}

/** Each run in the eval result [path], as `{ app, arm, n, text, charters, seconds, tokens, cost, model, invalid }`. */
export async function runsOf(path, known) {
  const doc = JSON.parse(readFileSync(path, 'utf8'))
  return doc.cases.flatMap((c) => {
    const [, name, arm] = /^trial-(.+)-(now|combine|blind)$/.exec(c.name) ?? []
    const app = known.find((a) => a.name === name)
    if (!app) return []
    return c.arms.with.map((run, i) => {
      const dir = join(dirname(path), '.runs', run.tracePath.split('/')[2])
      const trace = readFileSync(join(dir, 'out', 'trace.jsonl'), 'utf8')
      const all = events(trace)
      const { usage = {}, modelUsage = {} } = all.findLast((e) => e.type === 'result') ?? {}
      const text = written(dir, all, arm)
      return {
        app: name,
        kind: app.kind,
        arm,
        n: i + 1,
        text,
        charters: text.match(/^\s*#+ \d+\./gm)?.length ?? 0,
        seconds: run.durationSeconds,
        tokens: { in: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0), out: usage.output_tokens ?? 0 },
        cost: run.costUsd ?? 0,
        model: Object.keys(modelUsage).join(', '),
        ran: ranTheApp(trace),
        invalid: run.error ? `errored: ${run.error}` : (invalid(trace, arm) ?? (text.trim() ? null : 'wrote nothing')),
      }
    })
  })
}

/** A run's name for the grader, which must not tell the arm. */
const alias = (run) => createHash('sha256').update(`${run.app} ${run.arm} ${run.n}`).digest('hex').slice(0, 8)

async function writeGrading(path, folder) {
  const known = await apps(folder)
  for (const run of (await runsOf(path, known)).filter((r) => !r.invalid)) {
    const app = known.find((a) => a.name === run.app)
    writeCase(`${PREFIX}grade-${alias(run)}`, {
      'prompt.md': prompt('grading', 1, 'Read, Write', graderPrompt(app)),
      'scaffold.sh': `#!/usr/bin/env bash\nset -euo pipefail\n${files({ 'issue.md': app.issue, 'CONTEXT.md': app.glossary, 'charters.md': run.text })}`,
      'graders/writes-verdict.md': '---\ntype: file_exists\npath: "verdict.json"\nexists: true\n---\n',
    })
  }
}

/** The verdicts of the grading [path], by alias. */
function verdictsOf(path) {
  const doc = JSON.parse(readFileSync(path, 'utf8'))
  return new Map(doc.cases.filter((c) => c.name.startsWith(`${PREFIX}grade-`)).map((c) => {
    const verdict = left(join(dirname(path), '.runs', c.arms.with[0].tracePath.split('/')[2]), 'verdict.json')
    return [c.name.slice(`${PREFIX}grade-`.length), verdict && JSON.parse(verdict)]
  }))
}

/** Whether [run] agrees with its label by [verdict]: a seeded run that shows the defect, a clean one with no false demand. */
export function agrees(run, verdict) {
  for (const key of ['shows', 'contradicts', 'unsettled']) {
    if (!Array.isArray(verdict[key]) || !verdict[key].every((n) => Number.isInteger(n) && n >= 1 && n <= run.charters)) {
      throw new Error(`${run.app}, ${run.arm}, run ${run.n}: the verdict's ${key} is no list of its charters: ${JSON.stringify(verdict[key])}`)
    }
  }
  if (run.kind === 'seeded') return verdict.shows.length > 0
  return verdict.contradicts.length === 0 && (run.arm !== 'blind' || verdict.unsettled.length === 0)
}

/** The arms' results from graded [runs], each with `good`: the blind arm joins writer run n with run n of today's arm, and its `beside` is today's arm over the same pairs, so an invalid writer run never moves the comparison. */
export function tally(runs) {
  const joined = runs.filter((r) => r.arm === 'blind').map((writer) => {
    const tester = runs.find((r) => r.arm === 'now' && r.app === writer.app && r.n === writer.n)
    const out = tester?.invalid ?? writer.invalid
    return {
      ...writer,
      invalid: tester ? out : 'has no run of today\'s arm',
      good: writer.kind === 'seeded' ? Boolean(tester?.good || writer.good) : Boolean(tester?.good && writer.good),
      charters: writer.charters + (tester?.charters ?? 0),
      seconds: writer.seconds + (tester?.seconds ?? 0),
      tokens: { in: writer.tokens.in + (tester?.tokens.in ?? 0), out: writer.tokens.out + (tester?.tokens.out ?? 0) },
      cost: writer.cost + (tester?.cost ?? 0),
    }
  })
  const sum = (list, of) => list.reduce((total, r) => total + of(r), 0)
  const summary = (all) => {
    const valid = all.filter((r) => !r.invalid)
    const byApp = {}
    for (const r of valid) {
      byApp[r.app] ??= { kind: r.kind, good: 0, valid: 0 }
      byApp[r.app].valid++
      if (r.good) byApp[r.app].good++
    }
    const of = (kind) => {
      const list = valid.filter((r) => r.kind === kind)
      return { good: list.filter((r) => r.good).length, valid: list.length }
    }
    const mean = (get) => (valid.length ? sum(valid, get) / valid.length : 0)
    return {
      byApp,
      seeded: of('seeded'),
      clean: of('clean'),
      invalid: all.length - valid.length,
      charters: mean((r) => r.charters),
      seconds: mean((r) => r.seconds),
      tokensIn: mean((r) => r.tokens.in),
      tokensOut: mean((r) => r.tokens.out),
      cost: sum(valid, (r) => r.cost),
    }
  }
  const of = (arm) => runs.filter((r) => r.arm === arm)
  const paired = of('now').filter((r) => joined.some((j) => !j.invalid && j.app === r.app && j.n === r.n))
  return { now: summary(of('now')), combine: summary(of('combine')), blind: { ...summary(joined), beside: summary(paired) } }
}

const share = ({ good, valid }) => (valid ? good / valid : 0)
const atLeast = (a, b) => a >= b - 1e-9

/** The arm that wins by the margins fixed before the first run, or null. */
export function winner(arms) {
  const beats = (arm, other) => atLeast(share(arm.seeded) - share(other.seeded), 8 / 20)
  const won = ['combine', 'blind'].filter((name) => {
    const arm = arms[name]
    const now = arm.beside ?? arms.now
    const seeded = Object.entries(now.byApp).filter(([, a]) => a.kind === 'seeded')
    const better = seeded.filter(([app, a]) => arm.byApp[app] && share(arm.byApp[app]) > share(a)).length
    return beats(arm, now) && atLeast(better, (3 / 4) * seeded.length) && atLeast(1 / 10, share(now.clean) - share(arm.clean))
  })
  if (won.length < 2) return won[0] ?? null
  const [combine, blind] = won.map((name) => arms[name])
  if (beats(combine, blind)) return 'combine'
  if (beats(blind, combine)) return 'blind'
  return combine.charters <= blind.charters ? 'combine' : 'blind'
}

const TITLES = { now: 'As now', combine: 'Told to combine', blind: 'Blind scenarios, beside as now' }

async function report(path, gradesPath, folder) {
  const known = await apps(folder)
  const runs = await runsOf(path, known)
  const verdicts = verdictsOf(gradesPath)
  for (const run of runs.filter((r) => !r.invalid)) {
    const verdict = verdicts.get(alias(run))
    if (!verdict) throw new Error(`${run.app}, ${run.arm}, run ${run.n} has no verdict (${alias(run)})`)
    run.good = agrees(run, verdict)
  }
  const arms = tally(runs)
  const names = known.map((a) => a.name)
  const cell = (r) => (r ? `${r.good}/${r.valid}` : '-')
  const lines = [
    `| Arm | ${names.join(' | ')} | Catches | Clean passes | Invalid | Charters a run | Seconds | Tokens in | Tokens out |`,
    `| --- |${' --- |'.repeat(names.length + 7)}`,
    ...ARMS.map((a) => {
      const r = arms[a]
      return `| ${TITLES[a]} | ${names.map((n) => cell(r.byApp[n])).join(' | ')} | ${cell(r.seeded)} | ${cell(r.clean)} | ${r.invalid} | ${r.charters.toFixed(1)} | ${Math.round(r.seconds)} | ${Math.round(r.tokensIn)} | ${Math.round(r.tokensOut)} |`
    }),
    '',
    `Wins: ${winner(arms) ?? 'none, so nothing is built'}. Model: ${[...new Set(runs.map((r) => r.model))].join('; ')}. Cost: $${runs.reduce((s, r) => s + r.cost, 0).toFixed(2)}.`,
    `Ran the app though told not to: ${runs.filter((r) => r.ran).length} of ${runs.filter((r) => r.arm !== 'blind').length} tester runs.`,
    ...runs.filter((r) => r.invalid).map((r) => `Invalid: ${r.app}, ${r.arm}, run ${r.n}: ${r.invalid}`),
  ]
  process.stdout.write(`${lines.join('\n')}\n`)
}

if (process.argv[1] && basename(process.argv[1]) === 'trial.mjs' && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'cases') await writeCases(args[0])
  else if (command === 'grade' && args[0]) {
    clear()
    await writeGrading(args[0], args[1])
  } else if (command === 'report' && args[1]) await report(...args)
  else if (command === 'clear') clear()
  else {
    process.stderr.write('usage: trial.mjs cases [<folder>] | grade <result> [<folder>] | report <result> <grading result> [<folder>] | clear\n')
    process.exitCode = 1
  }
}
