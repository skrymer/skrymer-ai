/**
 * The assertions a commit rewrote in the tests: what a refactor, which keeps behaviour, never does.
 *
 * An assertion is read whole from the file on each side of the commit, as what it expects: its
 * matchers and the numbers, strings, booleans and nulls it expects, those wrapped in a value's
 * constructor or factory (`BigDecimal("3")`, `listOf(1)`) included, never the subject, the arguments of
 * any other call, a name, or its failure message. So a refactor may rename what a test calls, drop an
 * argument, reformat a line or move a test. A deleted assertion is test-weakening.mjs's to list. It
 * reads `expect(…)`, node's `assert`, AssertJ, JUnit, kotlin.test and kotest, by their own names, and not a
 * project's own helper.
 */

import { spawnSync } from 'node:child_process'
import { isTestFile } from './test-weakening.mjs'

const LITERAL = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|(?<![\w$.])-?\d[\d_]*(?:\.\d+)?|\b(?:true|false|null|undefined)\b/g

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
 * Each assertion [commit] rewrote in a test file of the repo at [dir], as `{ file, before, after }`
 * with what each side expects; none when the commit has no parent to compare with.
 */
export function assertionEdits(dir, commit) {
  const hunks = hunksOf(git(dir, '-c', 'core.quotePath=false', 'diff', '-U0', '-M', '--no-color', '--no-ext-diff', '--no-prefix', `${commit}^`, commit) ?? '').filter(({ from, to }) => from !== '/dev/null' && to !== '/dev/null' && isTestFile(to))
  const read = new Map()
  const changed = (side, hunk) => {
    const [rev, path] = side === 'removed' ? [`${commit}^`, hunk.from] : [commit, hunk.to]
    const key = `${rev}:./${path}`
    if (!read.has(key)) read.set(key, assertionsIn(git(dir, 'show', `${rev}:${path}`) ?? ''))
    const { start, end } = hunk[side]
    // Where the other side only added lines, they sit after line [start]: inside an assertion that goes on past it.
    return read.get(key).filter(({ first, last }) => (start === end ? first <= start && last > start : first < end && last >= start))
  }
  const sides = hunks.map((hunk) => ({ file: hunk.to, removed: changed('removed', hunk), added: changed('added', hunk) }))
  // An assertion kept in place is no rewrite, nor is one moved elsewhere: each new one stands for one old one, the nearest first.
  for (const { removed, added } of sides) cancel(removed, added)
  cancel(sides.flatMap(({ removed }) => removed), sides.flatMap(({ added }) => added))
  // Only one replacing another is a rewrite: an assertion gone is a weakening, and one added is a new test's.
  return sides.flatMap(({ file, removed, added }) => {
    const fresh = added.filter((each) => !each.met)
    const gone = removed.filter((each) => !each.met).slice(0, fresh.length)
    return gone.map((old, i) => {
      // An assertion two hunks change is reported once.
      old.met = fresh[i].met = true
      return { file, before: old.expects, after: fresh[i].expects }
    })
  })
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

/** Each assertion in [text], a file, as `{ expects, first, last }`: what it expects, and the lines it spans. */
export function assertionsIn(text) {
  const found = []
  const add = (parts, start, end) => parts.length && found.push({ expects: parts.join('.'), first: lineAt(text, start), last: lineAt(text, end) })
  for (const match of text.matchAll(HEAD)) {
    const open = match.index + match[0].length - 1
    const close = closing(text, open)
    if (close < 0) continue
    const [, fluent, one, two] = match
    if (!fluent) {
      const args = split(text.slice(open + 1, close))
      const own = args.slice(0, one ? 1 : 2).concat(args.slice(2).filter((arg) => two && !/^\s*["'`]/.test(arg)))
      add([read(one ?? two, own.join(','))], match.index, close)
      continue
    }
    const parts = []
    let end = close
    for (let step = CHAIN.exec(text.slice(end + 1)); step?.[1]; step = CHAIN.exec(text.slice(end + 1))) {
      const at = end + step[0].length
      const last = step[2] ? closing(text, at) : at
      if (last < 0) break
      if (!MESSAGE.has(step[1])) parts.push(step[2] ? read(step[1], text.slice(at + 1, last)) : step[1])
      end = last
    }
    add(parts, match.index, end)
  }
  for (const match of text.matchAll(KOTEST)) {
    const start = match.index + match[0].length
    const end = endOfOperand(text, start)
    add([read(match[1], text.slice(start, end).replace(/^\s*\(([\s\S]*)\)\s*$/, '$1'))], match.index, end - 1)
  }
  return found
}

const lineAt = (text, index) => text.slice(0, index).split('\n').length

/** Where what follows a kotest matcher at [start] in [text] ends: its line's end, past any bracket it opens. */
function endOfOperand(text, start) {
  for (let i = start; i < text.length; i++) {
    if (/["'`]/.test(text[i])) i = pastString(text, i)
    else if ('([{'.includes(text[i])) {
      const end = closing(text, i)
      if (end < 0) return text.length
      i = end
    } else if (/[\n;)}\]]/.test(text[i])) return i
  }
  return text.length
}

/** The arguments in [args], split at the commas between them. */
function split(args) {
  const parts = ['']
  for (let i = 0; i < args.length; i++) {
    const end = /["'`]/.test(args[i]) ? pastString(args, i) : '([{'.includes(args[i]) ? closing(args, i) : i
    if (args[i] === ',') parts.push('')
    else parts[parts.length - 1] += args.slice(i, (end < i ? args.length : end) + 1)
    i = end < i ? args.length : end
  }
  return parts
}

/** A matcher's [name] and the literals its [args] hold, those another call inside them takes left out. */
function read(name, args) {
  let own = ''
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '(' && /[\w$>\]]\s*$/.test(own) && !MAKES_A_VALUE.test(own)) {
      const end = closing(args, i)
      if (end < 0) break
      i = end
      own += ' '
    } else if (/["'`]/.test(args[i])) {
      const end = pastString(args, i)
      own += args.slice(i, end + 1)
      i = end
    } else own += args[i]
  }
  return `${name}(${(own.match(LITERAL) ?? []).map((literal) => literal.replace(/^['"`]([\s\S]*)['"`]$/, '"$1"')).join(', ')})`
}

/** Where the bracket at [open] in [text] closes, its strings passed over, or -1. */
function closing(text, open) {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (/["'`]/.test(text[i])) i = pastString(text, i)
    else if ('([{'.includes(text[i])) depth++
    else if (')]}'.includes(text[i]) && --depth === 0) return i
  }
  return -1
}

/** Where the string opening at [start] in [text] ends. */
function pastString(text, start) {
  let i = start + 1
  while (i < text.length && text[i] !== text[start]) i += text[i] === '\\' ? 2 : 1
  return i
}

/** The output of git with [args] in [dir], or null when it fails. */
function git(dir, ...args) {
  const run = spawnSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  return run.status === 0 ? run.stdout : null
}
