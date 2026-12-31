/**
 * Reads the `**States:**` line of `reference/states.md` in an issue's text: what its criteria settle
 * of the states of its screen, endpoint, job or rule over data, or that there are none to settle.
 */

/** A line's quote, bullet, number and checkbox marks. */
const MARKS = String.raw`[ \t>]{0,20}(?:(?:[-+*]|\d{1,3}[.)])[ \t]{1,8})?(?:\[[ xX]\][ \t]{1,4})?`
const LABEL = new RegExp(String.raw`^${MARKS}([*_]{0,3})States([*_]{0,3}):([*_]{0,3})`, 'i')
const CHOICES = new RegExp(String.raw`^${MARKS}(?:\*\*|__)Choices(?::(?:\*\*|__)|(?:\*\*|__):)`, 'i')
const LISTED = /^[ \t>]{0,20}(?:[-+*]|\d{1,3}[.)])[ \t]/
const CHECKBOX = /^[ \t>]{0,20}[-+*][ \t]+\[[ xX]\]/
/** What ends the label's section: a heading, or another bold label. */
const NEXT = new RegExp(String.raw`^(?:#{1,6}[ \t]|${MARKS}(?:\*\*|__)[^*_\n]{1,40}(?::(?:\*\*|__)|(?:\*\*|__):)[ \t]*$|${MARKS}(?:\*\*|__)[^*_\n]{1,40}:(?:\*\*|__))`)

/** A word that stands for an answer nobody gave: `TBD` whatever follows it, the others only alone. */
const PLACEHOLDER = /^(?:(?:TB[DCA]|TODO)(?![\p{L}\p{N}])|(?:pending|to be (?:decided|confirmed))[\s.…!?*_)`"'\]]*$)/iu
const VALUE = /^[`"'“(\[*_]{0,4}[\p{L}\p{N}\p{Extended_Pictographic}]/u
const MARKER = String.raw`proposed\b[\s,;:–—-]{0,4}(?:(?:but|and)\s+)?(?:not\s+(?:yet\s+)?confirmed|unconfirmed)\b`
/**
 * The marker states.md puts on proposals, however it is worded. Without the word "proposed" it is a clause of
 * its own, or ends the paragraph: a list of states can name one, as "not confirmed" or "an unconfirmed order".
 */
const UNCONFIRMED = [
  new RegExp(String.raw`(?:^|[.;:,(–—-])[\s*_]{0,4}${MARKER}`, 'im'),
  /(?:^|[.;(–—-])[\s*_]{0,4}not\s+(?:yet\s+)?confirmed\b/im,
  /[:,][\s*_]{0,4}not\s+(?:yet\s+)?confirmed[\s.!)*_]{0,8}$/i,
  /(?:^|[.;:,(–—-])[\s*_]{0,4}unconfirmed[\s.!)*_]{0,8}$/i,
]
/** The marker after the states, where only its full words count: a comment may say that something else isn't confirmed. */
const PROPOSED = new RegExp(String.raw`^[\s*_(]{0,8}${MARKER}(?!\s{0,4}:)`, 'i')
const isUnconfirmed = (states) => UNCONFIRMED.some((marker) => marker.test(states))

/** [lines] with those of each fenced code block emptied. A fence nobody closed hides nothing, since a comment's would hide every one after it. */
export function withoutCode(lines) {
  const kept = [...lines]
  const open = new Map()
  for (let at = 0; at < lines.length; at++) {
    const fence = /^[ \t]{0,3}(`{3,}(?![^`]*`)|~{3,})/.exec(lines[at])?.[1]
    if (!fence) continue
    // Once one fence of a kind has no close below it, none of that length or longer has.
    if (fence.length >= (open.get(fence[0]) ?? Infinity)) continue
    let close = at + 1
    while (close < lines.length && !(lines[close].trim().startsWith(fence) && !lines[close].trim().replaceAll(fence[0], ''))) close++
    if (close === lines.length) {
      open.set(fence[0], fence.length)
      continue
    }
    kept.fill('', at, close + 1)
    at = close
  }
  return kept
}

const said = (line) => {
  const value = line.replace(new RegExp(`^${MARKS}`), '').trim()
  return VALUE.test(value) && !PLACEHOLDER.test(value.replace(/^[`"'“(\[*_]+/, ''))
}

/**
 * What [text] says of its states: `settled`, `proposed` when nobody confirmed them, or `missing`. The
 * line's value stands on it, right under it, or in a list after one blank line, unless those are
 * checkboxes, which are the next criteria. An issue may hold several lines, and the last stands, filled in
 * or not, since the comments follow the body. One in a quote, or with no emphasis, counts only where no
 * other does, as a comment can quote the line or begin with the word; one in a code block never does.
 * Settled states whose last `**Choices:**` line still holds the marker are `proposed` too.
 */
export function statesOf(text) {
  const lines = withoutCode(text.split(/\r?\n/))
  const labels = lines.flatMap((line, at) => {
    const [label, ...emphasis] = LABEL.exec(line) ?? []
    return label === undefined ? [] : [{ at, rest: line.slice(label.length), bold: emphasis.some(Boolean), quoted: /^\s*>/.test(line) }]
  })
  const label = labels.findLast(({ bold, quoted }) => bold && !quoted) ?? labels.findLast(({ quoted }) => !quoted) ?? labels.at(-1)
  if (!label) return 'missing'
  const after = lines.slice(label.at + 1)
  const end = after.findIndex((line) => LABEL.test(line) || (NEXT.test(line) && !LISTED.test(line)))
  const under = end < 0 ? after : after.slice(0, end)
  const first = label.rest.trim() || under[0]?.trim() || (LISTED.test(under[1] ?? '') && !CHECKBOX.test(under[1]) ? under[1] : '')
  if (!said(first)) return 'missing'
  const [states, ...later] = [label.rest, ...under].join('\n').trim().split(/\n[ \t]*\n/)
  const choices = lines.findLastIndex((line) => CHOICES.test(line) && !/^\s*>/.test(line))
  const chosen = choices < 0 ? '' : lines.slice(choices).join('\n').split(/\n[ \t]*\n/)[0]
  return isUnconfirmed(states) || UNCONFIRMED[0].test(chosen) || later.some((each) => (LISTED.test(each) ? UNCONFIRMED[0] : PROPOSED).test(each)) ? 'proposed' : 'settled'
}
