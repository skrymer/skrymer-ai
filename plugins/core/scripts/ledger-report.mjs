/**
 * Reads an acceptance ledger's report from its transcript, for the red-proof recorder, which
 * proves each MET (test) row by its mutation, and the pack lint, which holds every such row to
 * a recorded red.
 *
 * The report is the ledger's last SubagentHandback. Its rows are Markdown table rows
 * `| id | criterion | verdict | evidence |`, where a verdict reading `MET (test: <name>)` names
 * the test that pins the criterion. Under a `Mutations` heading, each such row's mutation is a
 * fenced `json` block, `{ "id", "file", "find", "replace" }`: the file's path from the repo's top,
 * as the diff names it, text on one line of it there exactly once, and the text that undoes the
 * delivery. A block may hold one object or an array of them.
 *
 * What the report gets wrong is a fault, the ledger's to correct by a re-run, never a pass: a
 * verdict that reads like MET but is none of the ledger's MET forms, so no proof would see it; an
 * id two rows share; a criterion with a row of its own beside the rows it is split in, so one of them
 * judges a part twice or the whole on a part; a Mutations block that won't read; and a mutation for no MET (test) row.
 */

import { existsSync, readFileSync } from 'node:fs'
import { cells } from './markdown-table.mjs'
import { HANDBACK, readEntries, toolUses } from './transcript-entries.mjs'

/** A verdict cell naming its test; the name runs to the cell's last parenthesis, so it may hold its own. */
const MET_TEST = /^\**MET \(test: (.+)\)\**$/
/** The ledger's MET forms, exactly as its agent text writes them. */
const MET_FORM = /^\**MET \((?:test|probe|unpinned): .+\)\**$/
/** A verdict cell as a ledger row has one: a MET of any spelling, or one of the other verdicts. */
const VERDICT = /^\W*(?:met|partial|missing|unsound)\b/i
const MET_LIKE = /^\W*met\b/i

/**
 * The report the transcript at [path] handed back last, or null when it holds none. A file that
 * is no transcript, with no line a typed JSON entry, is the report saved whole, for a run whose
 * shell can't read the transcripts, unless [saved] is false, its markup escapes (`&gt;`) read as
 * the text they stand for. Undefined when there is no file at [path].
 */
export function ledgerReport(path, { saved = true } = {}) {
  if (!existsSync(path)) return undefined
  // A transcript's every entry has a type; a mutation block in a saved report has none.
  const entries = readEntries(path).filter((entry) => typeof entry?.type === 'string')
  const handback = entries.flatMap(toolUses).filter((block) => block.name === HANDBACK).at(-1)
  if (entries.length || !saved) return handback ? String(handback.input?.message ?? '') : null
  // The Agent call's result arrives with its markup escaped, so a report saved from it reads `&gt;` for `>`.
  const text = readFileSync(path, 'utf8').replace(/&(lt|gt|quot|apos|amp);/g, (_, entity) => MARKUP[entity])
  return text.trim() ? text : null
}

const MARKUP = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }

/** Every row of the [report] that gives a verdict, each `{ id, words, verdict, evidence }`, `words` being those it quotes of its criterion, in its order. */
export function verdictsOf(report) {
  const verdicts = []
  for (const line of report.split('\n')) {
    if (!line.trim().startsWith('|')) continue
    const [id, words, verdict = '', evidence = ''] = cells(line)
    if (VERDICT.test(verdict)) verdicts.push({ id, words, verdict, evidence })
  }
  return verdicts
}

/** The criterion a row judges, by its [id]: `AC-2` for `AC-2` and for `AC-2.a`, one of the behaviours it is split in. */
export const criterionOf = (id) => id.replace(/\.[a-z]$/, '')

/** The ids the [report] gives a verdict on, whatever it is. */
export const verdictIds = (report) => verdictsOf(report).map(({ id }) => id)

/**
 * The [report]'s MET (test) rows, each `{ id, test }`, in its order, and its `faults`, each
 * `{ id, message }`: a MET verdict in none of the ledger's forms, every row of an id two rows
 * share, and a criterion's own row (`AC-2`) beside its split ones (`AC-2.a`). None of them is among
 * the rows.
 */
export function testRows(report) {
  const verdicts = verdictsOf(report)
  const counts = new Map()
  for (const { id } of verdicts) counts.set(id, (counts.get(id) ?? 0) + 1)
  const rows = []
  const faults = []
  for (const { id, verdict } of verdicts) {
    if (counts.get(id) > 1) faults.push({ id, message: `${counts.get(id)} rows share the id ${id}; ids run on across every issue, never restarting.` })
    else if (verdicts.some((other) => other.id !== id && criterionOf(other.id) === id)) faults.push({ id, message: `${id} has a row of its own beside the rows it is split in; a split criterion has only those, such as ${id}.a and ${id}.b.` })
    else if (MET_LIKE.test(verdict) && !MET_FORM.test(verdict)) faults.push({ id, message: `the verdict "${verdict}" is none of the ledger's forms, MET (test: <name>), MET (probe: <value>) or MET (unpinned: <file:line>).` })
    else {
      const met = MET_TEST.exec(verdict)
      if (met) rows.push({ id, test: met[1].trim() })
    }
  }
  return { rows, faults }
}

/**
 * The mutations under the [report]'s `Mutations` heading, as a Map from row id to
 * `{ file, find, replace }`, and the blocks that aren't JSON, lack a field or repeat an id, as
 * `problems`.
 */
export function mutationsOf(report) {
  const mutations = new Map()
  const problems = []
  const twice = new Set()
  const start = report.search(/^#{1,6}\s+Mutations\s*$/m)
  if (start === -1) return { mutations, problems }
  for (const [, body] of report.slice(start).matchAll(/^```json[ \t]*\n([\s\S]*?)^```/gm)) {
    let parsed
    try {
      parsed = JSON.parse(body)
    } catch (error) {
      problems.push(`a Mutations block is not JSON (${error.message}).`)
      continue
    }
    for (const mutation of [parsed].flat()) {
      const fields = ['id', 'file', 'find', 'replace']
      if (!fields.every((field) => typeof mutation?.[field] === 'string')) problems.push(`a mutation lacks one of ${fields.join(', ')} as text: ${JSON.stringify(mutation)}.`)
      else if (mutations.has(mutation.id) || twice.has(mutation.id)) twice.add(mutation.id)
      else mutations.set(mutation.id, { file: mutation.file, find: mutation.find, replace: mutation.replace })
    }
  }
  // A row with two mutations has neither: which one the ledger meant is its to say.
  for (const id of twice) {
    mutations.delete(id)
    problems.push(`two mutations name ${id}.`)
  }
  return { mutations, problems }
}
