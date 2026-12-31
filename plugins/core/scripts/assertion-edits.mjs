/**
 * The assertions a commit rewrote in the tests: what a refactor, which keeps behaviour, never does.
 *
 * An assertion is read whole from the file on each side of the commit, as what it expects: its
 * matchers and the numbers, strings, booleans and nulls it expects, those wrapped in a value's
 * constructor or factory (`BigDecimal("3")`, `listOf(1)`) included, never the subject, the arguments of
 * any other call, a name, or its failure message. So a refactor may rename what a test calls, drop an
 * argument, reformat a line or move a test. A deleted assertion is test-weakening.mjs's to list. The file
 * is read as test-weakening.mjs reads it, so a regex literal is one value and a comment none, and an
 * assertion whose end can't be found is given as unread, never left out. It
 * reads `expect(…)`, node's `assert`, AssertJ, JUnit, kotlin.test and kotest, by their own names, and not a
 * project's own helper.
 */

import { spawnSync } from 'node:child_process'
import { holdsJsx, isTestFile, languageOf, source } from './test-weakening.mjs'

/** Stands for a string, a regex or a JSX text, whose value is kept beside. */
const SLOT = '\0'
const LITERAL = /\0|(?<![\w$.])-?\d[\d_]*(?:\.\d+)?|\b(?:true|false|null|undefined)\b/g

/** Assertions whose value under test comes first and alone: any other argument is the message. */
const ONE_VALUE = 'assertTrue|assertFalse|assertNull|assertNotNull|assert\\.ok|assert\\.ifError|assert'
const TWO_VALUES = 'assert(?:Not)?Equals|assert(?:Not)?Same|assertContains|assertIs(?:Not)?|assertInstanceOf|assertThrows(?:Exactly)?|assertFails(?:With)?|assertDoesNotThrow|assertArrayEquals|assertIterableEquals|assertLinesMatch|assertContent(?:Not)?Equals|assert\\.\\w+'
const HEAD = new RegExp(`(?<![\\w$.])(?:(expect(?:\\.soft|\\.poll)?|assertThat)|(${ONE_VALUE})|(${TWO_VALUES}))\\s*(?:<[^>()]*>\\s*)?\\(`, 'g')
const CHAIN = /^\s*(?:\)|\.\s*([a-z]\w*)\s*(\()?)/
/** AssertJ steps that word the failure rather than expect anything. */
const MESSAGE = new Set(['as', 'describedAs', 'withFailMessage', 'overridingErrorMessage'])
/** kotest's matchers, called on a value (`total shouldBe 4`, `total.shouldBeNull()`), not the test functions that start alike. */
const KOTEST = /(?<=[\w)\]}"'`]\s*\.?\s*)(?<!\b(?:fun|void)\s+)\b(should(?:Not)?(?:Be(?:Null|Empty|Blank|True|False|SameInstanceAs|InstanceOf|TypeOf|(?:Greater|Less)Than(?:OrEqual)?|Between|Positive|Negative|Zero|Success|Failure|Left|Right)?|Contain(?:Exactly(?:InAnyOrder)?|All|Any|Key|Value|InOrder|Duplicates)?|Have(?:Size|Length|Message)|StartWith|EndWith|Match(?:All)?|Throw(?:Any|Exactly)?))\b/g

/** A call whose arguments are the value itself: a constructor, or a factory such as `listOf` or `Money.of`. */
const MAKES_A_VALUE = /(?:\b[A-Z]\w*|(?:\b|[a-z])[oO]f|\bvalueOf|\bList|\bSet)\s*(?:<[^<>()]*>\s*)?$/

/**
 * What [commit] did to the assertions in the test files of the repo at [dir]: `edits`, each it rewrote
 * as `{ file, before, after }` with what each side expects, and `unread`, each on a line it changed
 * whose end can't be found, as `{ file, line, side }`, the side `removed` for one as it was before.
 * Neither holds any when the commit has no parent to compare with.
 */
export function assertionEdits(dir, commit) {
  const hunks = hunksOf(git(dir, '-c', 'core.quotePath=false', 'diff', '-U0', '-M', '--no-color', '--no-ext-diff', '--no-prefix', `${commit}^`, commit) ?? '')
  const files = new Map()
  const assertionsOf = (side, hunk) => {
    const [rev, path] = side === 'removed' ? [`${commit}^`, hunk.from] : [commit, hunk.to]
    const key = `${rev}:${path}`
    if (!files.has(key)) files.set(key, assertionsIn(git(dir, 'show', key) ?? '', path))
    return files.get(key)
  }
  const changed = (side, hunk) => {
    const { start, end } = hunk[side]
    // Where the other side only added lines, they sit after line [start]: inside an assertion that goes on past it.
    return assertionsOf(side, hunk).filter(({ expects, first, last }) => expects !== null && (start === end ? first <= start && last > start : first < end && last >= start))
  }
  const sides = hunks.filter(({ from, to }) => from !== '/dev/null' && to !== '/dev/null' && isTestFile(to)).map((hunk) => ({ file: hunk.to, removed: changed('removed', hunk), added: changed('added', hunk) }))
  // An assertion kept in place is no rewrite, nor is one moved elsewhere: each new one stands for one old one, the nearest first.
  for (const { removed, added } of sides) cancel(removed, added)
  cancel(sides.flatMap(({ removed }) => removed), sides.flatMap(({ added }) => added))
  // Only one replacing another is a rewrite: an assertion gone is a weakening, and one added is a new test's.
  const edits = sides.flatMap(({ file, removed, added }) => {
    const fresh = added.filter((each) => !each.met)
    const gone = removed.filter((each) => !each.met).slice(0, fresh.length)
    return gone.map((old, i) => {
      // An assertion two hunks change is reported once.
      old.met = fresh[i].met = true
      return { file, before: old.expects, after: fresh[i].expects }
    })
  })
  const unread = hunks.flatMap((hunk) =>
    [['removed', hunk.from], ['added', hunk.to]]
      .filter(([, file]) => isTestFile(file))
      .flatMap(([side, file]) => assertionsOf(side, hunk).filter(({ expects, first }) => expects === null && first >= hunk[side].start && first < hunk[side].end).map(({ first }) => ({ file, line: first, side })))
  )
  return { edits, unread }
}

