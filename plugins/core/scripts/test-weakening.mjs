#!/usr/bin/env node
/**
 * Lists each existing test the branch weakened, so the sign-off rows it as fix-or-justify before
 * any judge reads the change (ADR 0048).
 *
 *   node test-weakening.mjs [--label <n>]
 *
 * It diffs every test file the branch changed since its merge base with origin's default branch,
 * committed or not, against the base, and reports, with file:line, each test that existed on the
 * base and that the branch:
 *
 *   deleted            removed, or renamed with its body changed: no test of its name or body remains
 *   skipped            skipped more than it was: by a skip, todo or fixme form, a condition, an
 *                      assumption, or a focus (`.only`, `fit`) on another test of its file
 *   fewer-assertions   holds fewer assertions than it did
 *   loosened           swapped a matcher for a looser one, by the rules in LOOSENINGS
 *   tolerance          raised a numeric tolerance
 *
 * A test is matched to its version on the branch by its name within the same file, then by its
 * body anywhere, then by its name in another file, so a test moved or renamed without change is no
 * finding, and neither is a new test. A test always skipped on the base is never reported
 * deleted; one skipped only under a condition is.
 *
 * The forms it reads are Vitest, Jest, Playwright and node:test (node:assert) for JS and TS, JSX
 * included outside `.ts` files, and JUnit 5 (with JUnit 4's
 * `@Ignore`), AssertJ, kotest and MockK for Kotlin; the lists below are the documented set. Test
 * files are told by TEST_FILES. It prints each finding and writes them, one per line with no
 * header, to `skrymer-ai/sign-off/test-weakening[-<label>].tsv` in the repo's git dir, beside the
 * printed output as a `.log`, so the pack's source row (`weakened <tsv>`) is counted against it.
 * It logs a `test-weakening` event (events.mjs). Findings never fail it: each is a pack row.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { changedOnBranch } from './branch.mjs'
import { logEvent } from './events.mjs'

const SCRIPT = fileURLToPath(import.meta.url)

/** A test file, by the JS/TS and Kotlin conventions: `*.test.*`/`*.spec.*`, `__tests__/`, a Gradle test source set, `*Test.kt`/`*Tests.kt`/`*Spec.kt`/`*IT.kt`. */
export const TEST_FILES = [
  /\.(?:test|spec)\.[cm]?[jt]sx?$/,
  /(?:^|\/)__tests__\/.+\.[cm]?[jt]sx?$/,
  /(?:^|\/)src\/[^/]*[tT]est[^/]*\/.+\.kts?$/,
  /(?:Test|Tests|Spec|IT)\.kts?$/,
]

export const isTestFile = (path) => TEST_FILES.some((pattern) => pattern.test(path))
export const languageOf = (path) => (/\.kts?$/.test(path) ? 'kotlin' : 'js')
/** Whether the file at [path] may hold JSX; in a plain `.ts` file a `<` before a name is a type. */
export const holdsJsx = (path) => languageOf(path) === 'js' && !/\.[cm]?ts$/.test(path)

/**
 * The matcher swaps that loosen a test: a [from] matcher fewer and a [to] matcher more in the
 * same test. A rule with no [from] fires on a [to] matcher added. JS names are Vitest/Jest/Playwright
 * matchers (`not.` kept, `resolves.`/`rejects.` dropped), `expect` and `expect.soft` for the
 * assertion itself, and node:assert's `assert.<method>` (bare `assert` read as `assert.ok`, and
 * the legacy names read as strict in a file importing `node:assert/strict`); Kotlin names are AssertJ chain calls,
 * JUnit `assert*` functions and kotest `should*` matchers. `throws<X>` is a thrown type checked,
 * `throws<any>` any throwable.
 */
