/**
 * The assertions a commit rewrote in the tests: what a refactor, which keeps behaviour, never does.
 *
 * An assertion is read as what it expects: its matchers and the numbers, strings, booleans and
 * nulls it expects, never the subject it calls or the names it uses. So a refactor may rename what
 * a test calls, drop an argument, reformat a line or move a test. A deleted assertion is
 * test-weakening.mjs's to list. It reads `expect(…)`, node's `assert`, AssertJ, JUnit and kotest.
 */

import { spawnSync } from 'node:child_process'
import { isTestFile } from './test-weakening.mjs'

const LITERAL = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|(?<![\w$.])-?\d[\d_]*(?:\.\d+)?|\b(?:true|false|null|undefined)\b/g
const HEAD = /(?<![\w$.])(?:(expect(?:\.soft|\.poll)?|assertThat)|(assert(?:\.\w+)?|assert(?!That)[A-Z]\w*))\s*(?:<[^>()]*>\s*)?\(/g
const CHAIN = /^\s*(?:\)|\.\s*([a-z]\w*)\s*(\()?)/
const KOTEST = /\b(should[A-Z]\w*)\b([^\n;]*)/g

/**
 * Each assertion [commit] rewrote in a test file of the repo at [dir], as `{ file, before, after }`
 * with what each side expects; none when the commit has no parent to compare with.
 */
export function assertionEdits(dir, commit) {
  const run = spawnSync('git', ['-c', 'core.quotePath=false', 'diff', '-U0', '-M', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', `${commit}^`, commit], { cwd: dir, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (run.status !== 0) return []
  const hunks = hunksOf(run.stdout).filter(({ file }) => isTestFile(file)).map(({ file, removed, added }) => ({ file, removed: expectations(removed), added: expectations(added) }))
  const kept = new Set(hunks.flatMap(({ added }) => added))
  const old = new Set(hunks.flatMap(({ removed }) => removed))
  return hunks.flatMap(({ file, removed, added }) => {
    const gone = removed.filter((each) => !kept.has(each))
    const fresh = added.filter((each) => !old.has(each))
    // Only one replacing another is a rewrite: an assertion gone is a weakening, and one added is a new test's.
    return gone.slice(0, fresh.length).map((before, i) => ({ file, before, after: fresh[i] }))
  })
}

/** Each hunk of the [patch], as `{ file, removed, added }` with the text of each side. */
function hunksOf(patch) {
  const hunks = []
  let file = null
  let left = [0, 0]
  for (const line of patch.split('\n')) {
    // Inside a hunk every line is content, even one that reads like a header.
    if (left[0] > 0 && line.startsWith('-')) {
      hunks.at(-1).removed += `${line.slice(1)}\n`
      left[0]--
    } else if (left[1] > 0 && line.startsWith('+')) {
      hunks.at(-1).added += `${line.slice(1)}\n`
      left[1]--
    } else if (line.startsWith('+++ ')) file = line.slice(4).replace(/^b\//, '').replace(/\t$/, '')
    else {
      const counts = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line)
      if (!counts) continue
      left = [Number(counts[1] ?? 1), Number(counts[2] ?? 1)]
      hunks.push({ file, removed: '', added: '' })
    }
  }
  return hunks
}

/** What each assertion in [text] expects, as its matchers and literals; one [text] holds only part of is left out. */
export function expectations(text) {
  const found = []
  for (const match of text.matchAll(HEAD)) {
    const open = match.index + match[0].length - 1
    const close = closing(text, open)
    if (close < 0) continue
    if (match[2]) {
      found.push(read(match[2], text.slice(open + 1, close)))
      continue
    }
    const parts = []
    let rest = close + 1
    for (let step = CHAIN.exec(text.slice(rest)); step?.[1]; step = CHAIN.exec(text.slice(rest))) {
      const at = rest + step[0].length
      if (!step[2]) {
        parts.push(step[1])
        rest = at
        continue
      }
      const end = closing(text, at - 1)
      if (end < 0) {
        parts.length = 0
        break
      }
      parts.push(read(step[1], text.slice(at, end)))
      rest = end + 1
    }
    if (parts.length) found.push(parts.join('.'))
  }
  for (const [, matcher, rest] of text.matchAll(KOTEST)) found.push(read(matcher, rest))
  return found
}

/** A matcher's [name] and the literals its [args] hold, those a call inside them takes left out. */
function read(name, args) {
  let own = ''
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '(' && /[\w$>\]]\s*$/.test(own)) {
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
