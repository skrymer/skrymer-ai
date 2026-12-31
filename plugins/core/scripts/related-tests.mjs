/**
 * Picks the end-to-end tests related to a change, which the sign-off's check runs in place of a pack's whole
 * end-to-end command; CI runs them all (ADR 0070). They are the tests the list of the issue's criterion parts names
 * (criterion-parts.mjs) and those the branch added or changed, a test told by its own text. A change outside every
 * test of a file, less its comments and imports, runs that file whole. A changed file the tests share, such as a fixture,
 * Playwright's config or one beside the tests of another runner of the stack's root, has the whole suite run once for each
 * content of it. Where the tests can't be picked, all run.
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { basename, join, matchesGlob, posix } from 'node:path'
import { escapeRegex } from './config.mjs'
import { provedTests } from './criterion-parts.mjs'
import { issueAt } from './session-ledger.mjs'
import { CODE, declares, filledIn, titlePattern, unescaped } from './test-runners.mjs'
import { holdsJsx, languageOf, source, testsOf } from './test-weakening.mjs'

const matches = (file, globs) => globs.some((glob) => matchesGlob(file, glob))
/** A file named as a test, as Playwright's testMatch and Vitest's include name one by default. */
const NAMED_TEST = /\.(?:test|spec)\.[cm]?[jt]sx?$/
const DOC = /\.(?:md|mdx|txt)$/

/**
 * What the check runs of the end-to-end tests of a stack marked `endToEnd` on the [branch]: `{ whole }`, why all of them run,
 * or `{ tests, pattern }`, each related one as text and the pattern `-g` picks them by, none of either when no test is
 * related. [passedOn] is what `sharedNow` gave for the last whole run that passed, or null.
 */
export function relatedTests(projectDir, branch, stack, { config, passedOn }) {
  const { root, endToEnd: { files } } = stack
  const now = sharedNow(projectDir, branch, stack, { config, passedOn })
  const fresh = Object.keys(now).filter((file) => now[file] !== passedOn?.[file])
  if (fresh.length) return { whole: `${fresh.join(' and ')} changed and no whole run has passed on ${fresh.length === 1 ? 'it' : 'them'}` }
  const issues = issueAt(projectDir)?.issues ?? []
  if (!issues.length) return { whole: "the branch names no issue, so there is no list of its criteria's parts" }
  const picked = new Map()
  const pick = (file, titles, ofTitle) => picked.set(`${file}: ${titles.join(' > ')}`, `(?:^| |/)${escapeRegex(basename(file))} ${titles.length ? `(?:.* )?${titlePattern(titles, { ofTitle, between: ' (?:.* )?' })}` : ''}`)
  const read = textsOf(projectDir, branch)
  const own = read.files.filter((file) => matches(file, files))
  // A test file here that no check runs by its own command, a marked one or a stack's, may be an end-to-end one, so it can't be left out unsaid.
  const [marked, units, further] = [config.check.map(({ endToEnd }) => endToEnd), config.test, config.runners].map((entries) => entries.flatMap((entry) => entry?.files ?? []))
  const stray = (file) => (!root || file.startsWith(`${root}/`)) && languageOf(file) === 'js' && !matches(file, marked) && (matches(file, further) || (NAMED_TEST.test(file) && !matches(file, units)))
  const unknown = branch.changed.find((file) => stray(file) && existsSync(join(projectDir, file)))
  if (unknown) return { whole: `${unknown} changed, a test file that is neither theirs nor a stack's own command's` }
  for (const issue of issues) {
    const names = provedTests(projectDir, issue)
    if (!names) return { whole: `issue ${issue} has no list of its criteria's parts` }
    for (const name of names) {
      const label = config.runners.map((each) => each.label).concat('test').find((each) => name.startsWith(`${each}: `))
      const bare = label ? name.slice(label.length + 2) : name
      const holding = [name, bare].map((each) => ({ titles: each.split(' > '), holders: own.filter((file) => declares(read.text(file), each)) })).find(({ holders }) => holders.length)
      if (holding) for (const file of holding.holders) pick(file, holding.titles)
      else if (!read.files.some((file) => !stray(file) && (declares(read.text(file), name) || declares(read.text(file), bare)))) return { whole: `"${name}", which issue ${issue}'s list names, is in no test file of theirs or of a stack's own command` }
    }
  }
  for (const file of branch.changed.filter((each) => matches(each, files) && existsSync(join(projectDir, each)))) {
    const [before, after] = [baseText(projectDir, branch, file), read.text(file)].map((text) => partsOf(text, file))
    if (before?.outside !== after.outside) pick(file, [])
    else for (const { titles, text } of after.tests) if (!before?.tests.some((old) => old.text === text)) pick(file, titles, filledIn)
  }
  return { tests: [...picked.keys()].sort().map((each) => each.replace(/: $/, ', the whole file')), pattern: [...picked.values()].join('|') }
}