export const LOOSENINGS = [
  {
    kind: 'exact value → presence or truthiness',
    from: ['toBe', 'toEqual', 'toStrictEqual', 'toMatchObject', 'toHaveLength', 'toMatchSnapshot', 'toMatchInlineSnapshot', 'toHaveText', 'toHaveValue', 'toHaveCount', 'toHaveURL', 'toHaveTitle', 'toHaveAttribute', 'assert.equal', 'assert.strictEqual', 'assert.deepEqual', 'assert.deepStrictEqual', 'assert.match', 'isEqualTo', 'isSameAs', 'containsExactly', 'containsOnly', 'hasSize', 'hasMessage', 'assertEquals', 'assertSame', 'assertArrayEquals', 'assertIterableEquals', 'assertLinesMatch', 'shouldBe', 'shouldContainExactly', 'shouldHaveSize', 'shouldBeEqualToComparingFields', 'shouldHaveMessage'],
    to: ['toBeDefined', 'toBeTruthy', 'toBeFalsy', 'not.toBeNull', 'not.toBeUndefined', 'toBeVisible', 'toBeAttached', 'toBeInstanceOf', 'expect.anything', 'expect.any', 'assert.ok', 'assert.doesNotThrow', 'assert.doesNotReject', 'isNotNull', 'isNotEmpty', 'isNotBlank', 'isInstanceOf', 'assertNotNull', 'assertDoesNotThrow', 'shouldNotBeNull', 'shouldNotBe null', 'shouldNotBeEmpty', 'shouldNotBeBlank', 'shouldBeInstanceOf', 'shouldBeTypeOf'],
  },
  { kind: 'exact value → a boolean', from: ['assertEquals', 'assertSame', 'isEqualTo', 'shouldBe'], to: ['assertTrue', 'assertFalse', 'isTrue', 'isFalse', 'shouldBeTrue', 'shouldBeFalse'] },
  {
    kind: 'exact value → not some other value',
    from: ['toBe', 'toEqual', 'toStrictEqual', 'toHaveText', 'toHaveValue', 'toHaveLength', 'toHaveCount', 'toHaveURL', 'toHaveTitle', 'assert.equal', 'assert.strictEqual', 'assert.deepEqual', 'assert.deepStrictEqual', 'isEqualTo', 'hasSize', 'containsExactly', 'assertEquals', 'shouldBe', 'shouldHaveSize', 'shouldContainExactly'],
    to: ['not.toBe', 'not.toEqual', 'not.toStrictEqual', 'not.toHaveText', 'not.toHaveValue', 'not.toHaveLength', 'not.toHaveCount', 'not.toHaveURL', 'not.toHaveTitle', 'assert.notEqual', 'assert.notStrictEqual', 'assert.notDeepEqual', 'assert.notDeepStrictEqual', 'isNotEqualTo', 'assertNotEquals', 'shouldNotBe', 'shouldNotHaveSize'],
  },
  { kind: 'strict equality → loose equality', from: ['toStrictEqual', 'assert.strictEqual', 'assert.deepStrictEqual'], to: ['toEqual', 'assert.equal', 'assert.deepEqual'] },
  { kind: 'a hard assertion → a soft one', from: ['expect'], to: ['expect.soft'] },
  {
    kind: 'exact value → range',
    from: ['toBe', 'toEqual', 'toStrictEqual', 'toHaveLength', 'toHaveCount', 'isEqualTo', 'hasSize', 'assertEquals', 'shouldBe', 'shouldHaveSize'],
    to: ['toBeGreaterThan', 'toBeGreaterThanOrEqual', 'toBeLessThan', 'toBeLessThanOrEqual', 'toBeCloseTo', 'isGreaterThan', 'isGreaterThanOrEqualTo', 'isLessThan', 'isLessThanOrEqualTo', 'isBetween', 'isStrictlyBetween', 'isCloseTo', 'isPositive', 'isNotNegative', 'hasSizeGreaterThan', 'hasSizeGreaterThanOrEqualTo', 'hasSizeLessThan', 'hasSizeBetween', 'shouldBeGreaterThan', 'shouldBeGreaterThanOrEqual', 'shouldBeLessThan', 'shouldBeLessThanOrEqual', 'shouldBeBetween', 'shouldBeInRange', 'shouldBePositive', 'shouldHaveAtLeastSize', 'shouldHaveAtMostSize'],
  },
  {
    kind: 'whole value → part of it',
    from: ['toEqual', 'toStrictEqual', 'assert.deepEqual', 'assert.deepStrictEqual'],
    to: ['toMatchObject', 'expect.objectContaining', 'expect.arrayContaining', 'assert.partialDeepStrictEqual'],
  },
  {
    kind: 'exact value → part of it',
    from: ['toHaveText', 'toBe', 'toEqual', 'toStrictEqual', 'toHaveValue', 'assert.equal', 'assert.strictEqual', 'assert.deepEqual', 'assert.deepStrictEqual', 'isEqualTo', 'containsExactly', 'containsOnly', 'hasMessage', 'assertEquals', 'shouldBe', 'shouldContainExactly', 'shouldHaveMessage'],
    to: ['toContainText', 'toContain', 'toContainEqual', 'toMatch', 'expect.stringContaining', 'expect.stringMatching', 'assert.match', 'contains', 'containsAll', 'containsAnyOf', 'containsSubsequence', 'containsExactlyInAnyOrder', 'startsWith', 'endsWith', 'hasMessageContaining', 'hasMessageStartingWith', 'isEqualToIgnoringCase', 'isEqualToIgnoringWhitespace', 'containsIgnoringCase', 'matches', 'shouldContain', 'shouldContainAll', 'shouldContainExactlyInAnyOrder', 'shouldStartWith', 'shouldEndWith', 'shouldContainIgnoringCase', 'shouldMatch'],
  },
  {
    kind: 'call checked by its arguments or count → called at all',
    from: ['toHaveBeenCalledWith', 'toHaveBeenCalledTimes', 'toHaveBeenLastCalledWith', 'toHaveBeenNthCalledWith', 'toHaveBeenCalledOnce', 'toHaveBeenCalledExactlyOnceWith', 'toBeCalledWith', 'toBeCalledTimes'],
    to: ['toHaveBeenCalled', 'toBeCalled'],
  },
  { kind: 'a specific error → any error', from: ['toThrow(…)', 'assert.throws(…)', 'assert.rejects(…)', 'throws<specific>'], to: ['toThrow()', 'assert.throws()', 'assert.rejects()', 'throws<any>'] },
  {
    kind: 'a wildcard or ignored field added',
    from: null,
    to: ['expect.anything', 'expect.any', 'ignoringFields', 'ignoringFieldsMatchingRegexes', 'ignoringFieldsOfTypes', 'ignoringCollectionOrder', 'ignoringActualNullFields', 'ignoringExpectedNullFields', 'ignoringAllOverriddenEquals', 'shouldBeEqualToIgnoringFields'],
  },
]

/**
 * The numeric tolerances it compares, each by the largest value in a test: raised is looser,
 * except `toBeCloseTo`'s digits (2 when not given), where fewer is looser. An absent tolerance
 * reads as [absent], on either side; one with no default compares only when both sides have it.
 * Playwright's keys are read in a screenshot or snapshot matcher's options, AssertJ's as an
 * argument of an assertion (`isCloseTo(3.0, within(0.01))`), kotest's `plusOrMinus` anywhere.
 */
export const TOLERANCES = {
  maxDiffPixels: { absent: 0 },
  maxDiffPixelRatio: { absent: 0 },
  threshold: { absent: 0.2 },
  within: { absent: 0 },
  offset: { absent: 0 },
  byLessThan: { absent: 0 },
  withinPercentage: { absent: 0 },
  withPercentage: { absent: 0 },
  withPrecision: { absent: 0 },
  plusOrMinus: { absent: 0 },
  'toBeCloseTo digits': { fewerIsLooser: true },
}

/** The AssertJ chain calls that configure or navigate an assertion rather than make one. */
const ASSERTJ_NAVIGATION = /^(?:as|describedAs|withFailMessage|overridingErrorMessage|using\w*|ignoring\w*|extracting\w*|element|first|last|singleElement|asString|asList|asInstanceOf|withPrecision|withThreadDumpOnError|withRepresentation|comparingOnlyFields|filteredOn\w*|flatExtracting|map|rootCause|cause|returns?ToString)$/

// ---- reading source

/**
 * [text] as code: each comment blanked and each string literal's content blanked with its
 * delimiters kept, so nothing in either reads as code, plus each string's value by its start, and the
 * same for each other literal: a JS regex and a stretch of JSX text. What opens and never closes is no
 * code to the end of the file: [lost] is where the first of those starts, or the text's length. A `<` that would
 * open a JSX element that never closes is a type's, as in `<T>(x: T) => T`, so it is read again as one, its place in [types].
 */
