#!/usr/bin/env node
/**
 * What a branch adds that no stack's lint or test reads, checked on the branch's own lines, so
 * nothing that was there before fails it:
 *
 *   - ADRs. An ADR it adds has a number no other ADR in its folder has, there or on the default
 *     branch, where one may have landed since; a title; and, when it is an architecture ADR, no other
 *     beside it. Gaps in the numbers are fine.
 *   - Glossaries. A term it adds to a CONTEXT.md's Language is a line `**Term**:` the language gate can read,
 *     named once, and no word another term says to avoid.
 *   - Debug logs. No line it adds outside Markdown holds a `[DEBUG-<tag>` that core:diagnose tags its
 *     temporary logs with.
 *
 *   node branch-check.mjs --base <ref>
 *
 * checks the project it runs in and exits 1 on a problem, each named with why and what to do. The
 * sign-off calls it before anything else, and setup copies this file whole into the project for the
 * generated workflow, which can't reach the plugin and pipes the copy into node. So it imports
 * nothing but node's own modules.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const ADR = /^(?:.*\/)?docs\/adr\/(\d+)-([^/]*)\.md$/
/** As architecture-adr.mjs reads it: the newest ADR whose slug or title starts so is the architecture. */
const ARCHITECTURE = /^(?:the[-\s]+)?architecture\b/i
const DEBUG = /\[DEBUG-[A-Za-z0-9][\w-]*\]?/

/**
 * Each problem of the branch checked out in [projectDir], as a line. The branch is what changed since
 * its merge base with [ref], committed or not; [ref] is the default branch, whose own ADRs count too.
 */
export function branchProblems(projectDir, ref) {
  const base = git(projectDir, 'merge-base', 'HEAD', ref).trim()
  const untracked = names(git(projectDir, 'ls-files', '--others', '--exclude-standard', '-z'))
  const changed = names(git(projectDir, 'diff', '--name-only', '--relative', '--diff-filter=d', '--no-renames', '-z', base))
  const added = (file) => addedLines(projectDir, base, file, untracked.includes(file))
  // git names an untracked checkout or a link to a folder too, which hold no lines of the branch's.
  const files = [...new Set([...changed, ...untracked])].filter((file) => lstatSync(join(projectDir, file), { throwIfNoEntry: false })?.isFile()).sort()
  const isNew = new Set([...untracked, ...names(git(projectDir, 'diff', '--name-only', '--relative', '--diff-filter=A', '--no-renames', '-z', base))])
  return [
    ...adrProblems(projectDir, base, ref, files.filter((file) => isNew.has(file) && ADR.test(file)), untracked),
    ...files.filter((file) => basename(file) === 'CONTEXT.md').flatMap((file) => newGlossaryProblems(projectDir, file, added(file))),
    ...files.filter((file) => !/\.mdx?$/i.test(file)).flatMap((file) =>
      added(file)
        .filter(({ text }) => DEBUG.test(text))
        .map(({ line, text }) => `${file}:${line}: ${DEBUG.exec(text)[0]} tags a temporary debug log, left behind here. Remove it, or drop the tag from a log that is meant to stay.`)
    ),
  ]
}

