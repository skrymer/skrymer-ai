import { createHash } from 'node:crypto'

/**
 * The code a mutant replaces, as the known survivors file keys it: lines [line] to [end] of [source],
 * each without its indent, so a line that only moved reads the same. Whole lines, as pitest reports no
 * column. Several lines are the first with their count and a digest of them all.
 */
export function mutatedText(source, line, end = line) {
  const lines = source.split('\n').slice(line - 1, end).map((each) => each.trim())
  if (lines.length < 2) return lines[0] ?? ''
  return `${lines[0]} … (${lines.length} lines, ${createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 12)})`
}

/** How many places in [source] read as the mutated [text]. */
export function timesIn(source, text) {
  const size = Number(/ … \((\d+) lines, [0-9a-f]{12}\)$/.exec(text)?.[1] ?? 1)
  return source.split('\n').filter((_, at) => mutatedText(source, at + 1, at + size) === text).length
}
