/**
 * Version ranges read without a semver library, for the forms package.json pins take
 * (https://github.com/npm/node-semver#ranges): an exact or partial version (`12`, `12.x`, `10.4`),
 * `^` and `~`, the comparisons `>=`, `>`, `<=`, `<` and `=`, comparators joined by spaces, and
 * alternatives joined by `||`. A range is a list of intervals, each from `lo` up to `hi` (excluded),
 * a version being its numbers `[major, minor, patch]`; a prerelease tag is ignored.
 */

const INFINITY = [Infinity, 0, 0]

/** -1, 0 or 1 as version [a] sorts before, with or after [b]. */
const compare = (a, b) => a.map((part, i) => Math.sign(part - b[i])).find(Boolean) ?? 0

/** The later of versions [a] and [b]. */
const later = (a, b) => (compare(a, b) >= 0 ? a : b)

/** The earlier of versions [a] and [b]. */
const earlier = (a, b) => (compare(a, b) <= 0 ? a : b)

/** A version token's numbers, the ones it names (`12.x` names one), or null when it starts with none. */
function named(token) {
  const parts = token.replace(/^v/, '').replace(/[-+].*/, '').split('.')
  const numbers = []
  for (const part of parts) {
    if (!/^\d+$/.test(part)) break
    numbers.push(Number(part))
  }
  return numbers.length || /^[*xX]$/.test(parts[0]) ? numbers : null
}

/** The first version past every one [numbers], a partial version, covers: `12` to 13.0.0, `12.29.0` to 12.29.1. */
function past(numbers) {
  if (!numbers.length) return INFINITY
  const next = [...numbers.slice(0, -1), numbers.at(-1) + 1]
  return [...next, 0, 0].slice(0, 3)
}

/** [numbers] filled to a full version with zeros. */
const full = (numbers) => [...numbers, 0, 0, 0].slice(0, 3)

/**
 * One comparator as an interval `{ lo, hi, line }`, `line` the version mise reads for it: the
 * numbers it names, to the minor, except a caret's, which admits its whole major (its minor below 1.0).
 */
function comparator(text) {
  const [, operator, token] = /^(\^|~|>=|<=|>|<|=)?\s*(.*)$/.exec(text)
  const numbers = named(token)
  if (!numbers) return null
  const [major, minor] = numbers
  switch (operator) {
    case '^': {
      const at = major > 0 || numbers.length < 2 ? 1 : minor > 0 || numbers.length < 3 ? 2 : 3
      return { lo: full(numbers), hi: past(numbers.slice(0, at)), line: numbers.slice(0, at).join('.') }
    }
    case '~':
      return { lo: full(numbers), hi: past(numbers.slice(0, Math.min(numbers.length, 2))), line: numbers.slice(0, 2).join('.') }
    case '>=':
      return { lo: full(numbers), hi: INFINITY, line: numbers.slice(0, 2).join('.') }
    case '>':
      return { lo: past(numbers), hi: INFINITY, line: past(numbers).slice(0, Math.max(1, Math.min(numbers.length, 2))).join('.') }
    case '<=':
      return { lo: [0, 0, 0], hi: past(numbers) }
    case '<':
      return { lo: [0, 0, 0], hi: full(numbers) }
    default:
      return { lo: full(numbers), hi: past(numbers), line: numbers.length === 3 ? numbers.join('.') : numbers.slice(0, 2).join('.') }
  }
}

/**
 * [range] as its intervals, each `{ lo, hi, line }`, the empty ones left out, or null when a part
 * doesn't read: `line` is the version mise reads for it, the lower bound's numbers to the minor (an
 * exact version whole, a caret's to its major), or, bounded above only, the highest major it admits.
 */
export function parseRange(range) {
  const intervals = []
  for (const alternative of String(range ?? '').split('||')) {
    const parts = alternative.trim().replace(/(\^|~|>=|<=|>|<|=)\s+/g, '$1').split(/\s+/).filter(Boolean)
    const read = (parts.length ? parts : ['*']).map(comparator)
    if (read.includes(null)) return null
    const lo = read.map((part) => part.lo).reduce(later)
    const hi = read.map((part) => part.hi).reduce(earlier)
    if (compare(lo, hi) >= 0) continue
    const top = hi[0] === Infinity ? undefined : hi[1] || hi[2] ? hi[0] : hi[0] - 1
    const line = read.find((part) => part.line)?.line || (top === undefined ? '' : String(top))
    intervals.push({ lo, hi, line })
  }
  return intervals.length ? intervals : null
}

/** [range]'s lowest version as `[major, minor]`, or null when it doesn't read. */
export function versionIn(range) {
  const [first] = parseRange(range) ?? []
  return first ? first.lo.slice(0, 2) : null
}

/** The major [range] pins: its lowest version's, or, bounded above only, the highest it admits (`<13` gives 12); 0 for none. */
export function rangeMajor(range) {
  const [first] = parseRange(range) ?? []
  if (!first) return 0
  return first.lo[0] || Number(first.line.split('.')[0]) || 0
}

/** The version mise reads for [range]: an exact version as it is, else its first interval's line, or undefined for none. */
export function lineOf(range) {
  return parseRange(range)?.[0].line || undefined
}

/** Whether some version satisfies both [a] and [b], each a range, a partial version such as mise's `12` among them. */
export function overlaps(a, b) {
  const [x, y] = [parseRange(a), parseRange(b)]
  if (!x || !y) return false
  return x.some((i) => y.some((j) => compare(later(i.lo, j.lo), earlier(i.hi, j.hi)) < 0))
}
