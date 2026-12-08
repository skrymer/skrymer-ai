#!/usr/bin/env node
/**
 * Logs a sign-off's design findings in the branch's design findings log, so a finding that
 * recurs on a later branch has its earlier occurrence on record for the retro miner, which then
 * proposes it as a lint or architecture-test rule.
 *
 *   node design-findings.mjs <pack.md>
 *
 * Each branch has its own log, `docs/design-findings/<branch>.md` at the repo's top (a slash in
 * the name read as a dash), committed with the change, so two branches never conflict over one.
 * It holds one row per design-reviewer finding of the resolutions pack, `| date | id | finding |
 * remedy | resolution |`. A re-run adds only the findings the table doesn't hold, matched by id
 * and finding, as the table's last rows. A pack with no design finding writes nothing.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cells, DESIGN, RESOLUTIONS, Stop, tableUnder } from './pack-lint.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
export const LOGS = join('docs', 'design-findings')
const COLUMNS = ['date', 'id', 'finding', 'remedy', 'resolution']

function main([path], projectDir) {
  if (!path) throw new Stop('usage: design-findings.mjs <pack.md>')
  if (!existsSync(resolve(projectDir, path))) throw new Stop(`no pack at ${path}.`)
  const design = tableUnder(readFileSync(resolve(projectDir, path), 'utf8'), 'Resolutions', RESOLUTIONS).filter(({ agent }) => agent.startsWith(DESIGN))
  if (!design.length) return process.stdout.write('design findings: none in the pack.\n')

  const git = (...args) => execFileSync('git', args, { cwd: projectDir, encoding: 'utf8' }).trim()
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD')
  if (branch === 'HEAD') throw new Stop('HEAD is detached, so the findings have no branch to be logged under. Check out the feature branch.')
  const log = join(LOGS, `${branch.replaceAll('/', '-')}.md`)
  const file = join(git('rev-parse', '--show-toplevel'), log)
  const lines = existsSync(file)
    ? readFileSync(file, 'utf8').replace(/\n$/, '').split('\n')
    : [`# Design findings on ${branch}`, '', 'The design reviewer’s findings on this branch, logged by core’s sign-off. The retro reads every', 'branch’s log: a finding that recurs becomes a lint or architecture-test rule.', '', `| ${COLUMNS.join(' | ')} |`, `|${COLUMNS.map(() => ' --- |').join('')}`]
  const head = lines.findIndex((line) => line.trim().startsWith('|') && cells(line).join('|') === COLUMNS.join('|'))
  if (head === -1) throw new Stop(`${log} has no findings table: | ${COLUMNS.join(' | ')} |.`)
  let end = head + 1
  while (end < lines.length && lines[end].trim().startsWith('|')) end++
  const held = new Set(lines.slice(head + 2, end).map((line) => cells(line)).map(([, id, finding]) => `${id}\0${finding}`))
  const fresh = design.filter(({ id, finding }) => !held.has(`${id}\0${finding}`))
  const date = localDate()
  const rows = fresh.map(({ id, finding, remedy, resolution }) => `| ${[date, id, finding, remedy, resolution].join(' | ')} |`)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${[...lines.slice(0, end), ...rows, ...lines.slice(end)].join('\n')}\n`)
  const already = design.length - fresh.length
  process.stdout.write(`design findings: ${fresh.length} logged in ${log}${already ? `, ${already} already there` : ''}.\n`)
}

/** Today in the local time zone, as `YYYY-MM-DD`. */
function localDate() {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
}

if (process.argv[1] === SCRIPT) {
  try {
    main(process.argv.slice(2), process.cwd())
  } catch (error) {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `design-findings failed: ${error.stack}\n`)
    process.exitCode = 1
  }
}