/** What is wrong with the ADRs in [adrs] the branch adds, beside those its tree and [ref] hold, less those of [ref] the branch removed. */
function adrProblems(projectDir, base, ref, adrs, untracked) {
  if (!adrs.length) return []
  const removed = new Set(names(git(projectDir, 'diff', '--name-only', '--relative', '--diff-filter=D', '--no-renames', '-z', base)))
  const theirs = names(git(projectDir, 'ls-tree', '-r', '--name-only', '-z', ref)).filter((file) => ADR.test(file) && !removed.has(file))
  const ours = [...names(git(projectDir, 'ls-files', '-z')), ...untracked].filter((file) => ADR.test(file) && existsSync(join(projectDir, file)))
  const all = [...new Set([...ours, ...theirs])].sort()
  const text = (file) => (ours.includes(file) ? readFileSync(join(projectDir, file), 'utf8') : git(projectDir, 'show', `${ref}:./${file}`))
  const numberOf = (file) => Number(ADR.exec(file)[1])
  const folderOf = (file) => file.slice(0, file.lastIndexOf('/'))
  return adrs.flatMap((file) => {
    const others = all.filter((other) => other !== file && folderOf(other) === folderOf(file))
    // Of two the branch adds, the second in order is named.
    const same = others.find((other) => numberOf(other) === numberOf(file) && !(adrs.includes(other) && other > file))
    const problems = []
    if (same) {
      const free = Math.max(...others.map(numberOf), numberOf(file)) + 1
      problems.push(`${file}: ADR ${ADR.exec(file)[1]} is already ${basename(same)}${ours.includes(same) ? '' : `, on ${ref}`}, so a reference to the number names two decisions. Rename yours to ${String(free).padStart(4, '0')}, and what refers to it.`)
    }
    const own = text(file)
    if (!titleOf(own)) problems.push(`${file}: no title, which the ADR is listed and cited by. Start it with "# <the decision>".`)
    if (isArchitecture(file, own)) {
      const other = others.find((each) => isArchitecture(each, text(each)) && !(adrs.includes(each) && each > file))
      if (other) problems.push(`${file}: ${basename(other)} is the architecture ADR already, and the workflow reads only the newest. Amend that one in place, or, for another decision, start this one's name and title with another word than "architecture".`)
    }
    return problems
  })
}

/** The title of the Markdown [text], its first H1 outside a fence, or null. */
const titleOf = (text) => /^#[ \t]+(\S.*)$/m.exec(text.replace(/^(```|~~~)[^]*?^\1[ \t]*$/gm, ''))?.[1] ?? null

/** Whether the ADR [file] holding [text] is an architecture ADR, by its slug or by its title less any number. */
export function isArchitecture(file, text) {
  return ARCHITECTURE.test(ADR.exec(file)[2]) || ARCHITECTURE.test((titleOf(text) ?? '').replace(/^\d+\.\s*/, ''))
}

/** What is wrong in the glossary [file] on the lines the branch [added]. */
function newGlossaryProblems(projectDir, file, added) {
  const mine = new Set(added.map(({ line }) => line))
  return glossaryProblems(readFileSync(join(projectDir, file), 'utf8'))
    .filter(({ lines }) => lines.some((line) => mine.has(line)))
    .map(({ lines, problem }) => `${file}:${lines[0]}: ${problem}`)
}

/**
 * What is wrong in the glossary [markdown], as `{ lines, problem }`, the lines it takes to be wrong:
 * a term under `## Language` the language gate can't read, a term named twice, and one another term
 * says to avoid.
 */
export function glossaryProblems(markdown) {
  const problems = []
  const lines = language(markdown)
  let defining = false
  for (const { line, text } of lines) {
    if (TERM.test(text) || text.startsWith('#')) defining = TERM.test(text)
    // A bullet after a term is its definition's.
    if (defining && /^[-*+]\s/.test(text)) continue
    // A bold start that a colon, a dash or nothing follows is meant as a term; one that prose follows is a definition's.
    const bold = /^(?:[-*+]\s+)?\*\*([^*]+)\*\*(.*)$/.exec(text)
    if (!bold || TERM.test(text) || !(/:\s*$/.test(bold[1]) || /^\s*(?:$|[:—–])|^\s+-|:\s*$/.test(bold[2]))) continue
    const name = bold[1].replace(/:\s*$/, '').trim()
    problems.push({ lines: [line], problem: `the language gate can't read the term in "${text.length > 60 ? `${text.slice(0, 60)}…` : text}", so it judges no name by it. Write "**${name}**:" on a line of its own, and the definition on the next.` })
  }
  const inside = new Set(lines.map(({ line }) => line))
  const terms = glossaryOf(markdown).filter(({ line }) => inside.has(line))
  terms.forEach(({ term, line, avoid, avoidLine }, i) => {
    const first = terms.slice(0, i).find((other) => key(other.term) === key(term))
    if (first) problems.push({ lines: [line, first.line], problem: `**${term}** is defined on line ${first.line} already. Keep one definition, or name the two concepts apart.` })
    for (const phrase of avoid) {
      const other = terms.find((each) => key(each.term) === key(phrase))
      if (other) problems.push({ lines: [avoidLine, other.line], problem: `**${term}** avoids "${phrase}", which line ${other.line} defines as a term of its own. Drop it from the list, or the term.` })
    }
  })
  return problems
}

