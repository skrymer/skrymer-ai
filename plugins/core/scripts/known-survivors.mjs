#!/usr/bin/env node
/**
 * Keeps the verdicts on surviving mutants that outlive a sign-off, so a later sweep's triager is
 * given them rather than judging the same mutant again (ADR 0065).
 *
 *   node known-survivors.mjs standing <survivors file>   drops the rows of its stack that no longer stand, and prints the file's path, or `none`
 *   node known-survivors.mjs add <pack.md>               adds the verdicts the sign-off's pack ends with
 *
 * Each stack root has one file, `docs/known-survivors/<root>.md` in the project's own `docs/`,
 * committed with the change (`fileOf` names it). It isn't under the root, since the sign-off counts
 * every file there as code, and a row dropped or added would make its walk and its build check stale.
 * Its rows are `| file | mutator → replacement | mutated text | verdict | evidence | commit |`, the
 * commit being the one the sweep ran at. A row is keyed by its file, its mutation and its mutated text
 * (mutated-text.mjs), never by its line. So a verdict stands while that text is in the file exactly
 * once, wherever it moved; text that changed, is gone, or is there twice, where there is no telling
 * which was judged, retires it. The rows are sorted by that key, so two branches that each add one
 * merge unless the rows are adjacent. Whatever else the file holds is left as it is.
 *
 * `add` reads each mutant triager's rows of the pack, in the order of its survivors file, with the
 * texts the sweep kept beside that file. Each row's finding names its survivor's `file:line`, or `add`
 * stops, as two rows out of order would swap their verdicts. A cell that starts with a verdict that
 * needs no test (`Equivalent: <evidence>`) is a row. A gap, fixed or decided, takes an earlier row for
 * that mutant out. A cell that says its verdict was `standing` leaves the file's row as it is, and adds none.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONFIG_PATH, escapeRegex, loadConfig } from './config.mjs'
import { cells, RESOLUTIONS, Stop, tableUnder } from './pack-lint.mjs'
import { timesIn } from './mutated-text.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const PLUGIN_ROOT = join(dirname(SCRIPT), '..')
const USAGE = 'usage: known-survivors.mjs standing <survivors file>, or known-survivors.mjs add <pack.md>'
const COLUMNS = ['file', 'mutator → replacement', 'mutated text', 'verdict', 'evidence', 'commit']
const INTRO = `# Known survivors

Mutants no test kills, each with the verdict that says why none has to. core's sign-off writes this
file. A row stands while its mutated text is unchanged, and the triager reads it at the next sweep.
`

/** The verdicts that need no test, as the mutant triager names them, each with how a cell may spell it. */
const NEEDS_NO_TEST = [
  ['equivalent', /^equivalent\b/i],
  ['false survivor', /^false[ -]survivor\b/i],
  ['killed by an out-of-scope layer', /^killed by an? out[ -]of[ -]scope layer\b/i],
  ['presentation only', /^presentation[ -]only\b/i],
]
/** How a cell starts that keeps an earlier verdict, and what may stand between its words. */
const STANDING = /^standing\b(?: verdict\b)?/i
const BETWEEN = /^[\s*:.,—–-]+/
/** A cell of a mutant that is a gap, closed or not, so no verdict on it stands. */
const GAP = /^\**(?:FIXED|DECIDED|DEFERRED|RULED|CLAIM|Real[ -]gap|UNSURE)\b/i

async function main([command, given, ...rest], projectDir) {
  if (!['standing', 'add'].includes(command) || given === undefined || rest.length) throw new Stop(USAGE)
  return command === 'standing' ? standing(given, projectDir) : add(given, await rootsOf(projectDir), projectDir)
}

/** The roots of the project's stacks with a mutation engine. */
async function rootsOf(projectDir) {
  const { config, errors } = await loadConfig(projectDir, PLUGIN_ROOT)
  if (errors) throw new Stop(`the project config has errors:\n${errors.map((error) => `  ${error}`).join('\n')}`)
  return [...new Set((config?.mutation ?? []).map(({ root }) => root))]
}

function standing(survivors, projectDir) {
  const { mutants } = sweepAt(resolve(projectDir, survivors))
  // From another folder every file is missing, and `none` would lose the verdicts unseen. In the project they may all be gone.
  if (mutants.length && !existsSync(join(projectDir, CONFIG_PATH)) && !mutants.some(({ file }) => existsSync(join(projectDir, file)))) throw new Stop(`${mutants[0].file}, which ${survivors} names, isn't under ${projectDir}. Run this from the project root.`)
  // A sweep is one stack's, so its first survivor's nearest known survivors file is that stack's.
  const root = mutants.length ? rootAbove(mutants[0].file, projectDir) : undefined
  const file = root === undefined ? null : known(projectDir, root)
  process.stdout.write(`${file?.save() ? file.path : 'none'}\n`)
}

