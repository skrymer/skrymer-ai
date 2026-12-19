#!/usr/bin/env node
/**
 * Lints a sign-off's resolutions pack before the resolutions pass reads it, so a pack that lost a
 * finding, miscounted, or cites a red that was never recorded goes back before any judging starts.
 *
 *   node pack-lint.mjs <pack.md>
 *
 * The pack holds two tables. **Sources**, `| agent | transcript | findings |`, has one row per
 * agent whose findings the pack carries, with its transcript and either the count of findings it
 * returned or, for a mutant triager, `survivors <path>`, its survivors file, or for the test
 * weakening check, `weakened <path>`, the findings file test-weakening.mjs wrote, with its saved
 * output in the transcript column. A re-run is a source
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
 * agent's REFACTORED cell fails. A test weakening finding is restored, `RESTORED: <commit> — rerun
 * <log path>`, citing the check's re-run, or justified by the acceptance criterion that changed the
 * behaviour the test pinned, `JUSTIFIED: <AC id or the criterion quoted> — <why>`; any other cell
 * fails. Paths are relative to where it runs.
 */

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(import.meta.url)
const FIXED = /^FIXED: (.+?) — red (\S+)$/
const REFACTORED = /^REFACTORED: ([0-9a-f]{7,40}) — check (\S+)$/
const RESTORED = /^RESTORED: [0-9a-f]{7,40} — rerun (\S+)$/
const JUSTIFIED = /^JUSTIFIED: (?:AC-\d+\.\d+|"[^"]+") — \S/
/** The source test-weakening.mjs's findings file is, its re-runs under their labels. */
const WEAKENING = /^test-weakening(?:-\d+)?$/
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
  const exists = (file) => existsSync(resolve(projectDir, file))
  const problems = []

  const named = new Set()
  for (const { agent, transcript, findings } of sources) {
    if (named.has(agent)) problems.push(`${agent}: two sources name this agent. A re-run's row names it with its label, ${agent}-2, ${agent}-3 and on.`)
    named.add(agent)
    if (!exists(transcript)) problems.push(`${agent}: no transcript at ${transcript}.`)
    const mine = rows.filter((row) => row.agent === agent)
    const survivors = /^survivors\s+(\S+)$/.exec(findings)?.[1]
    const weakened = /^weakened\s+(\S+)$/.exec(findings)?.[1]
    if (weakened) {
      if (!exists(weakened)) problems.push(`${agent}: no findings file at ${weakened}.`)
      else {
        const lines = readFileSync(resolve(projectDir, weakened), 'utf8').split('\n').filter(Boolean).length
        if (lines !== mine.length) problems.push(`${agent}: ${weakened} has ${count(lines, 'weakened test')}, and the pack rows ${mine.length}.`)
      }
    } else if (survivors) {
      if (!exists(survivors)) problems.push(`${agent}: no survivors file at ${survivors}.`)
      else {
        const lines = readFileSync(resolve(projectDir, survivors), 'utf8').split('\n').filter(Boolean).length
        if (lines !== mine.length) problems.push(`${agent}: ${survivors} has ${count(lines, 'survivor')}, and the pack rows ${mine.length}.`)
      }
    } else if (/^\d+$/.test(findings)) {
      const ids = [...new Set(mine.map((row) => row.id.split('.')[0]))]
      if (ids.length !== Number(findings)) problems.push(`${agent}: returned ${count(Number(findings), 'finding')}, and the pack rows ${ids.length}${ids.length ? ` (${ids.join(', ')})` : ''}.`)
    } else problems.push(`${agent}: findings reads "${findings}"; it is a count, survivors <path> for a mutant triager, or weakened <path> for test-weakening.mjs.`)
  }
  const agents = new Set(sources.map(({ agent }) => agent))
  const seen = new Set()
  for (const { id, agent, remedy, resolution } of rows) {
    if (seen.has(id)) problems.push(`${id}: two rows share this id.`)
    seen.add(id)
    if (!agents.has(agent)) problems.push(`${id}: cites ${agent}, which no source lists.`)
    if (TWO_REMEDIES.test(remedy)) problems.push(`${id}: the remedy names two remedies ("${remedy}"). Split it into one row per remedy.`)
    if (!resolution) problems.push(`${id}: no resolution. Every finding is fixed or carries a reason it isn't.`)
    else if (WEAKENING.test(agent)) {
      const restored = RESTORED.exec(resolution)
      if (restored && !exists(restored[1])) problems.push(`${id}: the RESTORED cell cites ${restored[1]}, which does not exist.`)
      else if (!restored && !JUSTIFIED.test(resolution)) problems.push(`${id}: a test weakening finding is restored, "RESTORED: <commit> — rerun <log path>", or justified by the criterion that changed the behaviour, "JUSTIFIED: <AC id or the criterion quoted> — <why>", not "${resolution}".`)
    } else if (/^FIXED\b/.test(resolution)) {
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

/** The cells of the Markdown table row [line], trimmed, split at every pipe not escaped as `\|`. */
export const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim())

const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`

if (process.argv[1] === SCRIPT) {
  try {
    main(process.argv.slice(2), process.cwd())
  } catch (error) {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `pack-lint failed: ${error.stack}\n`)
    process.exitCode = 1
  }
}