/** Marks as met each of [removed] with one of [added] that expects the same, one for one. */
function cancel(removed, added) {
  for (const old of removed.filter((each) => !each.met)) {
    const same = added.find((each) => !each.met && each.expects === old.expects)
    if (same) old.met = same.met = true
  }
}

/** Each hunk of the [patch], as `{ from, to, removed, added }`: the file on each side, and the lines it changed there, `{ start, end }`, end excluded. */
function hunksOf(patch) {
  const hunks = []
  let from = null
  let to = null
  let left = 0
  for (const line of patch.split('\n')) {
    // Inside a hunk every line is content, even one that reads like a header.
    if (left > 0 && /^[-+]/.test(line)) left--
    else if (line.startsWith('--- ')) from = line.slice(4).replace(/\t$/, '')
    else if (line.startsWith('+++ ')) to = line.slice(4).replace(/\t$/, '')
    else {
      const at = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
      if (!at) continue
      const [old, oldCount, now, nowCount] = [at[1], at[2] ?? 1, at[3], at[4] ?? 1].map(Number)
      left = oldCount + nowCount
      hunks.push({ from, to, removed: { start: old, end: old + oldCount }, added: { start: now, end: now + nowCount } })
    }
  }
  return hunks
}

/**
 * Each assertion in [text], the file at [path], as `{ expects, first, last }`: what it expects, null
 * when its end can't be found, and the lines it spans.
 */
export function assertionsIn(text, path = '') {
  const src = source(text, languageOf(path), holdsJsx(path))
  const { code, match, lineOf } = src
  const found = []
  const add = (expects, start, end) => expects !== '' && found.push({ expects, first: lineOf(start), last: lineOf(end) })
  for (const head of code.slice(0, src.lost).matchAll(HEAD)) {
    const open = head.index + head[0].length - 1
    const [, fluent, one, two] = head
    let end = match[open]
    if (end >= 0 && !fluent) {
      const args = argumentsIn(src, open)
      const own = args.slice(0, one ? 1 : 2).concat(args.slice(2).filter(([from, to]) => two && !/^\s*["'`]/.test(code.slice(from, to))))
      add(read(src, one ?? two, own), head.index, end)
      continue
    }
    const parts = []
    for (let step = end >= 0 && CHAIN.exec(code.slice(end + 1)); step?.[1]; step = end >= 0 && CHAIN.exec(code.slice(end + 1))) {
      const at = end + step[0].length
      end = step[2] ? match[at] : at
      if (end >= 0 && !MESSAGE.has(step[1])) parts.push(step[2] ? read(src, step[1], [[at + 1, end]]) : step[1])
    }
    add(end < 0 ? null : parts.join('.'), head.index, end < 0 ? head.index : end)
  }
  for (const matcher of code.slice(0, src.lost).matchAll(KOTEST)) {
    const start = matcher.index + matcher[0].length
    const end = endOfOperand(src, start)
    add(end < 0 ? null : read(src, matcher[1], [[start, end]]), matcher.index, end < 0 ? matcher.index : end - 1)
  }
  // Past what never closes, code and text can't be told apart, so whatever reads as an assertion is unread.
  for (const form of [HEAD, KOTEST]) for (const { index } of text.matchAll(form)) if (index >= src.lost) add(null, index, index)
  return found
}

/** Where what follows a kotest matcher at [start] ends: its line's end, past any bracket it opens, or -1. */
function endOfOperand({ code, strings, match }, start) {
  for (let i = start; i < code.length; i++) {
    if (strings.has(i)) i = strings.get(i).end - 1
    else if ('([{'.includes(code[i])) {
      if (match[i] < 0) return -1
      i = match[i]
    } else if (/[\n;)}\]]/.test(code[i])) return i
  }
  return code.length
}

/** The arguments of the call whose bracket opens at [open], each as where it starts and ends. */
function argumentsIn({ code, match }, open) {
  const args = [[open + 1, match[open]]]
  for (let i = open + 1; i < match[open]; i++) {
    if ('([{'.includes(code[i])) i = match[i]
    else if (code[i] === ',') {
      args.at(-1)[1] = i
      args.push([i + 1, match[open]])
    }
  }
  return args
}

/** A matcher's [name] and the literals its arguments, the [ranges], hold, those another call inside them takes left out. */
function read({ code, strings, others, match }, name, ranges) {
  let own = ''
  const values = []
  for (const [from, to] of ranges) {
    for (let i = from; i < to; i++) {
      const literal = strings.get(i) ?? others.get(i)
      if (literal) {
        values.push(strings.has(i) ? `"${literal.value}"` : literal.value)
        own += SLOT
        i = literal.end - 1
      } else if (code[i] === '(' && /[\w$>\]]\s*$/.test(own) && !MAKES_A_VALUE.test(own)) {
        i = match[i]
        own += ' '
      } else own += code[i]
    }
    own += ','
  }
  return `${name}(${(own.match(LITERAL) ?? []).map((literal) => (literal === SLOT ? values.shift() : literal)).join(', ')})`
}

/** The output of git with [args] in [dir], or null when it fails. */
function git(dir, ...args) {
  const run = spawnSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  return run.status === 0 ? run.stdout : null
}