/** The nearest folder above [file], '' for the project's top, that has a known survivors file, if any does. */
function rootAbove(file, projectDir) {
  const parts = file.split('/').slice(0, -1)
  return parts.map((_, at) => parts.slice(0, parts.length - at).join('/')).concat('').find((root) => existsSync(join(projectDir, fileOf(root))))
}

function add(pack, roots, projectDir) {
  if (!existsSync(resolve(projectDir, pack))) throw new Stop(`no pack at ${pack}.`)
  const markdown = readFileSync(resolve(projectDir, pack), 'utf8')
  const resolutions = tableUnder(markdown, 'Resolutions', RESOLUTIONS)
  const files = new Map()
  const notes = []
  let failed = false
  for (const { agent, findings } of tableUnder(markdown, 'Sources', ['agent', 'transcript', 'findings'])) {
    const survivors = /^survivors\s+(\S+)$/.exec(findings)?.[1]
    if (!survivors) continue
    const { mutants, commit } = sweepAt(resolve(projectDir, survivors))
    const mine = resolutions.filter((row) => row.agent === agent)
    if (mine.length !== mutants.length) throw new Stop(`${survivors} has ${mutants.length} survivors and the pack rows ${mine.length} for ${agent}. Lint the pack first.`)
    for (const [at, { where }] of mutants.entries()) if (!names(mine[at].finding, where)) throw new Stop(`${mine[at].id}: its finding doesn't name ${where}, the survivor at its place in ${survivors}, so its verdict may be another's. Put ${agent}'s rows in that file's order, each finding naming its file:line.`)
    for (const [at, { file, mutation, text }] of mutants.entries()) {
      const { id, resolution } = mine[at]
      const { verdict, evidence, standing: stands } = verdictIn(resolution)
      if (!verdict && !stands && !GAP.test(resolution)) {
        failed = true
        notes.push(`${id}: the cell starts with none of the verdicts, so it can't be kept or let go. Start it with the triager's: Equivalent, False survivor, Killed by an out-of-scope layer, Presentation only or Real gap, then a colon and the evidence.`)
        continue
      }
      if (typeof text !== 'string') {
        if (verdict || stands) notes.push(`${id}: not kept, since ${basename(textsOf(survivors))} holds no mutated text for it. A later sweep's triager judges it again.`)
        continue
      }
      // The deepest root holding the file, as a root inside another has a file of its own.
      const root = roots.filter((each) => !each || file.startsWith(`${each}/`)).sort((a, b) => b.length - a.length)[0]
      if (root === undefined) throw new Stop(`${file} is under no stack with a mutation engine.`)
      if (!files.has(root)) files.set(root, known(projectDir, root))
      const kept = files.get(root)
      const row = { file, mutation, text }
      if (stands) {
        // A person overturns a verdict by deleting its row, so one that is gone isn't put back.
        if (!kept.has(row)) notes.push(`${id}: not kept, since ${kept.path} no longer holds the verdict it says was standing. A later sweep's triager judges it again.`)
      } else if (!verdict) kept.remove(row)
      else {
        const times = timesOf(projectDir, row)
        if (times === 1) kept.put({ ...row, verdict, evidence, commit })
        else notes.push(`${id}: not kept, since "${text}" is in ${file} ${times} times and only text that is there once can be told apart.`)
      }
    }
  }
  for (const note of notes) process.stdout.write(`${note}\n`)
  if (failed) process.exitCode = 1
  const written = [...files.values()].map((file) => ({ file, rows: file.save() })).filter(({ file }) => existsSync(join(projectDir, file.path)))
  for (const { file, rows } of written) process.stdout.write(`known survivors: ${rows} standing in ${file.path}, ${file.added()} added.\n`)
  if (!written.length) process.stdout.write('known survivors: none to keep.\n')
}

/** Whether the [finding] names the survivor at [where], its `file:line`, and not line 12 for line 1. */
const names = (finding, where) => new RegExp(`(?<![\\w./-])${escapeRegex(where)}(?!\\d)`).test(finding.replaceAll('\\|', '|'))

/** What a pack's [cell] says of a survivor: the `verdict` that needs no test, if it starts with one, its `evidence`, and whether it was `standing`. */
function verdictIn(cell) {
  const after = (text, pattern) => text.replace(pattern, '').replace(BETWEEN, '')
  const said = cell.replace(BETWEEN, '')
  const first = STANDING.test(said)
  const rest = first ? after(said, STANDING) : said
  const [verdict, spelt] = NEEDS_NO_TEST.find(([, pattern]) => pattern.test(rest)) ?? []
  const evidence = verdict ? after(rest, spelt) : rest
  return { verdict, evidence, standing: first || (verdict !== undefined && STANDING.test(evidence)) }
}

