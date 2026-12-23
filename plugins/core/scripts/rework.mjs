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
 * dismissal or a change no red pins. Each sign-off is an entry the transcript shows, or with no
 * ledger runs from a `sign-off-plan` event to the next, and its last `findings` event holds its
 * pack. A branch naming several issues is counted once in the totals, under all of them. Then
 * a table of findings by gate, class and step, and each class recorded in more than one issue. An
 * issue with no ledger has its time unavailable, with why, and still counts its findings.
 */

import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { eventsFile, EVENTS_DIR, readEvents } from './events.mjs'
import { LEDGER_DIR } from './session-ledger.mjs'
import { BRANCH_RULE, duration, git, phaseSplit, plural, roundOf, skillCheck } from './transcript.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const SENT_BACK = ['fixed', 'refactored', 'restored']
const KEPT = ['justified', 'claim', 'ruled', 'decided', 'other']
const UNRECORDED = 'unrecorded'

function main(projectDir) {
  const common = resolve(projectDir, git(projectDir, 'rev-parse', '--git-common-dir'))
  const issues = recorded(common)
  if (!issues.length) return `--- rework across 0 issues\nnothing recorded: no session ledger or event log under ${join(common, 'skrymer-ai')}. Core's hooks record an issue only on a branch that names it. ${BRANCH_RULE}\n`
  const isSkill = skillCheck(projectDir)
  const read = issues.map((issue) => {
    const { file, split } = phaseSplit(projectDir, issue, { common, isSkill })
    return { issue, file, split, signOffs: signOffsOf(eventsFile(common, issue), split?.starts) }
  })
  const out = [`--- rework across ${plural(issues.length, 'issue')}: ${issues.join(', ')}`]
  for (const { issue, file, split, signOffs } of read) {
    out.push(`--- issue ${issue}`)
    if (split) out.push(`sign-off: entered ${split.entries === 1 ? 'once' : plural(split.entries, 'time')}, re-entered ${plural(Math.max(split.entries - 1, 0), 'time')}`, active(split))
    else out.push('sign-off: unavailable: no session ledger', `active: unavailable: no session ledger at ${file}`)
    out.push(outcomes(signOffs.flatMap(({ rows }) => rows)))
    const rounds = signOffs.flatMap(({ rows }, i) =>
      [...new Set(rows.map(({ gate }) => gate))].map((gate) => [gate, Math.max(...rows.filter((row) => row.gate === gate).map(({ round }) => round)), i + 1]).filter(([, n]) => n > 1)
    )
    if (rounds.length) out.push(`rounds: ${rounds.map(([gate, n, i]) => `${gate} ${n} in sign-off ${i}`).join(', ')}`)
  }
  // A branch naming several issues records its sessions and events under each, so the totals count
  // each session set and each logged pack once, under every issue it was recorded for.
  const shared = new Map()
  for (const { issue, split } of read) if (split) shared.set(split.sessions.join(), [...(shared.get(split.sessions.join()) ?? []), { issue, split }])
  const splits = [...shared.values()].map(([{ split }]) => split)
  const sharing = [...shared.values()].filter((group) => group.length > 1).map((group) => `${group.map(({ issue }) => issue).join(' and ')} share their sessions, counted once`)
  const packs = new Map()
  for (const { issue, signOffs } of read) for (const { key, rows } of signOffs) packs.set(key, { rows, issues: [...(packs.get(key)?.issues ?? []), issue] })
  const all = [...packs.values()].flatMap(({ rows, issues: of }) => rows.map((row) => ({ ...row, issue: of.join('+') })))
  const reentered = splits.filter(({ entries }) => entries > 1)
  out.push(
    '--- in total',
    splits.length
      ? `sign-offs re-entered: ${reentered.reduce((n, { entries }) => n + entries - 1, 0)}, in ${reentered.length} of ${plural(splits.length, 'issue')} with a session ledger${sharing.length ? ` (${sharing.join('; ')})` : ''}`
      : 'sign-offs re-entered: unavailable: no issue has a session ledger',
    splits.length ? active(['before', 'signing', 'left', 'reentered', 'unavailable', 'partial'].reduce((sum, key) => ({ ...sum, [key]: splits.reduce((n, split) => n + split[key], 0) }), {})) : 'active: unavailable: no issue has a session ledger',
    outcomes(all)
  )
  out.push('--- findings by gate, class and step', '| gate | class | step | findings | sent back | issues |', '| --- | --- | --- | --- | --- | --- |')
  const cells = groups(all, ({ gate, class: kind, step }) => [gate, kind, step]).sort(([a, x], [b, y]) => y.length - x.length || a.join('\0').localeCompare(b.join('\0')))
  for (const [[gate, kind, step], rows] of cells) out.push(`| ${gate} | ${kind} | ${step} | ${rows.length} | ${rows.filter(sentBack).length} | ${issuesOf(rows)} |`)
  out.push('--- recurring across issues')
  const recurring = groups(all, ({ class: kind }) => [kind]).filter(([[kind], rows]) => kind !== UNRECORDED && new Set(rows.map(({ issue }) => issue)).size > 1)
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
 * The sign-offs the event log at [file] holds, each with the rows of its last `findings` event,
 * since each lint logs the whole pack, and a key naming that event. With the transcript's sign-off
 * [starts], a findings event belongs to the entry it was logged in; without them, to the
 * `sign-off-plan` event before it. Each row carries its gate and round, read from its agent's
 * label, and a cell it lacks reads unrecorded.
 */
function signOffsOf(file, starts) {
  const last = new Map()
  let plans = 0
  for (const event of readEvents(file)) {
    if (event.type === 'sign-off-plan') plans++
    if (event.type !== 'findings' || !Array.isArray(event.rows)) continue
    const at = Date.parse(event.at)
    const entry = starts?.length ? Math.max(starts.filter((start) => start <= at).length, 1) : plans
    last.set(entry, { key: `${event.at}\0${event.branch}`, rows: event.rows })
  }
  return [...last.values()].map(({ key, rows }) => ({
    key,
    rows: rows
      .filter((row) => row && typeof row === 'object')
      .map((row) => {
        const cell = (field) => (typeof row[field] === 'string' && row[field] ? row[field] : UNRECORDED)
        const { gate, n } = roundOf(cell('agent').replace(/\s*\(.*\)$/, ''))
        return { ...row, class: cell('class'), step: cell('step'), gate, round: n }
      }),
  }))
}

/** The active-time line of a phase [split], with rework and re-entered as a share of the time before. */
function active({ before, signing, left, reentered, unavailable, partial }) {
  const share = before ? `${Math.round(((left + reentered) / before) * 100)}%` : 'none'
  const notes = [unavailable && `${plural(unavailable, 'session')} with no transcript left out`, partial && `${plural(partial, 'session')} with a transcript gone counted in part`].filter(Boolean)
  const gone = notes.length ? ` (${notes.join('; ')})` : ''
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
const issuesOf = (rows) => [...new Set(rows.map(({ issue }) => issue))].sort((a, b) => parseInt(a, 10) - parseInt(b, 10)).join(', ')

/** Each value of [field] across [rows] with its count, most first. */
const tally = (rows, field) =>
  groups(rows, (row) => [row[field]])
    .sort(([[a], x], [[b], y]) => y.length - x.length || a.localeCompare(b))
    .map(([[value], matched]) => `${value} ${matched.length}`)
    .join(', ')

if (process.argv[1] === SCRIPT) {
  try {
    process.stdout.write(main(process.cwd()))
  } catch (error) {
    process.stdout.write(`rework failed: ${error.stack}\n`)
    process.exitCode = 1
  }
}