function scan(text, lang, jsx = lang === 'js', types = new Set()) {
  const code = text.split('')
  const strings = new Map()
  const others = new Map()
  let lost = text.length
  const blank = (from, to) => {
    for (let k = from; k < to; k++) if (code[k] !== '\n') code[k] = ' '
  }
  let prev = ''
  let prevAt = -1
  let word = ''
  // Open JSX elements and the `{…}` expressions inside them, innermost last.
  const frames = []
  let i = 0
  while (i < text.length) {
    const c = text[i]
    const next = text[i + 1]
    const frame = frames.at(-1)
    if (frame?.jsx) {
      i = jsxStep(text, i, frames, frame, code, strings, others, lang)
      if (!frames.includes(frame)) (prev = ')'), (word = '')
      // An expression starts here, whatever stood before the element.
      else if (frames.at(-1) !== frame) (prev = '{'), (prevAt = i - 1), (word = '')
      continue
    }
    if (frame && c === '{') frame.braces++
    else if (frame && c === '}' && --frame.braces === 0) {
      frames.pop()
      i++
      continue
    }
    if (jsx && c === '<' && /[A-Za-z>]/.test(next ?? '') && !types.has(i) && !typeParameters(text, i) && (prev === '' || '(,=:[!&|?{};'.includes(prev) || (prev === '>' && text[prevAt - 1] === '=') || JSX_AFTER.has(word))) {
      frames.push({ jsx: true, depth: 1, inTag: true, start: i })
      i++
      continue
    }
    const regex = lang === 'js' && c === '/' && !isPostfix(text, prevAt) && (prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev) || REGEX_AFTER.has(word)) ? regexEnd(text, i) : null
    if (c === '/' && next === '/') {
      const end = text.indexOf('\n', i)
      const e = end === -1 ? text.length : end
      blank(i, e)
      i = e
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2)
      if (end === -1) lost = Math.min(lost, i)
      const e = end === -1 ? text.length : end + 2
      blank(i, e)
      i = e
    } else if (lang === 'kotlin' && text.startsWith('"""', i)) {
      const end = text.indexOf('"""', i + 3)
      if (end === -1) lost = Math.min(lost, i)
      const e = end === -1 ? text.length : end + 3
      strings.set(i, { end: e, value: text.slice(i + 3, e - 3), quote: '"' })
      blank(i + 3, e - 3)
      prev = '"'
      i = e
    } else if (c === '"' || c === "'" || c === '`') {
      const e = stringEnd(text, i, c, lang)
      if (c === '`' && (e === i + 1 || text[e - 1] !== c)) lost = Math.min(lost, i)
      strings.set(i, { end: e, value: text.slice(i + 1, e - 1), quote: c })
      blank(i + 1, e - 1)
      prev = c
      word = ''
      i = e
    } else if (regex) {
      others.set(i, { end: regex, value: text.slice(i, regex) })
      blank(i + 1, regex - 1)
      prev = '/'
      word = ''
      i = regex
    } else {
      if (/[\w$]/.test(c)) word = prevAt === i - 1 && /[\w$]/.test(prev) ? word + c : prev === '.' ? `.${c}` : c
      else if (!/\s/.test(c)) word = ''
      if (!/\s/.test(c)) (prev = c), (prevAt = i)
      i++
    }
  }
  const open = frames.findLast((frame) => frame.jsx)
  if (open) return scan(text, lang, jsx, types.add(open.start))
  return { code: code.join(''), strings, others, lost }
}

/**
 * Whether the `<` at [at] in [text] opens a generic arrow's type parameters, told from a JSX element as TypeScript tells them in
 * a .tsx file (isParenthesizedArrowFunctionExpression, https://github.com/microsoft/TypeScript/blob/main/src/compiler/parser.ts).
 */
const typeParameters = (text, at) => {
  TYPE_PARAMETERS.lastIndex = at
  return TYPE_PARAMETERS.test(text)
}
const TYPE_PARAMETERS = /<\s*(?:const\s+)?[\w$]+\s*(?:[,=]|extends\b(?!\s*[=>/]))/y

/** Whether the operator ending at [at] in [text] follows its value, as `i++` and `total!` do, so a slash after it divides. */
const isPostfix = (text, at) => /[\w$)\]](?:\+\+|--|!)$/.test(text.slice(Math.max(0, at - 2), at + 1))

/** The keywords a JS regex literal may follow, where `/` is no division. */
const REGEX_AFTER = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await', 'instanceof'])
/** The keywords a JSX element may follow. */
const JSX_AFTER = new Set(['return', 'yield', 'await', 'case', 'default', 'else', 'do'])

/**
 * One step through the JSX element [frame] at [i]: its text is blanked, since an apostrophe in it
 * is no quote, its attribute strings are read as strings, its tag's type arguments and comments passed over, and a `{` opens an expression read as
 * code. Returns where the next step starts; the frame is popped once its outermost tag closes.
 */
function jsxStep(text, i, frames, frame, code, strings, others, lang) {
  const c = text[i]
  if (c === '{') {
    frames.push({ braces: 1 })
    return i + 1
  }
  if (!frame.inTag) {
    if (c === '<') {
      frame.inTag = true
      if (text[i + 1] === '/') {
        frame.depth--
        return i + 2
      }
      frame.depth++
      return i + 1
    }
    let e = i
    for (; e < text.length && text[e] !== '<' && text[e] !== '{'; e++) if (code[e] !== '\n') code[e] = ' '
    const value = text.slice(i, e).trim().replace(/\s+/g, ' ')
    if (value) others.set(i, { end: e, value })
    return e
  }
  if (c === '"' || c === "'") {
    const e = stringEnd(text, i, c, lang)
    strings.set(i, { end: e, value: text.slice(i + 1, e - 1), quote: c })
    for (let k = i + 1; k < e - 1; k++) if (code[k] !== '\n') code[k] = ' '
    return e
  }
  if (c === '/' && (text[i + 1] === '*' || text[i + 1] === '/')) {
    const end = text[i + 1] === '*' ? text.indexOf('*/', i + 2) + 2 : text.indexOf('\n', i)
    const e = end < i + 2 ? text.length : end
    for (let k = i; k < e; k++) if (code[k] !== '\n') code[k] = ' '
    return e
  }
  if (c === '<') {
    frame.types = (frame.types ?? 0) + 1
    return i + 1
  }
  if (c === '>' && frame.types) {
    if (text[i - 1] !== '=') frame.types--
    return i + 1
  }
  const selfClosing = c === '/' && text[i + 1] === '>'
  if (selfClosing || c === '>') {
    if (selfClosing) frame.depth--
    frame.inTag = false
    if (frame.depth === 0) frames.pop()
    return i + (selfClosing ? 2 : 1)
  }
  return i + 1
}

