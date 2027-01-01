#!/usr/bin/env node
/**
 * Takes out of a sweep's survivors file those no triager needs to judge: the ones on a line that an untested behaviour of a
 * criterion the user marked low stands on (ADR 0060). Run between the sweep and the triager, from the project root:
 *
 *   node low-survivors.mjs <survivors file> --ledger <transcript> --label <the ledger's name> --issue <file>
 *
 * The line is the one the acceptance ledger's `MET (unpinned: <file:line>)` row names, followed through what changed since the
 * commit the ledger judged. A line that changed since stays with the triager, and so does one that a criterion which isn't low uses,
 * as far as the ledger says: another row's evidence or verdict cites it, that row's mutation is on it, or the unpinned row's
 * evidence names such a criterion. What the ledger doesn't say is not seen.
 *
 * What it takes out is kept beside the survivors file as `<name>.low.tsv` and printed for the follow-up issue. The sweep's
 * `<name>.mutated.json` holds one entry a survivor, so it loses the same ones. With no low criterion nothing changes.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { criteriaById, judgedRows, ofLevel } from './criterion-levels.mjs'
import { forged, trusted } from './issue-text.mjs'
import { ledgerReport, mutationsOf } from './ledger-report.mjs'
import { Stop } from './markdown-table.mjs'
import { launchesOf } from './sign-off-state.mjs'

const LEDGER = 'acceptance-ledger'
const USAGE = 'usage: low-survivors.mjs <survivors file> --ledger <transcript> --label <the name its brief had> --issue <file>'
const UNPINNED = /^\**MET \(unpinned: `?([^`:]+):(\d+)`?\)\**$/
/** A place cited in a row: a file with an extension, and a line or a range of them. */
const CITED = /([\w@./\\[\]-]+\.\w+):(\d+)(?:\s*[-–]\s*(\d+))?/g

function main(args, projectDir) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { ledger: { type: 'string' }, label: { type: 'string' }, issue: { type: 'string' } } })
  if (positionals.length !== 1 || !values.ledger || !values.label || !values.issue) throw new Stop(USAGE)
  const [survivors, ledger, issue] = [positionals[0], values.ledger, values.issue].map((path) => {
    if (!existsSync(resolve(projectDir, path))) throw new Stop(`no file at ${path}.`)
    return resolve(projectDir, path)
  })
  const { text } = trusted(readFileSync(issue, 'utf8'))
  const twice = forged(text, values.issue)
  if (twice) throw new Stop(twice)
  const criteria = criteriaById(projectDir, text, issue)
  const kept = lowFile(survivors)
  if (ofLevel(criteria, 'low').length) {
    const commit = launchesOf(projectDir, LEDGER).find(({ name }) => name === values.label)?.commit
    if (!commit) throw new Stop(`no acceptance ledger was briefed as ${values.label} in this sign-off, so nothing says which commit its lines are of. ${USAGE}`)
    const report = ledgerReport(ledger)
    if (!report) throw new Stop(`${values.ledger} holds no report the ledger handed back.`)
    sort(survivors, untestedLines(projectDir, commit, report, criteria))
  }
  const out = existsSync(kept) ? readFileSync(kept, 'utf8').split('\n').filter(Boolean) : []
  if (out.length) process.stdout.write(`left out of triage, for the follow-up issue:\n${out.map((line) => line.split('\t')).map(([where, mutation, status, why]) => `- ${where}, ${mutation}, ${status}: ${why}\n`).join('')}`)
  process.stdout.write(`to triage: ${readFileSync(survivors, 'utf8').split('\n').filter(Boolean).length}\n`)
}

const lowFile = (survivors) => survivors.replace(/(?:\.survivors)?\.tsv$/, '.low.tsv')
const textsFile = (survivors) => survivors.replace(/\.survivors\.tsv$/, '.mutated.json')

