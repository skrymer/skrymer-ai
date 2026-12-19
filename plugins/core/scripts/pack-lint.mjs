#!/usr/bin/env node
/**
 * Lints a sign-off's resolutions pack before the resolutions pass reads it, so a pack that lost a
 * finding, miscounted, or cites a red that was never recorded goes back before any judging starts.
 *
 *   node pack-lint.mjs <pack.md>
 *
 * The pack holds two tables. **Sources**, `| agent | transcript | findings |`, has one row per
 * agent whose findings the pack carries, with its transcript and either the count of findings it
 * returned or, for a mutant triager, `survivors <path>`, its survivors file. A re-run is a source
 * of its own, named with its label (`code-reviewer-2`), so two sources never share a name. **Resolutions**,
 * `| id | agent | finding | remedy | resolution |`, has one row per finding and remedy; a finding
 * split into several remedies shares its id up to a dot (`CR-2.a`, `CR-2.b`).
 *
 * It fails when a transcript is missing, an agent's finding count or a survivors file's line
 * count doesn't match its rows, a row cites an agent no source lists, a row names two remedies, a
 * row has no resolution, or a FIXED cell doesn't read `FIXED: <test> — red <log path>` with a log
 * that exists, as the red-proof recorder prints it. A design reviewer's finding may instead be
 * fixed by a refactor, which keeps behaviour and so has no red: `REFACTORED: <commit> — check <log
 * path>`, the commit holding it and the saved run of the touched tests passing after it. Any other
 * agent's REFACTORED cell fails. Paths are relative to where it runs.
 *
 * A third table, **Ledger**, `| ledger | id | red |`, holds the acceptance ledger's MET (test) rows
 * (ADR 0048). For each source whose agent is an acceptance ledger (`acceptance-ledger`,
 * `acceptance-ledger-2`), the lint reads the report from its transcript, and every row it marks
 * `MET (test: <name>)` needs one Ledger row: `MET: <name> — red <log path>` as `red-proof.mjs
 * --ledger` prints it, with a log that exists, or `MISSING → <id>` when its test stayed green under
 * its mutation, citing the Resolutions row of that ledger the row became, or `LEDGER → <ledger>` when
 * red-proof found the row the ledger's error and a later ledger the Sources list re-ran it. Each
 * Resolutions row a MISSING row became counts among the ledger's findings. A Ledger row for any
 * other row, a ledger source with no report, or a report fault (a MET in none of the ledger's
 * forms, an id two rows share, a mutation that won't read or names no MET (test) row) no later
 * ledger replaced, fails.
 */

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ledgerReport, mutationsOf, testRows } from './ledger-report.mjs'
import { cells } from './markdown-table.mjs'

export { cells }

const SCRIPT = fileURLToPath(import.meta.url)
const FIXED = /^FIXED: (.+?) — red (\S+)$/
const REFACTORED = /^REFACTORED: ([0-9a-f]{7,40}) — check (\S+)$/
const MET = /^MET: (.+?) — red (\S+)$/
const DEMOTED = /^MISSING → (\S+)$/
const SUPERSEDED = /^LEDGER → (\S+)$/
const LEDGER = 'acceptance-ledger'
/** Which run of the acceptance ledger [agent] is: 1 for the first, 2 for `acceptance-ledger-2`, NaN for any other agent. */
const ledgerRun = (agent) => (agent === LEDGER ? 1 : Number(new RegExp(`^${LEDGER}-(\\d+)$`).exec(agent)?.[1] ?? Number.NaN))
export const DESIGN = 'design-reviewer'
export const RESOLUTIONS = ['id', 'agent', 'finding', 'remedy', 'resolution']
/** A remedy cell that names a second remedy: a semicolon, a plus, or "and" or "or" before a second verb. */
const TWO_REMEDIES = /;|\s\+\s|\b(?:and|or)\s+(?:also\s+)?(?:add|fix|rename|remove|write|extract|change|move|delete|update|test|split|drop|call)\b/i

export class Stop extends Error {}