const TERM = /^\*\*([^*]+)\*\*:\s*$/
const key = (phrase) => phrase.toLowerCase().replace(/\s+/g, ' ')

/** The terms of a CONTEXT.md, each `{ term, line, avoid, avoidLine }`, its _Avoid_ list kept to the short phrases a name could use. */
export function glossaryOf(markdown) {
  const terms = []
  markdown.split('\n').forEach((raw, i) => {
    const term = TERM.exec(raw.trim())
    if (term) terms.push({ term: term[1].trim(), line: i + 1, avoid: [], avoidLine: null })
    const avoid = /^_Avoid_:\s*(.+)$/.exec(raw.trim())
    if (!avoid || !terms.length) return
    terms.at(-1).avoidLine = i + 1
    terms.at(-1).avoid = avoid[1]
      .split(/[;,]/)
      .map((phrase) => phrase.trim().replace(/^["“'`]|["”'`.]$/g, '').replace(/^(?:a|an|the)\s+/i, ''))
      .filter((phrase) => /^[A-Za-z][A-Za-z -]*$/.test(phrase) && phrase.split(/\s+/).length <= 3)
  })
  return terms
}

/** The lines under [markdown]'s `## Language`, fences left out, each `{ line, text }`, trimmed. */
function language(markdown) {
  const lines = []
  let inside = false
  let fence = null
  markdown.split('\n').forEach((raw, i) => {
    const text = raw.trim()
    const mark = /^(```|~~~)/.exec(text)?.[1]
    if (mark && (!fence || fence === mark)) fence = fence ? null : mark
    else if (!fence && /^##?\s/.test(text)) inside = /^##\s+Language\s*$/i.test(text)
    else if (!fence && inside) lines.push({ line: i + 1, text })
  })
  return lines
}

/** The lines the branch added to [file] since [base], each `{ line, text }`: every line of an [untracked] file. */
function addedLines(projectDir, base, file, untracked) {
  if (untracked) return readFileSync(join(projectDir, file), 'utf8').split('\n').map((text, i) => ({ line: i + 1, text }))
  const lines = []
  let at = 0
  for (const line of git(projectDir, 'diff', '-U0', '--no-color', '--no-ext-diff', '--no-renames', base, '--', file).split('\n')) {
    const hunk = /^@@ -\S+ \+(\d+)/.exec(line)
    if (hunk) at = Number(hunk[1])
    else if (at && line.startsWith('+')) lines.push({ line: at++, text: line.slice(1) })
  }
  return lines
}

const names = (output) => output.split('\0').filter(Boolean)

/** The output of git with [args] in [cwd], or an error carrying git's last word. */
function git(cwd, ...args) {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (run.error) throw run.error
  if (run.status !== 0) throw new Error(`git ${args[0]}: ${run.stderr.trim().split('\n').at(-1)}`)
  return run.stdout
}

// Piped into node, it is run as `-`.
if (process.argv[1] === '-' || (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) {
  const { values } = parseArgs({ options: { base: { type: 'string' } } })
  if (!values.base) {
    process.stdout.write('usage: branch-check.mjs --base <ref>\n')
    process.exit(2)
  }
  const problems = branchProblems(process.cwd(), values.base)
  process.stdout.write(problems.length ? `branch check: ${problems.length} problem${problems.length === 1 ? '' : 's'}\n${problems.map((each) => `- ${each}\n`).join('')}` : 'branch check: clean\n')
  if (problems.length) process.exitCode = 1
}