/** Where the string literal opened by [quote] at [i] ends, past its closing quote. */
function stringEnd(text, i, quote, lang) {
  const templated = quote === '`' ? lang === 'js' : quote === '"' && lang === 'kotlin'
  const escapes = !(lang === 'kotlin' && quote === '`')
  let k = i + 1
  while (k < text.length) {
    const c = text[k]
    if (c === '\\' && escapes) k += 2
    else if (c === quote) return k + 1
    else if (templated && c === '$' && text[k + 1] === '{') k = pastBraces(text, k + 1)
    else if (c === '\n' && quote !== '`') return k
    else k++
  }
  return text.length
}

/** Past the `}` closing the `{` at [k], counting braces alone. */
function pastBraces(text, k) {
  let depth = 0
  for (; k < text.length; k++) {
    if (text[k] === '{') depth++
    else if (text[k] === '}' && --depth === 0) return k + 1
  }
  return text.length
}

/** Past the JS regex literal opened at [i], its flags included, or null when none closes on its line, so the slash divides. */
function regexEnd(text, i) {
  let k = i + 1
  let inClass = false
  while (k < text.length && text[k] !== '\n') {
    const c = text[k]
    if (c === '\\') k += 2
    else if (c === '[') (inClass = true), k++
    else if (c === ']') (inClass = false), k++
    else if (c === '/' && !inClass) {
      k++
      while (/[a-z]/.test(text[k] ?? '')) k++
      return k
    } else k++
  }
  return null
}

/** Each bracket's partner in [code], by index, or -1. */
function brackets(code) {
  const match = new Int32Array(code.length).fill(-1)
  const stack = []
  for (let i = 0; i < code.length; i++) {
    const c = code[i]
    if (c === '(' || c === '{' || c === '[') stack.push(i)
    else if (c === ')' || c === '}' || c === ']') {
      const open = stack.pop()
      if (open !== undefined) {
        match[open] = i
        match[i] = open
      }
    }
  }
  return match
}

const skipSpace = (code, k) => {
  while (k < code.length && /\s/.test(code[k])) k++
  return k
}

/** The source file read: its code, its literals, its brackets and where each line starts. */
export function source(text, lang, jsx) {
  const { code, strings, others, lost } = scan(text, lang, jsx)
  const starts = [0]
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1)
  const lineOf = (index) => {
    let lo = 0
    let hi = starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (starts[mid] <= index) lo = mid
      else hi = mid - 1
    }
    return lo + 1
  }
  const match = brackets(code)
  const close = (open) => (match[open] < 0 ? code.length - 1 : match[open])
  return { text, code, strings, others, lost, match, close, lineOf, lang }
}

// ---- declarations