function main([path], projectDir) {
  if (!path) throw new Stop('usage: pack-lint.mjs <pack.md>')
  if (!existsSync(resolve(projectDir, path))) throw new Stop(`no pack at ${path}.`)
  const markdown = readFileSync(resolve(projectDir, path), 'utf8')
  const sources = tableUnder(markdown, 'Sources', ['agent', 'transcript', 'findings'])
  const rows = tableUnder(markdown, 'Resolutions', RESOLUTIONS)
  const ledgerRows = /^#{1,6}\s+Ledger\s*$/im.test(markdown) ? tableUnder(markdown, 'Ledger', ['ledger', 'id', 'red']) : []
  const exists = (file) => existsSync(resolve(projectDir, file))
  const problems = []
  // Each ledger's report, read once: the findings count and the Ledger table both need it.
  const reports = new Map(sources.filter(({ agent, transcript }) => agent.startsWith(LEDGER) && exists(transcript)).map(({ agent, transcript }) => [agent, ledgerReport(resolve(projectDir, transcript), { saved: false })]))

  const named = new Set()
  for (const { agent, transcript, findings } of sources) {
    if (named.has(agent)) problems.push(`${agent}: two sources name this agent. A re-run's row names it with its label, ${agent}-2, ${agent}-3 and on.`)
    named.add(agent)
    if (!exists(transcript)) problems.push(`${agent}: no transcript at ${transcript}.`)
    const mine = rows.filter((row) => row.agent === agent)
    const survivors = /^survivors\s+(\S+)$/.exec(findings)?.[1]
    if (survivors) {
      if (!exists(survivors)) problems.push(`${agent}: no survivors file at ${survivors}.`)
      else {
        const lines = readFileSync(resolve(projectDir, survivors), 'utf8').split('\n').filter(Boolean).length
        if (lines !== mine.length) problems.push(`${agent}: ${survivors} has ${count(lines, 'survivor')}, and the pack rows ${mine.length}.`)
      }
    } else if (/^\d+$/.test(findings)) {
      const ids = [...new Set(mine.map((row) => row.id.split('.')[0]))]
      // A MET (test) row its red-proof turned MISSING is the ledger's finding too.
      // Counted by the Resolutions rows they became, so two rows resolved as one count once.
      const report = reports.get(agent)
      const testIds = new Set(report ? testRows(report).rows.map(({ id }) => id) : [])
      const demoted = new Set(ledgerRows.filter((row) => row.ledger === agent && testIds.has(row.id)).flatMap((row) => DEMOTED.exec(row.red)?.[1] ?? [])).size
      const returned = `${count(Number(findings), 'finding')}${demoted ? ` and ${count(demoted, 'MET (test) row')} its red-proof turned MISSING` : ''}`
      if (ids.length !== Number(findings) + demoted) problems.push(`${agent}: returned ${returned}, and the pack rows ${ids.length}${ids.length ? ` (${ids.join(', ')})` : ''}.`)
    } else problems.push(`${agent}: findings reads "${findings}"; it is a count, or survivors <path> for a mutant triager.`)
  }
  for (const [agent, report] of reports) {
    const transcript = sources.find((source) => source.agent === agent).transcript
    const later = sources.map((source) => source.agent).filter((other) => ledgerRun(other) > ledgerRun(agent))
    problems.push(...ledgerProblems(agent, transcript, report, { ledgerRows, rows, exists, later }))
  }
  const agents = new Set(sources.map(({ agent }) => agent))
  const seen = new Set()
  for (const { id, agent, remedy, resolution } of rows) {
    if (seen.has(id)) problems.push(`${id}: two rows share this id.`)
    seen.add(id)
    if (!agents.has(agent)) problems.push(`${id}: cites ${agent}, which no source lists.`)
    if (TWO_REMEDIES.test(remedy)) problems.push(`${id}: the remedy names two remedies ("${remedy}"). Split it into one row per remedy.`)
    if (!resolution) problems.push(`${id}: no resolution. Every finding is fixed or carries a reason it isn't.`)
    else if (/^FIXED\b/.test(resolution)) {
      const fixed = FIXED.exec(resolution)
      if (!fixed) problems.push(`${id}: a FIXED cell reads "FIXED: <test> — red <log path>", not "${resolution}".`)
      else if (!exists(fixed[2])) problems.push(`${id}: the FIXED cell cites ${fixed[2]}, which does not exist.`)
    } else if (/^REFACTORED\b/.test(resolution)) {
      const refactored = REFACTORED.exec(resolution)
      if (!agent.startsWith(DESIGN)) problems.push(`${id}: only a design finding is fixed by a refactor; a ${agent} finding is FIXED with a recorded red.`)
      else if (!refactored) problems.push(`${id}: a REFACTORED cell reads "REFACTORED: <commit> — check <log path>", not "${resolution}".`)
      else if (!exists(refactored[2])) problems.push(`${id}: the REFACTORED cell cites ${refactored[2]}, which does not exist.`)
    }
  }
  if (!problems.length) {
    process.stdout.write(`pack lint: ${count(rows.length, 'row')} from ${count(sources.length, 'source')}, clean.\n`)
    return
  }
  process.stdout.write(`pack lint: ${count(problems.length, 'problem')}. Fix the pack before the resolutions pass reads it.\n${problems.map((problem) => `- ${problem}`).join('\n')}\n`)
  process.exitCode = 1
}

