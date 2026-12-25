/**
 * The copy of a sign-off's resolutions pack, issue text and agent reports that outlives the scratchpad they are
 * written in, which many systems clear when they start. It sits in the git dir beside the briefs, a folder for each
 * sign-off (`copyDir`), as `pack.md`, `issue.md` and `reports/`. Scripts write it, since an agent's own write there
 * is a protected one that can stop an unattended run. Outside a running sign-off nothing is copied.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { cells } from './markdown-table.mjs'
import { sh } from './shell-quote.mjs'
import { copyDir } from './sign-off-state.mjs'

const TABLES = ['Sources', 'Resolutions', 'Ledger']

/**
 * Copies [pack] and the [issue] file, paths from [projectDir], those that exist. Where the pack lacks rows the copy
 * has, the copy stays as it was unless [replace], and what to do is returned, else null.
 */
export function copyPack(projectDir, { pack, issue, replace = false }) {
  const dir = copyDir(projectDir)
  if (!dir) return null
  if (issue) copyInto(dir, resolve(projectDir, issue), 'issue.md')
  const from = resolve(projectDir, pack)
  if (!existsSync(from)) return null
  const to = join(dir, 'pack.md')
  const markdown = readFileSync(from, 'utf8')
  const kept = existsSync(to) ? readFileSync(to, 'utf8') : ''
  const fewer = TABLES.filter((name) => rowLines(markdown, name).length < rowLines(kept, name).length)
  if (fewer.length && !replace) {
    return `the copy in ${to} has more rows under ${fewer.join(' and ')} than this pack, so it was left as it was. If the pack was made anew or lost rows, add the ones only it has to the copy's, after: ${restore(to, from)}. If they were taken out on purpose, lint again with --replace-copy.`
  }
  mkdirSync(dir, { recursive: true })
  writeFileSync(to, withRealFiles(projectDir, markdown, kept))
  return null
}

/**
 * Copies each file that [transcripts], the resolutions brief's slot, names, and gives how many, or null outside a sign-off.
 * One whose name is taken by another report, in this brief or an earlier one, gets a number.
 */
export function copyReports(projectDir, transcripts) {
  const dir = copyDir(projectDir)
  if (!dir) return null
  const files = new Set(transcripts.split(/[\s,;=`'"()]+/).map((word) => word.replace(/[.:]$/, '')).filter((word) => /[/.]/.test(word)).map((word) => resolve(projectDir, word)).filter(isFile))
  const reports = join(dir, 'reports')
  for (const file of files) {
    const extension = extname(file)
    const other = (name) => existsSync(join(reports, name)) && !readFileSync(join(reports, name)).equals(readFileSync(file))
    let name = basename(file)
    for (let n = 2; other(name); n++) name = `${basename(file, extension)}-${n}${extension}`
    copyInto(reports, file, name)
  }
  return files.size
}

/** What to say of a [pack] that is gone: where its copy is and the command that puts it back, or that there is none. */
export function whereCopied(projectDir, pack) {
  const dir = copyDir(projectDir)
  const copy = dir && join(dir, 'pack.md')
  if (!copy || !existsSync(copy)) return ', and no copy of one.'
  const beside = [['issue.md', "the issue's text"], ['reports', "the agents' reports"]].filter(([name]) => existsSync(join(dir, name))).map(([name, what]) => ` ${join(dir, name)} holds ${what}, to pass as it is.`)
  return `. Put this sign-off's copy back: ${restore(copy, resolve(projectDir, pack))}.${beside.join('')}`
}

const restore = (copy, pack) => `mkdir -p ${sh(dirname(pack))} && cp ${sh(copy)} ${sh(pack)}`

function copyInto(dir, from, name) {
  const to = join(dir, name)
  if (!isFile(from) || realpathSync(from) === (existsSync(to) && realpathSync(to))) return
  mkdirSync(dir, { recursive: true })
  copyFileSync(from, to)
}

function isFile(path) {
  try {
    readFileSync(path)
    return true
  } catch {
    return false
  }
}

/** The rows of the first table under [heading] in [markdown], as its lines, none where there is no such table. */
function rowLines(markdown, heading) {
  const lines = markdown.split('\n')
  const start = lines.findIndex((line) => new RegExp(`^#{1,6}\\s+${heading}\\s*$`, 'i').test(line))
  if (start < 0) return []
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => /^#{1,6}\s/.test(line))
  return rest.slice(0, end < 0 ? undefined : end).filter((line) => line.trim().startsWith('|')).slice(2)
}

/**
 * [markdown] with each transcript its Sources name given by its real file, since Claude Code names a link in the temp folder.
 * A link that is gone is given by the file [kept], the copy before, had for the same agent where that is named after it, and else stays.
 */
function withRealFiles(projectDir, markdown, kept) {
  const before = new Map(rowLines(kept, 'Sources').map((line) => cells(line)))
  let text = markdown
  for (const line of rowLines(markdown, 'Sources')) {
    const [agent, transcript] = cells(line)
    if (!transcript) continue
    const path = resolve(projectDir, transcript)
    const known = before.get(agent)
    const real = existsSync(path) ? realpathSync(path) : known && existsSync(known) && basename(known).includes(basename(path, extname(path))) ? known : path
    if (real !== path) text = text.replace(line, () => line.replace(transcript, () => real))
  }
  return text
}
