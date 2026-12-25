/**
 * Reads the verdicts of a resolutions pass from its transcript, for the pack lint, which lets no row it rejected
 * close on the author's word.
 *
 * A verdict is a table row of a hand-back, `| <id> | UPHELD or REJECTED | <why> |`, with whatever follows the
 * verdict in its cell. The agent writes one id a row. A transcript from before it did may name several, and is read
 * too: a list (`CR-1, CR-2.b`), a range (`MF7-1..42`), and ids short of what the one before gave (`MT-F3, F48`,
 * `DR-1.a/b`). A Ledger row is named by its ledger and its id, `acceptance-ledger AC-2`.
 */

import { existsSync } from 'node:fs'
import { cells } from './markdown-table.mjs'
import { HANDBACK, readEntries, toolUses } from './transcript-entries.mjs'

/** A verdict cell. One that upholds in another form than the bare word, `NOT UPHELD` or `Partially upheld`, upholds nothing. */
const VERDICT = /^\W*(?:(not|part(?:ial)?ly)\s+)?(upheld|reject(?:ed)?)\b/i
const SEPARATOR = /\s*(?:[,;/&]|\band\b)\s*/
const RANGE = /^(.+?)\s*(?:\.{2,}|…|–|\bto\b)\s*(.+)$/
/** The most ids one range names: a wider one is no range of rows. */
const WIDEST = 5000

/**
 * Every verdict the pass whose transcript is at [path] gave, in order, each `{ id, upheld, at }`, of each of its
 * hand-backs, since one sent on to judge another row hands back again. Null when it holds no hand-back, and undefined when there is no file.
 */
export function verdictsIn(path) {
  if (!existsSync(path)) return undefined
  const reports = readEntries(path).flatMap((entry) => toolUses(entry).filter(({ name }) => name === HANDBACK).map(({ input }) => ({ at: Date.parse(entry.timestamp), text: String(input?.message ?? '') })))
  if (!reports.length) return null
  return reports.flatMap(({ at, text }) =>
    text.split('\n').filter((line) => line.trim().startsWith('|')).flatMap((line) => {
      const [named, verdict = ''] = cells(line)
      const [, short, word] = VERDICT.exec(verdict) ?? []
      return word ? idsOf(named).map((id) => ({ id, upheld: !short && word.toUpperCase() === 'UPHELD', at })) : []
    })
  )
}

/** The row ids a verdict's id [cell] names, each whole. */
function idsOf(cell) {
  const ids = []
  const plain = cell.replaceAll(/[*`]|\([^)]*\)/g, '').replaceAll('\u2011', '-').trim()
  for (const named of plain.split(SEPARATOR).filter((each) => /\w/.test(each))) {
    const [, from, to] = RANGE.exec(named) ?? []
    const between = from && rangeOf(whole(from, ids.at(-1)), to)
    ids.push(...(between || [whole(named, ids.at(-1))]))
  }
  return ids
}

/** [id] with what it leaves out of [before], the id ahead of it: `F48` after `MT-F3` is `MT-F48`, and `b` after `DR-1.a` is `DR-1.b`. */
function whole(id, before = '') {
  const [, stem] = /^(.*\.)[a-z]$/.exec(before) ?? []
  if (stem && /^\.?[a-z]$/.test(id)) return stem + id.at(-1)
  const [, lead, numbers] = /^(\D*)(\d[\d-]*)$/.exec(id) ?? []
  if (numbers === undefined) return id
  // As many trailing numbers as the short id has, after the same letters, where a word of the id ahead begins.
  const groups = numbers.split('-').length
  const [, head] = new RegExp(`^(.*?)${escaped(lead)}\\d+(?:-\\d+){${groups - 1}}(?:\\.[a-z])?$`).exec(before) ?? []
  return head && !(lead && /[A-Za-z\d]$/.test(head)) ? head + id : id
}

const escaped = (text) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Every id from [from] to [to], whose own lead may be left out, or null when they are the ends of no range. */
function rangeOf(from, to) {
  const [, stem, first] = /^(.*\.)([a-z])$/.exec(from) ?? []
  const last = /(?:^|\.)([a-z])$/.exec(to)?.[1]
  if (stem && last >= first) return Array.from({ length: last.charCodeAt(0) - first.charCodeAt(0) + 1 }, (_, i) => stem + String.fromCharCode(first.charCodeAt(0) + i))
  const [, head, low] = /^(.*?)(\d+)$/.exec(from) ?? []
  const [, lead, high] = /^(.*?)(\d+)$/.exec(to) ?? []
  const length = Number(high) - Number(low) + 1
  if (low === undefined || high === undefined || !head.endsWith(lead) || !(length > 0 && length <= WIDEST)) return null
  // A number written with a leading zero keeps its width.
  return Array.from({ length }, (_, i) => head + String(Number(low) + i).padStart(low.startsWith('0') ? low.length : 0, '0'))
}

/** Whether a verdict on [given] is one on the row [id]: the row itself, a part it was split into, or a Ledger row named without its ledger or by its ledger alone. */
const covers = (given, id) => id === given || (id.startsWith(given) && /^[. ]/.test(id.slice(given.length))) || id.endsWith(` ${given}`)

/** The [rows], each `{ id }`, that no verdict among [verdicts] is on, such as one added after the last pass. */
export const withoutVerdict = (verdicts, rows) => rows.filter(({ id }) => !verdicts.some((verdict) => covers(verdict.id, id))).map(({ id }) => id)

/**
 * The rejections among [verdicts], oldest first, that none after them took back, held to the pack's [rows], each
 * `{ id, answered }`, answered being true of a Ledger row a later ledger replaced: `open`, the rows whose latest verdict
 * rejects them, and `lost`, the rejected ids that are no row's.
 */
export function openRejections(verdicts, rows) {
  const isRejected = (id) => verdicts.findLast((verdict) => covers(verdict.id, id))?.upheld === false
  const rejected = [...new Set(verdicts.filter(({ upheld }) => !upheld).map(({ id }) => id))]
  return {
    open: rows.filter(({ id, answered }) => !answered && isRejected(id)).map(({ id }) => id),
    lost: rejected.filter((id) => !rows.some((row) => covers(id, row.id)) && isRejected(id)),
  }
}