/**
 * The files the end-to-end tests of a stack at [root] share that the [branch] changed, and those of [passedOn], each with a hash
 * of its content or 'gone': what its pack names, and what is in the folder of any runner's test files there. A doc is none of them.
 */
export function sharedNow(projectDir, { changed }, { root, endToEnd: { files, shared } }, { config, passedOn }) {
  const beside = config.runners.filter((runner) => runner.root === root).flatMap((runner) => runner.files).filter((glob) => languageOf(glob) === 'js')
  const all = [...shared, ...beside.map(folderOf)]
  const tests = [...files, ...beside]
  const mine = changed.filter((file) => matches(file, all) && !matches(file, tests) && !DOC.test(file))
  const contentOf = (file) => (existsSync(join(projectDir, file)) ? createHash('sha256').update(readFileSync(join(projectDir, file))).digest('hex') : 'gone')
  return Object.fromEntries([...new Set([...mine, ...Object.keys(passedOn ?? {})])].sort().map((file) => [file, contentOf(file)]))
}

/** Everything in the deepest folder a [glob] names before its first wildcard. */
const folderOf = (glob) => posix.join(posix.dirname(glob.replace(/[*?[{(!].*$/, '_')), '**')

/** The project's `files` that can declare a test, and the `text` of one, read once. */
function textsOf(projectDir, { git }) {
  const files = git('-C', projectDir, '-c', 'core.quotePath=false', 'ls-files', '--cached', '--others', '--exclude-standard', '--deduplicate').split('\n')
  const texts = new Map()
  const text = (file) => {
    if (!texts.has(file)) texts.set(file, readFileSync(join(projectDir, file), 'utf8'))
    return texts.get(file)
  }
  return { files: files.filter((file) => CODE.test(file) && existsSync(join(projectDir, file))), text }
}

/** The text of [file] where the branch left the default one, or null when it wasn't there. */
function baseText(projectDir, { git, base }, file) {
  try {
    return git('-C', projectDir, 'show', `${base}:./${file}`)
  } catch {
    return null
  }
}

/** An import statement in code whose strings are blanked. */
const IMPORT = /^[ \t]*import\b(?!\s*[(.])[^'";]*(['"])[^'"\n]*\1(?:\s*with\s*\{[^}]*\})?/gm

/**
 * The [text] of a test file at [path] as its `tests`, each with its `titles` and its own `text`, and what is `outside` them all,
 * less comments, imports and the space between, null for no text. A test no literal names whole is outside, since `-g` can't pick it.
 */
function partsOf(text, path) {
  if (text === null) return null
  const { code, strings, others } = source(text, languageOf(path), holdsJsx(path))
  const tests = testsOf(text, languageOf(path), holdsJsx(path)).filter(({ computed }) => !computed).map(({ titles, start, end }) => ({ titles: titles.map(unescaped), text: text.slice(start, end), start, end }))
  const skipped = [...tests, ...[...code.matchAll(IMPORT)].map(({ 0: { length }, index }) => ({ start: index, end: index + length }))]
  let outside = ''
  for (let i = 0; i < text.length; i++) {
    const past = skipped.find(({ start }) => start === i)?.end ?? (strings.get(i) ?? others.get(i))?.end
    if (past === undefined) outside += /[\s;]/.test(code[i]) ? '' : code[i]
    else {
      if (!skipped.some(({ start }) => start === i)) outside += text.slice(i, past)
      i = past - 1
    }
  }
  return { tests, outside }
}
