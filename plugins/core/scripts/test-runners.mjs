/**
 * Works out which test runner runs a test, for the red-proof recorder (ADR 0063). A stack has its
 * `test` command, and a pack or stack may declare further runners beside it (`testRunners`), each
 * with the globs of the files that declare its tests, as a pack gives its own command's (`testFiles`). The runner is the one whose test files declare
 * the name. A name in none of them goes to the stack's own command, as before there were others, since
 * a title built at run time is in no file. Two that hold it are never chosen between, but a runner the project
 * declares for a file stands in for a pack's there, whatever its name.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, matchesGlob } from 'node:path'
import { DEFAULT_RUNNER, escapeRegex, stackHolding } from './config.mjs'

/** Files that can declare a test. */
export const CODE = /\.(?:[cm]?[jt]sx?|kt|java)$/

/** Those of the [further] runners that run the test file at [path]: the project's own where it declares one for the file, else the packs'. */
function runningIn(further, path) {
  const having = further.filter((runner) => runner.files.some((glob) => matchesGlob(path, glob)))
  return having.some(({ declared }) => declared) ? having.filter(({ declared }) => declared) : having
}

/** The further runners of [config] less each pack's whose every test file among the project's [files] the project's own runs. */
export function runnersInUse(config, files) {
  const further = config?.runners ?? []
  const running = new Set(files.flatMap((path) => runningIn(further, path)))
  return further.filter((runner) => running.has(runner) || !files.some((path) => runner.files.some((glob) => matchesGlob(path, glob))))
}

/**
 * What runs the test a ledger or a fix names [test], where the mutation is of [file]: `{ runner, name, unrun }`,
 * or `{ shared }`, the runners that each hold the name and the first file of each. [files] are the
 * project's, from [projectDir], as [file] is. The runner is a `config.runners` or `config.test` entry with its
 * `label`, `declared` when it is the project's own, undefined when the stack holding [file] has no command and no other runner declares the test. [test] may put
 * a runner's label before the name, `playwright: cart > pays`, which settles it. `unrun` is a file declaring the test
 * that is no runner's, or undefined.
 */
export function runnerFor(config, projectDir, files, { test, file }) {
  const stack = stackHolding(config, file)
  const own = stack && { ...stack, label: DEFAULT_RUNNER }
  const further = config?.runners ?? []
  const furthers = (path) => runningIn(further, path)
  // The stack whose own command runs the tests in the file at [path], by its pack's globs.
  const ownerOf = (path) => {
    const holder = stackHolding(config, path)
    return holder?.files?.some((glob) => matchesGlob(path, glob)) ? holder : undefined
  }
  const holding = (name) => {
    const holders = new Map()
    const unrun = []
    for (const path of files.filter((each) => CODE.test(each) && existsSync(join(projectDir, each)))) {
      if (!declares(readFileSync(join(projectDir, path), 'utf8'), name)) continue
      const runners = furthers(path)
      const owner = ownerOf(path)
      if (!runners.length && owner && owner === stack) runners.push(own)
      for (const runner of runners) if (!holders.has(runner)) holders.set(runner, path)
      // One that another stack's command runs has its runner, though it can't prove a mutation here.
      if (!runners.length && !owner) unrun.push(path)
    }
    return { holders, unrun }
  }
  const { holders, unrun } = holding(test)
  // The stack's own command may run a file its pack doesn't expect tests in, so it could hold the name too.
  const maybeOwn = stack && unrun.find((path) => stackHolding(config, path) === stack)
  if (holders.size && !holders.has(own) && maybeOwn) holders.set(own, maybeOwn)
  if (holders.size > 1) return { shared: [...holders].map(([{ label }, path]) => ({ label, path })) }
  if (holders.size) return { runner: [...holders.keys()][0], name: test }
  const named = [own, ...further].find((runner) => runner && test.startsWith(`${runner.label}: `))
  if (named) return { runner: named, name: test.slice(named.label.length + 2) }
  return { runner: own, name: test, unrun: unrun[0] }
}

/** A [title] as its source gives it, as a pattern: what a runner fills in is any text. */
export const filledIn = (title) => title.split(new RegExp(FILLED.source, 'g')).map(escapeRegex).join('.+')

/** What a test's name matches as Playwright's `-g` sees it, for `{testTitle}`: its [titles], each a pattern by [ofTitle] and followed by its tags, joined by spaces, or by [between]. */
export function titlePattern(titles, { ofTitle = escapeRegex, between = '(?: > | )' } = {}) {
  const tags = '(?: @\\S+)*'
  return `${titles.map(ofTitle).join(`${tags}${between}`)}${tags}$`
}