const textsOf = (survivors) => survivors.replace(/\.survivors\.tsv$/, '.mutated.json')

/** The mutants of the survivors file at [path], each `{ where, file, mutation, text }`, and the commit their sweep ran at. */
function sweepAt(path) {
  if (!existsSync(path)) throw new Stop(`no survivors file at ${path}.`)
  const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '')
  const texts = JSON.parse(read(textsOf(path)).trim() || '[]')
  const mutants = read(path).split('\n').filter(Boolean).map((line, at) => {
    const [where, mutation] = line.split('\t')
    return { where, file: where.replace(/:\d+$/, ''), mutation, text: texts[at] }
  })
  return { mutants, commit: /^HEAD: ([0-9a-f]{12})/m.exec(read(path.replace(/\.survivors\.tsv$/, '.log')))?.[1] ?? 'unknown' }
}

/** How many places in the row's file hold its mutated text now. */
const timesOf = (projectDir, { file, text }) => (existsSync(join(projectDir, file)) ? timesIn(readFileSync(join(projectDir, file), 'utf8'), text) : 0)

/**
 * The known survivors file of the stack at [root], from the project. The name is the root's path with each `/` as `__`
 * and each `_` as `_-`, so no two roots share one (`apps/web` is `apps__web.md`), and `_.md` for the project's top.
 */
const fileOf = (root) => join('docs', 'known-survivors', `${root ? root.replaceAll('_', '_-').replaceAll('/', '__') : '_'}.md`)

/** The known survivors file of the stack at [root], the rows that no longer stand left out; `save` writes it and gives how many stand. */
function known(projectDir, root) {
  const path = fileOf(root)
  const at = join(projectDir, path)
  const before = existsSync(at) ? readFileSync(at, 'utf8') : null
  const lines = (before ?? `${INTRO}\n${row(COLUMNS)}\n|${COLUMNS.map(() => ' --- |').join('')}\n`).replace(/\n$/, '').split('\n')
  // Past a marker the rows would read as text, and be left out of what stands.
  if (lines.some((line) => /^(?:<{7}|={7}|>{7})(?: |$)/.test(line))) throw new Stop(`${path} holds a merge conflict. Keep the rows of both sides, take the marker lines out, and run this again, which sorts them.`)
  const head = lines.findIndex((line) => line.trim().startsWith('|') && cells(line).join('|') === COLUMNS.join('|'))
  if (head === -1) throw new Stop(`${path} has no table: ${row(COLUMNS)}. Put it back, or delete the file.`)
  let end = head + 2
  while (end < lines.length && lines[end].trim().startsWith('|')) end++
  const rows = new Map()
  let added = 0
  for (const line of lines.slice(head + 2, end)) {
    const [file, mutation, text] = cells(line).map((cell) => cell.replaceAll('\\|', '|'))
    const mutant = { file, mutation: uncode(mutation), text: uncode(text) }
    if (timesOf(projectDir, mutant) === 1) rows.set(keyOf(mutant), line)
  }
  return {
    path,
    added: () => added,
    has: (mutant) => rows.has(keyOf(mutant)),
    remove: (mutant) => rows.delete(keyOf(mutant)),
    put({ file, mutation, text, verdict, evidence, commit }) {
      const key = keyOf({ file, mutation, text })
      if (!rows.has(key)) added++
      // The evidence comes from a table's cell, its pipes escaped already.
      rows.set(key, row([file, code(mutation), code(text)].map((cell) => cell.replaceAll('|', '\\|')).concat(verdict, evidence, commit)))
    },
    save() {
      const sorted = [...rows.keys()].sort().map((key) => rows.get(key))
      const after = `${[...lines.slice(0, head + 2), ...sorted, ...lines.slice(end)].join('\n')}\n`
      if (after !== before && (before !== null || rows.size)) {
        mkdirSync(dirname(at), { recursive: true })
        writeFileSync(at, after)
      }
      return rows.size
    },
  }
}

const keyOf = ({ file, mutation, text }) => [file, text, mutation].join('\t')
const row = (columns) => `| ${columns.join(' | ')} |`

/** [text] as a Markdown code span, which a formatter leaves alone, in more backticks than it holds in a row. */
function code(text) {
  const fence = '`'.repeat(Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length)) + 1)
  const pad = text.includes('`') ? ' ' : ''
  return `${fence}${pad}${text}${pad}${fence}`
}
/** The text of the code span [cell], as `code` writes it. */
const uncode = (cell = '') => /^(`+)( ?)([\s\S]*)\2\1$/.exec(cell)?.[3] ?? cell

if (process.argv[1] === SCRIPT) {
  main(process.argv.slice(2), process.cwd()).catch((error) => {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `known-survivors failed: ${error.stack}\n`)
    process.exitCode = 1
  })
}