/**
 * What is wrong with how the pack's Ledger table holds the [agent]'s MET (test) rows, read from
 * its [report]: each row needs one Ledger row, citing the red red-proof recorded for it, the
 * Resolutions row it became when its test stayed green under its mutation, or the [later] ledger
 * re-run because red-proof found the row the ledger's error. What the report gets wrong, a MET in
 * none of its forms, an id two rows share, a mutation that won't read, is a problem until a later
 * ledger replaces it.
 */
function ledgerProblems(agent, transcript, report, { ledgerRows, rows, exists, later }) {
  if (report === null) return [`${agent}: ${transcript} holds no hand-back, so its MET (test) rows can't be held to their reds.`]
  const problems = []
  const { rows: testList, faults } = testRows(report)
  const { mutations, problems: unread } = mutationsOf(report)
  const tests = new Map(testList.map(({ id, test }) => [id, test]))
  if (!later.length) {
    const rerun = `Re-run the ledger as ${LEDGER}-${ledgerRun(agent) + 1}.`
    for (const { id, message } of faults) problems.push(`${agent} ${id}: ${message} ${rerun}`)
    for (const message of unread) problems.push(`${agent}: ${message} ${rerun}`)
    for (const id of mutations.keys()) if (!tests.has(id) && !faults.some((fault) => fault.id === id)) problems.push(`${agent} ${id}: a mutation for no MET (test) row. ${rerun}`)
  }
  const cellForms = '"MET: <test> — red <log path>", "MISSING → <resolutions id>" or "LEDGER → <the re-run ledger>"'
  const mine = ledgerRows.filter((row) => row.ledger === agent)
  for (const [id, test] of tests) {
    const row = mine.find((each) => each.id === id)
    if (!row) {
      problems.push(`${agent} ${id}: a MET (test) row with no recorded red. Prove it with red-proof.mjs --ledger, and row what it prints under Ledger.`)
      continue
    }
    const [met, demoted, superseded] = [MET.exec(row.red), DEMOTED.exec(row.red), SUPERSEDED.exec(row.red)]
    if (met && met[1] !== test) problems.push(`${agent} ${id}: the red names "${met[1]}", and the row's test is "${test}".`)
    else if (met && !exists(met[2])) problems.push(`${agent} ${id}: the red cites ${met[2]}, which does not exist.`)
    else if (demoted && !rows.some((each) => each.id.split('.')[0] === demoted[1] && each.agent === agent)) problems.push(`${agent} ${id}: MISSING → ${demoted[1]} cites no Resolutions row of ${agent}.`)
    else if (superseded && !later.includes(superseded[1])) problems.push(`${agent} ${id}: LEDGER → ${superseded[1]} names no later ledger the Sources list.`)
    else if (!met && !demoted && !superseded) problems.push(`${agent} ${id}: a Ledger cell reads ${cellForms}, not "${row.red}".`)
  }
  for (const { id } of mine.filter((row) => !tests.has(row.id))) {
    problems.push(`${agent} ${id}: the ledger has no MET (test) row by this id; a Ledger cell is ${cellForms}, for a MET (test) row only.`)
  }
  return problems
}

/** The rows of the first table under the [heading], as objects keyed by [columns], or a Stop when it isn't there. */
export function tableUnder(markdown, heading, columns) {
  const lines = markdown.split('\n')
  const start = lines.findIndex((line) => new RegExp(`^#{1,6}\\s+${heading}\\s*$`, 'i').test(line))
  if (start === -1) throw new Stop(`the pack has no "${heading}" section with its table: | ${columns.join(' | ')} |.`)
  const table = []
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(line)) break
    if (line.trim().startsWith('|')) table.push(line)
  }
  if (table.length < 2 || cells(table[0]).join('|').toLowerCase() !== columns.join('|')) {
    throw new Stop(`the pack's "${heading}" table has the columns | ${columns.join(' | ')} |.`)
  }
  return table.slice(2).map((line) => Object.fromEntries(columns.map((column, i) => [column, cells(line)[i] ?? ''])))
}

const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`

if (process.argv[1] === SCRIPT) {
  try {
    main(process.argv.slice(2), process.cwd())
  } catch (error) {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `pack-lint failed: ${error.stack}\n`)
    process.exitCode = 1
  }
}