/** Whether the source [text] declares the test [name], as a runner names it: describe titles and its own joined by " > ", or its class and method. */
export function declares(text, name) {
  return declaresTitles(text, name.split(' > ')) || declaresMethod(text, name)
}

/** The text given first to each call in a source, as a describe block's or a test's title is; `declaring` says which calls have one. */
const TITLE = /\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`)/g
/** What a runner fills in a title: a template's expression, and the placeholders of `test.each`. */
const FILLED = /\$\{[^}]*\}|%[sdifjop#]|\$[A-Za-z_][\w.]*/

/** What ends just before the bracket of a call to `test`, `it` or `describe`, or a variant such as `test.describe.only`, its type arguments included. */
const TEST_CALL = /(?<![\w$.])(?:test|it|describe)(?:\.\w+)*(?:<[^()]*>)?$/
/** Bracketed text, two brackets deep. */
const BRACKETED = '[([{](?:[^()[\\]{}]|[([{](?:[^()[\\]{}]|[([{][^()[\\]{}]*[)\\]}])*[)\\]}])*[)\\]}]'
/** The start of a function written out as an argument. */
const FUNCTION = new RegExp(`(?:async\\b\\s*)?(?:function\\b|(?:\\w+|(?:<[^()]*>\\s*)?${BRACKETED.replace('[([{]', '\\(')}(?:\\s*:[^=,]+)?)\\s*=>)`, 'y')
/** Any other argument. */
const ARGUMENT = new RegExp(`(?:[^,()[\\]{}]|${BRACKETED})+`, 'y')
const COMMA = /\s*,\s*/y

/**
 * Whether the call in [text] whose bracket is at [bracket], its first argument text ending at [end], declares a test: one to
 * `test`, `it` or `describe`, or any given a function after its title, as a project's own wrapper of them is, and the second
 * call of `test.each(…)(…)`. An event's handler is given so too, which at worst asks for the runner.
 */
function declaring(text, bracket, end) {
  if (TEST_CALL.test(text.slice(Math.max(0, bracket - 200), bracket))) return true
  const at = (pattern, from) => {
    pattern.lastIndex = from
    return pattern.test(text) ? pattern.lastIndex : 0
  }
  for (let next = at(COMMA, end); next; next = at(COMMA, next)) {
    if (at(FUNCTION, next)) return true
    next = at(ARGUMENT, next)
    if (!next) return false
  }
  return false
}

/** The characters an escape stands for by a letter; any other but `x` and `u` stands for itself. */
const ESCAPES = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' }
/** The [text] between a literal's quotes as the program reads it. */
export const unescaped = (text) =>
  text.replace(/\\(?:x([\da-fA-F]{2})|u([\da-fA-F]{4})|u\{(0*(?:10|[\da-fA-F])?[\da-fA-F]{1,4})\}|(.))/g, (_, byte, unit, point, char) => (char === undefined ? String.fromCodePoint(parseInt(byte ?? unit ?? point, 16)) : (ESCAPES[char] ?? char)))

/** Whether [text] gives each of [titles] to a call that declares a test or a block of them, one after another, a title's filled-in parts taken as any text. */
function declaresTitles(text, titles) {
  let next = 0
  for (const { 0: call, 1: single, 2: double, 3: template, index } of text.matchAll(TITLE)) {
    if (!declaring(text, index, index + call.length)) continue
    const title = unescaped(single ?? double ?? template)
    const parts = title.split(new RegExp(FILLED.source, 'g'))
    // A title that is all filled in says nothing about which test it is.
    const fits = title === titles[next] || (parts.length > 1 && /\w/.test(parts.join('')) && new RegExp(`^${parts.map(escapeRegex).join('.+')}$`).test(titles[next]))
    if (fits && ++next === titles.length) return true
  }
  return false
}

/** Whether [text] declares [name] as `<package>.<Class>.<method>`, a nested class after a dot or a `$`, the package left out or whole. */
function declaresMethod(text, name) {
  const parts = name.replace(/\([^()]*\)$/, '').split(/[.$]/)
  const isClass = (part) => /^\w+$/.test(part) && new RegExp(`\\b(?:class|object|interface|record)\\s+${part}\\b`).test(text)
  const first = parts.findIndex(isClass)
  if (first < 0) return false
  const inPackage = parts.slice(0, first).join('.')
  if (inPackage && inPackage !== /^\s*package\s+([\w.]+)/m.exec(text)?.[1]) return false
  const rest = parts.slice(first)
  const method = isClass(rest.at(-1)) ? null : rest.pop()
  return rest.every(isClass) && (method === null || text.includes(`\`${method}\``) || new RegExp(`(?<![\\w.])${escapeRegex(method)}\\s*\\(`).test(text))
}
