#!/usr/bin/env node
/**
 * Reports a project's sign-off rework across every issue its hooks recorded, so a pattern one retro
 * sees can be told from noise (ADR 0051).
 *
 *   node rework.mjs
 *
 * It reads each issue with a session ledger or a workflow event log in the repo's common git dir
 * (`skrymer-ai/sessions/<issue>.tsv`, `skrymer-ai/events/<issue>.jsonl`) and prints, per issue and
 * in total: how many times the sign-off was entered and re-entered; the active time before the
 * sign-off, in it, in rework after leaving it and in the sign-off re-entered, as `transcript.mjs run
 * --issue` splits it, with rework and re-entered as a share of the time before; and the findings
 * the pack lint logged, by outcome, sent back meaning fixed, refactored or restored, and other a
 * dismissal or a change no red pins. Each sign-off
 * runs from a `sign-off-plan` event to the next, and its last `findings` event holds its pack. Then
 * a table of findings by gate, class and step, and each class recorded in more than one issue. An
 * issue with no ledger has its time unavailable, with why, and still counts its findings.
 */

import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { eventsFile, EVENTS_DIR, readEvents } from './events.mjs'
import { LEDGER_DIR } from './session-ledger.mjs'
import { duration, phaseSplit, roundOf } from './transcript.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const SENT_BACK = ['fixed', 'refactored', 'restored']
const KEPT = ['justified', 'claim', 'other']

function main(projectDir) {
  const common = resolve(projectDir, git(projectDir, 'rev-parse', '--git-common-dir'))
  const issues = recorded(common)
  if (!issues.length) return `--- rework across 0 issues\nnothing recorded: no session ledger or event log under ${join(common, 'skrymer-ai')}. Core's hooks record an issue only on a branch whose name starts with its number.\n`
  const read = issues.map((issue) => ({ issue, ...phaseSplit(projectDir, issue), findings: findingsOf(eventsFile(common, issue)) }))
  const out = [`--- rework across ${plural(issues.length, 'issue')}: ${issues.join(', ')}`]
  for (const { issue, file, split, findings } of read) {
    out.push(`--- issue ${issue}`)
    if (split) out.push(`sign-off: entered ${split.entries === 1 ? 'once' : plural(split.entries, 'time')}, re-entered ${plural(Math.max(split.entries - 1, 0), 'time')}`, active(split))
    else out.push('sign-off: unavailable: no session ledger', `active: unavailable: no session ledger at ${file}`)
    out.push(outcomes(findings))
    const rounds = [...new Set(findings.map(({ gate }) => gate))].map((gate) => [gate, Math.max(...findings.filter((row) => row.gate === gate).map(({ round }) => round))]).filter(([, n]) => n > 1)
    if (rounds.length) out.push(`rounds: ${rounds.map(([gate, n]) => `${gate} ${n}`).join(', ')}`)
  }
  const splits = read.flatMap(({ split }) => split ?? [])
  const all = read.flatMap(({ issue, findings }) => findings.map((row) => ({ ...row, issue })))
  const reentered = splits.filter(({ entries }) => entries > 1)
  out.push(
    '--- in total',
    splits.length ? `sign-offs re-entered: ${reentered.reduce((n, { entries }) => n + entries - 1, 0)}, in ${reentered.length} of ${plural(splits.length, 'issue')} with a session ledger` : 'sign-offs re-entered: unavailable: no issue has a session ledger',
    splits.length ? active(['before', 'signing', 'left', 'reentered', 'unavailable'].reduce((sum, key) => ({ ...sum, [key]: splits.reduce((n, split) => n + split[key], 0) }), {})) : 'active: unavailable: no issue has a session ledger',
    outcomes(all)
  )
  out.push('--- findings by gate, class and step', '| gate | class | step | findings | sent back | issues |', '| --- | --- | --- | --- | --- | --- |')
  const cells = groups(all, ({ gate, class: kind, step }) => [gate, kind, step]).sort(([a, x], [b, y]) => y.length - x.length || a.join('\0').localeCompare(b.join('\0')))
  for (const [[gate, kind, step], rows] of cells) out.push(`| ${gate} | ${kind} | ${step} | ${rows.length} | ${rows.filter(sentBack).length} | ${issuesOf(rows)} |`)
  out.push('--- recurring across issues')
  const recurring = groups(all, ({ class: kind }) => [kind]).filter(([, rows]) => new Set(rows.map(({ issue }) => issue)).size > 1)
  for (const [[kind], rows] of recurring) out.push(`${kind}: ${plural(rows.length, 'finding')} in issues ${issuesOf(rows)}; by ${tally(rows, 'gate')}; catchable at ${tally(rows, 'step')}`)
  if (!recurring.length) out.push('none: no finding class was recorded in more than one issue')
  return `${out.join('\n')}\n`
}