/** Moves each survivor whose `file:line` is among [untested], with why, from the file at [survivors] to the one beside it. */
function sort(survivors, untested) {
  const lines = readFileSync(survivors, 'utf8').split('\n').filter(Boolean)
  const whys = lines.map((line) => untested.get(line.split('\t')[0]))
  if (!whys.some(Boolean)) return
  const stays = (_, i) => !whys[i]
  const texts = existsSync(textsFile(survivors)) ? JSON.parse(readFileSync(textsFile(survivors), 'utf8')) : null
  const before = existsSync(lowFile(survivors)) ? readFileSync(lowFile(survivors), 'utf8') : ''
  writeFileSync(lowFile(survivors), before + lines.flatMap((line, i) => (whys[i] ? [`${line}\t${whys[i]}\n`] : [])).join(''))
  if (texts) writeFileSync(textsFile(survivors), JSON.stringify(texts.filter(stays)))
  writeFileSync(survivors, lines.filter(stays).map((line) => `${line}\n`).join(''))
}

/** The lines, `file:line` as the project's files have them now, that only untested behaviours of low [criteria] stand on, each with which, by the [report] of a ledger that judged [commit]. */
function untestedLines(projectDir, commit, report, criteria) {
  const rows = judgedRows(report, criteria)
  const isLow = ({ criterion }) => criteria.get(criterion)?.level === 'low'
  const { mutations } = mutationsOf(report)
  const others = rows.filter((row) => !isLow(row))
  const cited = others.flatMap(({ verdict, evidence }) => [...`${verdict} ${evidence}`.matchAll(CITED)].map(([, file, from, to]) => ({ file, from: Number(from), to: Number(to ?? from) })))
  const top = git(projectDir, 'rev-parse', '--show-toplevel').trim()
  const mutated = others.flatMap(({ id }) => {
    const { file, find } = mutations.get(id) ?? {}
    const at = file ? git(top, 'show', `${commit}:${file}`).split('\n').findIndex((line) => line.includes(find)) : -1
    return at < 0 ? [] : [{ file, from: at + 1, to: at + 1 }]
  })
  // A citation may name a file by the end of its path.
  const sameFile = (one, other) => `/${one}`.endsWith(`/${other}`) || `/${other}`.endsWith(`/${one}`)
  const otherIds = new Set(others.map(({ id }) => id.replace(/\.[a-z]$/, '')))
  const lines = new Map()
  for (const row of rows.filter(isLow)) {
    const [, file, nth] = UNPINNED.exec(row.verdict) ?? []
    const line = Number(nth)
    if (!file || [...cited, ...mutated].some((used) => sameFile(used.file, file) && used.from <= line && line <= used.to)) continue
    if ([...row.evidence.matchAll(/\bAC-(?:\d+\.)?\d+/g)].some(([id]) => otherIds.has(id) || (criteria.has(id) && !isLow({ criterion: id })))) continue
    const now = lineNow(top, commit, file, line)
    if (now) lines.set(`${relative(projectDir, join(top, file))}:${now}`, `${row.criterion} has no test for "${row.words.replace(/^"(.*)"$/, '$1')}"`)
  }
  return lines
}

/** Where [line] of [file] at [commit] is in the working tree, or null when it changed or the file is gone. */
function lineNow(top, commit, file, line) {
  if (!existsSync(join(top, file))) return null
  let moved = 0
  for (const [, from, count = '1', , added = '1'] of git(top, 'diff', '-U0', '--no-ext-diff', '--no-color', commit, '--', file).matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    const [start, removed] = [Number(from), Number(count)]
    // A hunk that only adds starts after the line it names.
    if (removed ? line < start : line <= start) break
    if (removed && line < start + removed) return null
    moved += Number(added) - removed
  }
  return line + moved
}

function git(cwd, ...args) {
  const { status, stdout, stderr } = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (status !== 0) throw new Stop(`git ${args[0]} failed: ${stderr.trim()}`)
  return stdout
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2), process.cwd())
  } catch (error) {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `low-survivors failed: ${error.stack}\n`)
    process.exitCode = 1
  }
}