const JS_HEAD = /(?<![\w$.])(x|f)?(describe|it|test|suite|context|specify)\b/g
const JS_MODIFIERS = new Set(['skip', 'only', 'todo', 'fixme', 'each', 'concurrent', 'sequential', 'fails', 'failing', 'serial', 'parallel', 'describe', 'skipIf', 'runIf', 'for'])
const JS_CALLED = new Set(['each', 'skipIf', 'runIf', 'for'])
const JS_SKIPPING = new Set(['skip', 'todo', 'fixme', 'skipIf', 'runIf'])
const JS_MARKERS = /(?<![\w$.])(?:(testInfo|ctx|context|t|test\.info\(\s*\))\s*\.\s*(skip|fixme|todo)|(pending))\s*\(/g

/**
 * The label a skip call [label] at the `(` [open] earns from its arguments: unconditional with
 * none or `true`, `<label>(condition)` with any other first argument, and none with `false`.
 */
function conditioned({ code, close }, label, open) {
  const first = topLevelArgs(code.slice(open + 1, close(open)))[0].trim()
  if (!first || first === 'true') return label
  return first === 'false' ? null : `${label}(condition)`
}

/** The tests and groups a Vitest, Jest or Playwright file declares, and the skip calls that name none. */
function jsDeclarations(src) {
  const { code, strings, match, close } = src
  const decls = []
  const markers = []
  for (const head of code.matchAll(JS_HEAD)) {
    const words = []
    let k = head.index + head[0].length
    let call = false
    for (;;) {
      k = skipSpace(code, k)
      const modifier = code[k] === '.' && /^\.\s*([A-Za-z]+)/.exec(code.slice(k, k + 40))
      if (modifier) {
        if (!JS_MODIFIERS.has(modifier[1])) break
        words.push(modifier[1])
        k += modifier[0].length
      } else if (JS_CALLED.has(words.at(-1)) && code[k] === '`' && strings.has(k)) {
        k = strings.get(k).end
        words.push('()')
      } else if (code[k] === '(' && JS_CALLED.has(words.at(-1))) {
        k = close(k) + 1
        words.push('()')
      } else {
        call = code[k] === '('
        break
      }
    }
    if (!call) continue
    const named = words.filter((word) => word !== '()')
    const label = `${head[1] ?? ''}${head[2]}${named.map((word) => `.${word}`).join('')}`
    const skipWord = named.find((word) => JS_SKIPPING.has(word))
    const skip = head[1] === 'x' ? label : skipWord ? `${head[1] ?? ''}${head[2]}${named.slice(0, named.indexOf(skipWord) + 1).map((word) => `.${word}`).join('')}` : null
    const literal = strings.get(skipSpace(code, k + 1))
    if (!literal) {
      const conditional = skip && (JS_CALLED.has(skipWord) ? skip : conditioned(src, skip, k))
      if (conditional) markers.push({ at: head.index, label: conditional })
      continue
    }
    const group = ['describe', 'suite', 'context'].includes(head[2]) || named.includes('describe')
    const after = code[skipSpace(code, literal.end)]
    const bodyless = after === ')'
    const focus = head[1] === 'f' || named.includes('only') ? label : null
    decls.push({ kind: group ? 'group' : 'test', name: literal.value, start: head.index, end: close(k) + 1, bodyStart: literal.end, computed: !(bodyless || after === ',') || /\$\{[^}]*\{/.test(literal.value), focus, skip: skip ?? optionSkip(src, literal.end) ?? (bodyless && !group ? `${label} with no body` : null) })
  }
  for (const marker of code.matchAll(JS_MARKERS)) {
    const label = marker[3] ?? `${marker[1].replace(/\(\s*\)/, '()')}.${marker[2]}`
    const conditional = marker[3] ? label : conditioned(src, label, marker.index + marker[0].length - 1)
    if (conditional) markers.push({ at: marker.index, label: conditional })
  }
  return { decls, markers }
}

/** The skip an options object after a test's name gives, `{ skip: true }` or `{ todo: condition }` as Vitest and node:test take it, or null. */
function optionSkip({ code, close }, nameEnd) {
  const comma = skipSpace(code, nameEnd)
  const open = skipSpace(code, comma + 1)
  if (code[comma] !== ',' || code[open] !== '{') return null
  const option = /[{,]\s*(skip|todo)\s*:\s*([^,}]*)/.exec(code.slice(open, close(open) + 1))
  if (!option) return null
  const value = option[2].trim()
  if (value === 'false') return null
  return `{ ${option[1]}: ${value === 'true' || /^['"`]/.test(value) ? 'true' : 'condition'} }`
}

const KT_TEST_ANNOTATIONS = /^(?:Test|ParameterizedTest|RepeatedTest|TestFactory|TestTemplate)$/
const KT_SKIP_ANNOTATIONS = /^(?:Disabled\w*|Ignore|Ignored|Enabled(?:If|On|For)\w*)$/
const KT_MODIFIERS = new Set(['private', 'internal', 'public', 'protected', 'open', 'override', 'suspend', 'inner', 'data', 'abstract', 'final', 'inline'])
const KT_TEST_WORDS = new Set(['test', 'it', 'should', 'expect', 'scenario', 'then', 'Then'])
const KT_GROUP_WORDS = new Set(['context', 'describe', 'given', 'Given', 'when', 'When', 'and', 'And', 'feature', 'Feature'])
const KT_CALL = /(?<![\w.`])(x?)(test|it|should|expect|scenario|then|Then|context|describe|given|Given|When|and|And|feature|Feature)\s*\(/g
const KT_WORD_GROUPS = new Set(['should', 'When', 'when', 'xshould', 'xWhen'])
const KT_MARKERS = /(?<![\w.])(assume(?:True|False|That|NotNull)?|Assumptions\s*\.\s*assume\w*)\s*\(/g
const KT_DECLARES = new Set(['fun', 'class', 'val', 'var', 'object', 'interface', 'enum', 'import', 'package'])

/** The annotations before the declaration at [at], read back over modifiers and other annotations. */
function annotationsBefore({ code, match }, at) {
  const found = []
  let k = at - 1
  const wordEndingAt = (end) => {
    let start = end
    while (start >= 0 && /[\w.]/.test(code[start])) start--
    return start === end ? null : { start: start + 1, name: code.slice(start + 1, end + 1).split('.').at(-1) }
  }
  for (;;) {
    while (k >= 0 && /\s/.test(code[k])) k--
    if (k < 0) break
    let end = k
    if (code[k] === ')' && match[k] >= 0) {
      end = match[k] - 1
      while (end >= 0 && /\s/.test(code[end])) end--
    }
    const word = wordEndingAt(end)
    if (!word) break
    if (code[word.start - 1] === '@') {
      found.push(word.name)
      k = word.start - 2
    } else if (end === k && KT_MODIFIERS.has(word.name)) k = word.start - 1
    else break
  }
  return found
}

/** The tests and groups a JUnit or kotest file declares, and the assumptions that skip one. */
function kotlinDeclarations(src) {
  const { code, strings, close } = src
  const decls = []
  // JUnit: an annotated fun, its name a backticked literal or a word.
  for (const fun of code.matchAll(/\bfun\s+(?:<[^>{}()]*>\s*)?(?:[\w.]+\.)?/g)) {
    let k = fun.index + fun[0].length
    let name
    if (code[k] === '`' && strings.has(k)) {
      name = strings.get(k).value
      k = strings.get(k).end
    } else {
      const word = /^\w+/.exec(code.slice(k))
      if (!word) continue
      name = word[0]
      k += word[0].length
    }
    k = skipSpace(code, k)
    if (code[k] !== '(') continue
    const annotations = annotationsBefore(src, fun.index)
    if (!annotations.some((a) => KT_TEST_ANNOTATIONS.test(a))) continue
    const after = close(k) + 1
    const rest = /^\s*(?::\s*[\w.<>?, *]+)?\s*(?:=\s*[^\n{]*)?\{/.exec(code.slice(after, after + 400))
    const brace = rest ? after + rest[0].length - 1 : -1
    const end = brace >= 0 ? close(brace) + 1 : (code.indexOf('\n', after) + 1 || code.length)
    const skip = annotations.find((a) => KT_SKIP_ANNOTATIONS.test(a))
    decls.push({ kind: 'test', name, start: fun.index, end, bodyStart: after, skip: skip ? `@${skip}` : null })
  }
  // A class or object: its header, any supertype call (a kotest spec's lambda), and its body.
  for (const type of code.matchAll(/\b(?:class|object)\s+(\w+)/g)) {
    let k = type.index + type[0].length
    let end = k
    for (;;) {
      k = skipSpace(code, k)
      const word = /^\w+/.exec(code.slice(k))
      if (code[k] === '(') end = k = close(k) + 1
      else if (code[k] === '{') {
        end = close(k) + 1
        break
      } else if (word && !KT_DECLARES.has(word[0])) k += word[0].length
      else if (/[:,.<>?*]/.test(code[k] ?? '')) k++
      else break
    }
    const skip = annotationsBefore(src, type.index).find((a) => KT_SKIP_ANNOTATIONS.test(a))
    decls.push({ kind: 'group', name: type[1], start: type.index, end, bodyStart: end, skip: skip ? `@${skip}` : null })
  }
  // kotest: a style function called with a name and a lambda, as a word or backticked.
  const calls = [...code.matchAll(KT_CALL)].map((m) => ({ at: m.index, x: m[1], word: m[2], open: m.index + m[0].length - 1 }))
  for (const [at, { value, end, quote }] of strings) {
    const named = quote === '`' && /^(x?)(when|When|then|Then|given|Given|and|And)$/.exec(value)
    const open = skipSpace(code, end)
    if (named && code[open] === '(') calls.push({ at, x: named[1], word: named[2], open })
  }
  for (const { at, x, word, open } of calls) {
    const literal = strings.get(skipSpace(code, open + 1))
    if (!literal || literal.quote !== '"') continue
    const lambda = kotestLambda(src, close(open) + 1)
    if (!lambda) continue
    decls.push(kotestDecl(KT_GROUP_WORDS.has(word) ? 'group' : 'test', literal, at, lambda, x ? `x${word}` : null))
  }
  // kotest: a string invoked (StringSpec, FreeSpec's leaf, WordSpec's leaf), or a group by `-` or `should`.
  for (const [at, literal] of strings) {
    if (literal.quote !== '"' || !/[{};(]/.test(code.slice(0, at).trimEnd().at(-1) ?? '{')) continue
    let k = skipSpace(code, literal.end)
    let kind = 'test'
    const infix = /^(-|\w+)\s*/.exec(code.slice(k))
    if (infix && (infix[1] === '-' || KT_WORD_GROUPS.has(infix[1]))) {
      kind = 'group'
      k += infix[0].length
    }
    const lambda = kotestLambda(src, k)
    if (!lambda) continue
    decls.push(kotestDecl(kind, literal, at, lambda, infix?.[1]?.startsWith('x') ? infix[1] : null))
  }
  const markers = [...code.matchAll(KT_MARKERS)].map((m) => ({ at: m.index, label: m[1].replace(/\s+/g, '') }))
  return { decls, markers }
}

/** The lambda a kotest call opens at [k], past any `.config(…)`, as its range and config, or null. */
function kotestLambda({ code, close }, k) {
  let config = ''
  for (;;) {
    k = skipSpace(code, k)
    const configured = /^\.\s*config\s*\(/.exec(code.slice(k))
    if (!configured) break
    const open = k + configured[0].length - 1
    config += code.slice(open, close(open) + 1)
    k = close(open) + 1
  }
  return code[k] === '{' ? { brace: k, end: close(k) + 1, config } : null
}

/** A kotest test or group of [kind] named by [literal], skipped by its x-word, a leading `!`, or its config. */
function kotestDecl(kind, literal, at, { end, config }, xWord) {
  const disabled = /\benabled\s*=\s*false\b/.test(config) ? 'config(enabled = false)' : /\benabled(?:If|OrReasonIf)\b/.exec(config) ? `config(${/\benabled(?:If|OrReasonIf)\b/.exec(config)[0]})` : null
  const bang = literal.value.startsWith('!')
  const focus = literal.value.startsWith('f:')
  const name = bang ? literal.value.slice(1) : focus ? literal.value.slice(2) : literal.value
  return { kind, name, start: at, end, bodyStart: literal.end, focus: focus ? 'f:' : null, skip: xWord ?? (bang ? '!' : disabled) }
}

/** Each test [text] declares, with its full name, the titles it is made of and whether one is `computed`, so that no literal gives it whole, where it starts and ends, its line, body, skip and assertions. */
export function testsOf(text, lang, jsx = lang === 'js') {
  const src = source(text, lang, jsx)
  const { decls, markers } = lang === 'kotlin' ? kotlinDeclarations(src) : jsDeclarations(src)
  const unique = [...new Map(decls.map((decl) => [decl.start, decl])).values()].sort((a, b) => a.start - b.start || b.end - a.end)
  const innermost = (at) => unique.filter((decl) => decl.start <= at && at < decl.end && decl.start !== at).at(-1)
  // A skip outside every test and group, such as Playwright's file-level test.skip, skips the file.
  let fileSkip = null
  for (const { at, label } of markers) {
    const owner = innermost(at)
    if (!owner) fileSkip ??= label
    else if (!owner.skip) owner.skip = label
  }
  // A focused test or group (`.only`, `fit`, kotest's `f:`) leaves every test outside it unrun.
  const focus = unique.find((decl) => decl.focus)?.focus
  const strict = lang === 'js' && /assert\/strict|assert\s*\.\s*strict\b|\bstrict\s+as\s+assert\b/.test(text)
  const tests = []
  const stack = []
  for (const decl of unique) {
    while (stack.length && stack.at(-1).end <= decl.start) stack.pop()
    const path = [...stack.map((outer) => outer.name), decl.name]
    const focused = [...stack, decl].some((outer) => outer.focus)
    const skip = decl.skip ?? stack.map((outer) => outer.skip).find(Boolean) ?? fileSkip ?? (focus && !focused ? `${focus} elsewhere in the file` : null)
    if (decl.kind === 'test') {
      const body = src.code.slice(decl.bodyStart, decl.end)
      tests.push({
        name: path.join(' > '),
        titles: path,
        computed: [...stack, decl].some((outer) => outer.computed),
        start: decl.start,
        end: decl.end,
        line: src.lineOf(decl.start),
        body: text.slice(decl.bodyStart, decl.end).replace(/\s+/g, ''),
        skip,
        ...measure(body, src, decl, lang, strict),
      })
    }
    stack.push(decl)
  }
  return tests
}

// ---- assertions

const JS_ASSERTS = /(?<![\w$.])(?:(expect)(?:\s*\.\s*(soft|poll))?|assert(?:\s*\.\s*(\w+))?)\s*\(/g
/** node:assert's legacy names, which `node:assert/strict` makes the strict ones. */
const STRICT_ALIASES = { equal: 'strictEqual', deepEqual: 'deepStrictEqual', notEqual: 'notStrictEqual', notDeepEqual: 'notDeepStrictEqual' }
const SNAPSHOT_MATCHERS = /^(?:toHaveScreenshot|toMatchSnapshot|toMatchImageSnapshot)$/
const PLAYWRIGHT_TOLERANCES = /(?<![\w$])(maxDiffPixels|maxDiffPixelRatio|threshold)\s*:\s*(\d[\d_]*\.?\d*(?:[eE][-+]?\d+)?)/g
const ASSERTJ_TOLERANCES = /(?<![\w.])(within|offset|byLessThan|withinPercentage|withPercentage|withPrecision)\s*\(\s*(\d[\d_]*\.?\d*(?:[eE][-+]?\d+)?)/g
const KOTEST_TOLERANCES = /(?<![\w])(plusOrMinus)\s*\(?\s*(\d[\d_]*\.?\d*(?:[eE][-+]?\d+)?)/g
/** The assertions an AssertJ tolerance is an argument of. */
const TOLERANT_ASSERTION = /^(?:is\w*|has\w*|assert\w*|contains\w*)$/
const JS_MATCHERS = /\.\s*(not\s*\.\s*)?(?:(?:resolves|rejects)\s*\.\s*)?(not\s*\.\s*)?(to[A-Z]\w*)\s*\(/g
const JS_ASYMMETRIC = /(?<![\w$])expect\s*\.\s*(anything|any|objectContaining|arrayContaining|stringContaining|stringMatching)\s*\(/g
const ASSERTJ_ENTRY = /(?<![\w.])(assertThat\w*|assertThatThrownBy|assertThatCode|assertThatExceptionOfType)\s*([({])/g
const JUNIT_ASSERTS = /(?<![\w.])(assert(?!That)[A-Z]\w*|assert)\s*[(<{]/g
const KOTEST_MATCHERS = /\b(should[A-Z]\w*)\b(\s+null\b)?/g
const VERIFICATIONS = /(?<![\w.])(?:co)?[vV]erify\w*\s*[({]/g
const THROWS = /(?<![\w.])(?:assertThrows|shouldThrow(?:Exactly)?|shouldThrowAny|shouldThrowUnit)\b\s*(?:<\s*([\w.]+)\s*>)?/g
const ANY_THROWABLE = /^(?:kotlin\.|java\.lang\.)?(?:Exception|Throwable|RuntimeException|Error)$/

/** A test's assertion count, its matchers by name, and its tolerances, from its [body] code. */
function measure(body, src, decl, lang, strict) {
  const matchers = new Map()
  const add = (name) => matchers.set(name, (matchers.get(name) ?? 0) + 1)
  const tolerances = {}
  const tolerate = (key, value) => {
    if (!Number.isNaN(value)) (tolerances[key] ??= []).push(value)
  }
  let assertions = 0
  const offset = decl.bodyStart
  if (lang === 'js') {
    for (const m of body.matchAll(JS_ASSERTS)) {
      assertions++
      if (m[1]) {
        if (m[2] !== 'poll') add(m[2] ? 'expect.soft' : 'expect')
        continue
      }
      const method = m[3] ? (strict && STRICT_ALIASES[m[3]]) || m[3] : 'ok'
      add(`assert.${method}`)
      if (method === 'throws' || method === 'rejects') {
        const open = offset + m.index + m[0].length - 1
        const args = topLevelArgs(src.code.slice(open + 1, src.close(open)))
        const validated = args.length > 1 && !src.strings.has(skipSpace(src.code, open + 1 + args[0].length + 1))
        add(`assert.${method}(${validated ? '…' : ''})`)
      }
    }
    for (const m of body.matchAll(JS_MATCHERS)) {
      const name = `${m[1] || m[2] ? 'not.' : ''}${m[3]}`
      const open = offset + m.index + m[0].length - 1
      const empty = !src.code.slice(open + 1, src.close(open)).trim()
      if (/^toThrow(?:Error)?$/.test(m[3])) add(empty ? 'toThrow()' : 'toThrow(…)')
      add(name)
      const args = src.code.slice(open + 1, src.close(open))
      if (m[3] === 'toBeCloseTo') tolerate('toBeCloseTo digits', Number(topLevelArgs(args)[1]?.trim() ?? 2))
      if (SNAPSHOT_MATCHERS.test(m[3])) for (const t of args.matchAll(PLAYWRIGHT_TOLERANCES)) tolerate(t[1], Number(t[2].replaceAll('_', '')))
    }
    for (const m of body.matchAll(JS_ASYMMETRIC)) add(`expect.${m[1]}`)
  } else {
    for (const m of body.matchAll(ASSERTJ_ENTRY)) {
      let k = src.close(offset + m.index + m[0].length - 1) + 1
      let made = m[1] === 'assertThat' ? 0 : 1
      for (;;) {
        k = skipSpace(src.code, k)
        const call = /^\.\s*(\w+)\s*(?:<[^>()]*>\s*)?([({])/.exec(src.code.slice(k))
        if (!call) break
        add(call[1])
        if (!ASSERTJ_NAVIGATION.test(call[1])) made++
        k = src.close(k + call[0].length - 1) + 1
      }
      assertions += made
    }
    for (const m of body.matchAll(JUNIT_ASSERTS)) {
      add(m[1])
      assertions++
    }
    for (const m of body.matchAll(KOTEST_MATCHERS)) {
      add(m[2] && m[1] === 'shouldNotBe' ? 'shouldNotBe null' : m[1])
      assertions++
    }
    for (const m of body.matchAll(THROWS)) {
      add(m[1] && !ANY_THROWABLE.test(m[1]) ? 'throws<specific>' : 'throws<any>')
      matchers.set(`throws:${m[1] ?? 'any'}`, 1)
    }
    assertions += [...body.matchAll(VERIFICATIONS)].length
    for (const m of body.matchAll(ASSERTJ_TOLERANCES)) if (TOLERANT_ASSERTION.test(calleeAround(body, m.index))) tolerate(m[1], Number(m[2].replaceAll('_', '')))
    for (const m of body.matchAll(KOTEST_TOLERANCES)) tolerate(m[1], Number(m[2].replaceAll('_', '')))
  }
  return { assertions, matchers, tolerances }
}

/** The name of the call whose parentheses enclose [at] in [code], or ''. */
function calleeAround(code, at) {
  let depth = 0
  for (let k = at - 1; k >= 0; k--) {
    if (code[k] === ')') depth++
    else if (code[k] === '(' && depth-- === 0) return /(\w+)\s*(?:<[^>()]*>\s*)?$/.exec(code.slice(0, k))?.[1] ?? ''
  }
  return ''
}

/** The top-level comma-separated arguments of [args], the text between a call's parentheses. */
function topLevelArgs(args) {
  const out = ['']
  let depth = 0
  for (const c of args) {
    if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) depth--
    if (c === ',' && depth === 0) out.push('')
    else out[out.length - 1] += c
  }
  return out.filter((arg, i) => i === 0 || arg.trim())
}

// ---- comparing

/**
 * Each weakened test across [pairs], each pair a file's `before` (on the base) and `after` (on the
 * branch) as `{ path, text }`, either null when absent. Findings are `{ file, line, kind, test, detail }`.
 */
export function weakenings(pairs) {
  const side = (which) =>
    pairs.flatMap((pair, index) => {
      const file = pair[which]
      return file && isTestFile(file.path) ? testsOf(file.text, languageOf(file.path), holdsJsx(file.path)).map((t) => ({ ...t, file: file.path, pair: index })) : []
    })
  const before = side('before')
  const after = side('after')
  const taken = new Set()
  const matched = new Map()
  const pass = (same) => {
    for (const old of before.filter((t) => !matched.has(t))) {
      const now = after.find((t) => !taken.has(t) && same(old, t))
      if (now) {
        taken.add(now)
        matched.set(old, now)
      }
    }
  }
  pass((old, now) => old.pair === now.pair && old.name === now.name)
  pass((old, now) => old.body === now.body)
  pass((old, now) => old.name === now.name)

  const findings = []
  for (const old of before) {
    const now = matched.get(old)
    // A test always skipped on the base tested nothing; one skipped under a condition ran elsewhere.
    if (!now) {
      if (skipStrength(old.skip) < ALWAYS) findings.push({ file: old.file, line: old.line, kind: 'deleted', test: old.name, detail: 'no test of this name or body remains (line on the base)' })
      continue
    }
    const at = (kind, detail) => findings.push({ file: now.file, line: now.line, kind, test: now.name, detail })
    // A test skipped more than it was checks less, so what else it lost is moot.
    if (skipStrength(now.skip) > skipStrength(old.skip)) {
      at('skipped', `now skipped by ${now.skip}${old.skip ? ` (was ${old.skip})` : ''}`)
      continue
    }
    if (now.assertions < old.assertions) at('fewer-assertions', `${old.assertions} assertion${old.assertions === 1 ? '' : 's'} → ${now.assertions}`)
    const loosened = looseningsOf(old.matchers, now.matchers)
    if (loosened.length) at('loosened', loosened.join('; '))
    const raised = raisedTolerances(old.tolerances, now.tolerances)
    if (raised.length) at('tolerance', raised.join('; '))
  }
  return findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
}

/** A skip that holds only under a condition: a runtime condition, an assumption, or a JUnit or kotest condition. */
const CONDITIONAL = /skipIf|runIf|\(condition\)|: condition \}|^assume|^Assumptions|^@(?:Disabled|Enabled)(?:If|On|For|In)|^@EnabledIf|config\(enabled(?:If|OrReasonIf)\)/
const ALWAYS = 2
const skipStrength = (skip) => (!skip ? 0 : CONDITIONAL.test(skip) ? 1 : ALWAYS)

/** Each rule of LOOSENINGS the move from [before]'s matchers to [after]'s fires, as `from → to (kind)`. */
function looseningsOf(before, after) {
  const fewer = (name) => (before.get(name) ?? 0) > (after.get(name) ?? 0)
  const more = (name) => (after.get(name) ?? 0) > (before.get(name) ?? 0)
  const out = []
  for (const { kind, from, to } of LOOSENINGS) {
    const gained = to.filter(more)
    if (!gained.length) continue
    if (from === null) {
      out.push(`${gained.join(', ')} added (${kind})`)
      continue
    }
    const lost = from.filter(fewer)
    if (!lost.length) continue
    const name = (matcher) => (matcher.startsWith('throws<') ? throwsName(matcher, before, after) : matcher)
    out.push(`${lost.map((m) => name(m, 'from')).join(', ')} → ${gained.map((m) => name(m, 'to')).join(', ')} (${kind})`)
  }
  return out
}

/** A throws matcher shown with the type it names on its side: `throws<IllegalArgumentException>`. */
function throwsName(matcher, before, after) {
  const types = (matchers) => [...matchers.keys()].filter((key) => key.startsWith('throws:')).map((key) => key.slice(7))
  const side = matcher === 'throws<specific>' ? types(before).filter((t) => !ANY_THROWABLE.test(t) && t !== 'any') : types(after).filter((t) => ANY_THROWABLE.test(t) || t === 'any')
  return side.length ? `throws<${side[0]}>` : matcher
}

/** Each tolerance raised from [before] to [after], as `key old → new`. */
function raisedTolerances(before, after) {
  const out = []
  for (const [key, { absent, fewerIsLooser }] of Object.entries(TOLERANCES)) {
    const pick = (values) => (values ? (fewerIsLooser ? Math.min(...values) : Math.max(...values)) : absent)
    const old = pick(before[key])
    const now = pick(after[key])
    if (old === undefined || now === undefined) continue
    if (fewerIsLooser ? now < old : now > old) out.push(`${key} ${old} → ${now}`)
  }
  return out
}

// ---- the script

class Stop extends Error {}

function main(args, projectDir) {
  const { values } = parseArgs({ args, options: { label: { type: 'string' }, base: { type: 'string' } } })
  let branch
  try {
    branch = changedOnBranch(projectDir, (warning) => process.stdout.write(`warning: ${warning}\n`), { from: values.base })
  } catch (error) {
    throw new Stop(`the base is unresolved: ${error.message}`)
  }
  const { top, base, git, untracked } = branch
  const pairs = filePairs(top, base, git, untracked)
  const findings = weakenings(pairs)
  const shown = (file) => relative(projectDir, join(top, file))
  const lines = [
    `test weakening: base ${base.slice(0, 7)}, ${pairs.length} test file${pairs.length === 1 ? '' : 's'} changed, ${findings.length} finding${findings.length === 1 ? '' : 's'}`,
    ...findings.map(({ file, line, kind, test, detail }) => `  ${shown(file)}:${line}  ${kind}  ${test}  ${detail}`),
  ]
  const out = resolve(top, git('rev-parse', '--git-path', 'skrymer-ai/sign-off'))
  mkdirSync(out, { recursive: true })
  const name = `test-weakening${values.label ? `-${values.label}` : ''}`
  const tsv = join(out, `${name}.tsv`)
  const log = join(out, `${name}.log`)
  writeFileSync(tsv, findings.map(({ file, line, kind, test, detail }) => `${shown(file)}:${line}\t${kind}\t${test}\t${detail}\n`).join(''))
  lines.push(`findings: ${tsv}`)
  const printed = `${lines.join('\n')}\n`
  writeFileSync(log, printed)
  logEvent('test-weakening', { files: pairs.length, findings: findings.length, ...(values.label && { label: values.label }) }, { by: 'test-weakening', cwd: projectDir })
  process.stdout.write(`${printed}log: ${log}\n`)
}

/** Each test file the branch changed, as its base and branch sides, a rename paired with its source. */
function filePairs(top, base, git, untracked) {
  const show = (path) => {
    const result = spawnSync('git', ['show', `${base}:${path}`], { cwd: top, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    return result.status === 0 ? result.stdout : null
  }
  const read = (path) => (existsSync(join(top, path)) ? readFileSync(join(top, path), 'utf8') : null)
  const fields = git('-c', 'core.quotePath=false', 'diff', '--name-status', '-M', '-z', base).split('\0').filter(Boolean)
  const pairs = []
  for (let i = 0; i < fields.length; ) {
    const status = fields[i++]
    if (/^[RC]/.test(status)) {
      const [from, to] = [fields[i++], fields[i++]]
      pairs.push({ from: status.startsWith('R') ? from : null, to })
    } else {
      const path = fields[i++]
      pairs.push({ from: status === 'A' ? null : path, to: status === 'D' ? null : path })
    }
  }
  for (const path of untracked()) pairs.push({ from: null, to: path })
  return pairs
    .filter(({ from, to }) => (from && isTestFile(from)) || (to && isTestFile(to)))
    .map(({ from, to }) => ({ before: from && { path: from, text: show(from) ?? '' }, after: to && read(to) !== null ? { path: to, text: read(to) } : null }))
}

if (process.argv[1] === SCRIPT) {
  try {
    main(process.argv.slice(2), process.cwd())
  } catch (error) {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `test-weakening failed: ${error.stack}\n`)
    process.exitCode = 1
  }
}