/** Every issue with a session ledger or an event log under the common git dir [common], in number order. */
function recorded(common) {
  const names = (dir, extension) => (existsSync(join(common, dir)) ? readdirSync(join(common, dir)).filter((name) => name.endsWith(extension)).map((name) => name.slice(0, -extension.length)) : [])
  return [...new Set([...names(LEDGER_DIR, '.tsv'), ...names(EVENTS_DIR, '.jsonl')])].filter((name) => /^\d+$/.test(name)).sort((a, b) => Number(a) - Number(b))
}

/**
 * The findings the event log at [file] holds: for each sign-off, from a `sign-off-plan` event to the
 * next, the rows of its last `findings` event, since each lint logs the whole pack. Each row with its
 * gate and round, read from its agent's label.
 */
function findingsOf(file) {
  const last = new Map()
  let entry = 0
  for (const event of readEvents(file)) {
    if (event.type === 'sign-off-plan') entry++
    if (event.type === 'findings' && Array.isArray(event.rows)) last.set(entry, event.rows)
  }
  return [...last.values()].flat().map((row) => {
    const { gate, n } = roundOf(String(row.agent ?? '').replace(/\s*\(.*\)$/, ''))
    return { ...row, gate, round: n }
  })
}

/** The active-time line of a phase [split], with rework and re-entered as a share of the time before. */
function active({ before, signing, left, reentered, unavailable }) {
  const share = before ? `${Math.round(((left + reentered) / before) * 100)}%` : 'none'
  const gone = unavailable ? ` (${plural(unavailable, 'session')} with no transcript left out)` : ''
  return `active: before the sign-off ${duration(before)}, the sign-off ${duration(signing)}, rework ${duration(left)}, re-entered ${duration(reentered)}; rework and re-entered ${share} of before${gone}`
}

/** The findings line of [rows]: how many, how many were sent back by each outcome, and how many of each kept. */
function outcomes(rows) {
  if (!rows.length) return 'findings: none recorded'
  const of = (outcome) => rows.filter((row) => row.outcome === outcome).length
  const back = SENT_BACK.filter(of).map((outcome) => `${outcome} ${of(outcome)}`)
  const kept = KEPT.filter(of).map((outcome) => `${outcome} ${of(outcome)}`)
  return `findings: ${[rows.length, `sent back ${rows.filter(sentBack).length}${back.length ? ` (${back.join(', ')})` : ''}`, ...kept].join(', ')}`
}

const sentBack = ({ outcome }) => SENT_BACK.includes(outcome)

/** [rows] grouped by the cells [key] gives each, in the order each key first appears. */
function groups(rows, key) {
  const map = new Map()
  for (const row of rows) {
    const cells = key(row)
    const id = JSON.stringify(cells)
    if (!map.has(id)) map.set(id, [cells, []])
    map.get(id)[1].push(row)
  }
  return [...map.values()]
}

/** The issues [rows] come from, in number order. */
const issuesOf = (rows) => [...new Set(rows.map(({ issue }) => issue))].sort((a, b) => Number(a) - Number(b)).join(', ')

/** Each value of [field] across [rows] with its count, most first. */
const tally = (rows, field) =>
  groups(rows, (row) => [row[field]])
    .sort(([[a], x], [[b], y]) => y.length - x.length || a.localeCompare(b))
    .map(([[value], matched]) => `${value} ${matched.length}`)
    .join(', ')

const plural = (n, noun) => `${n} ${n === 1 ? noun : `${noun}s`}`

function git(cwd, ...args) {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`git ${args[0]}: ${run.stderr.trim().split('\n').at(-1)}`)
  return run.stdout.trim()
}

if (process.argv[1] === SCRIPT) {
  try {
    process.stdout.write(main(process.cwd()))
  } catch (error) {
    process.stdout.write(`rework failed: ${error.stack}\n`)
    process.exitCode = 1
  }
}
