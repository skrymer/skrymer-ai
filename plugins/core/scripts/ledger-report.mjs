/**
 * Reads an acceptance ledger's report from its transcript, for the red-proof recorder, which
 * proves each MET (test) row by its mutation, and the pack lint, which holds every such row to
 * a recorded red.
 *
 * The report is the ledger's last SubagentHandback. Its rows are Markdown table rows
 * `| id | criterion | verdict | evidence |`, where a verdict reading `MET (test: <name>)` names
 * the test that pins the criterion. Under a `Mutations` heading, each such row's mutation is a
 * fenced `json` block, `{ "id", "file", "find", "replace" }`, in the form red-proof takes it: the
 * text in the file exactly once, and the text that undoes the delivery. A block may hold one
 * object or an array of them.
 */

import { existsSync, readFileSync } from 'node:fs'
import { cells } from './pack-lint.mjs'

const HANDBACK = 'SubagentHandback'
/** A verdict cell naming its test; the name runs to the cell's last parenthesis, so it may hold its own. */
const MET_TEST = /^\**MET \(test: (.+)\)\**$/

/**
 * The report the transcript at [path] handed back last, or null when it holds none. A file that
 * is no transcript, with no line a JSON entry, is the report saved whole, for a run whose shell
 * can't read the transcripts, unless [saved] is false. Undefined when there is no file at [path].
 */
export function ledgerReport(path, { saved = true } = {}) {
  if (!existsSync(path)) return undefined
  const text = readFileSync(path, 'utf8')
  let [report, transcript] = [null, false]
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    // A transcript's every entry has a type; a mutation block in a saved report has none.
    if (typeof entry?.type === 'string') transcript = true
    const content = entry?.type === 'assistant' && Array.isArray(entry.message?.content) ? entry.message.content : []
    for (const block of content) if (block.type === 'tool_use' && block.name === HANDBACK) report = String(block.input?.message ?? '')
  }
  return transcript || !saved ? report : text.trim() ? text : null
}

/** The [report]'s MET (test) rows, each `{ id, test }`, in its order. */
export function testRows(report) {
  const rows = []
  for (const line of report.split('\n')) {
    if (!line.trim().startsWith('|')) continue
    const [id, , verdict] = cells(line)
    const met = MET_TEST.exec(verdict ?? '')
    if (met) rows.push({ id, test: met[1].trim() })
  }
  return rows
}

/**
 * The mutations under the [report]'s `Mutations` heading, as a Map from row id to
 * `{ file, find, replace }`, and the blocks that aren't JSON or lack a field, as `problems`.
 */
export function mutationsOf(report) {
  const mutations = new Map()
  const problems = []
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
      else mutations.set(mutation.id, { file: mutation.file, find: mutation.find, replace: mutation.replace })
    }
  }
  return { mutations, problems }
}
