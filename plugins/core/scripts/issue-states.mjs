/**
 * Reads the `**States:**` line of `reference/states.md` in an issue's text: what its criteria settle
 * of its screen's, endpoint's or job's states, or that there are none to settle.
 */

/** A line's quote, bullet, number and checkbox marks. */
const MARKS = String.raw`[ \t>]{0,20}(?:(?:[-+*]|\d{1,3}[.)])[ \t]{1,8})?(?:\[[ xX]\][ \t]{1,4})?`
const LABEL = new RegExp(String.raw`^${MARKS}([*_]{0,3})States([*_]{0,3}):([*_]{0,3})`, 'i')
const LISTED = /^[ \t>]{0,20}(?:[-+*]|\d{1,3}[.)])[ \t]/
const CHECKBOX = /^[ \t>]{0,20}[-+*][ \t]+\[[ xX]\]/
/** What ends the label's section: a heading, or another bold label. */
const NEXT = new RegExp(String.raw`^(?:#{1,6}[ \t]|${MARKS}(?:\*\*|__)[^*_\n]{1,40}(?::(?:\*\*|__)|(?:\*\*|__):)[ \t]*$|${MARKS}(?:\*\*|__)[^*_\n]{1,40}:(?:\*\*|__))`)

/** A word that stands for an answer nobody gave: `TBD` whatever follows it, the others only alone. */
const PLACEHOLDER = /^(?:(?:TB[DCA]|TODO)(?![\p{L}\p{N}])|(?:pending|to be (?:decided|confirmed))[\s.…!?*_)`"'\]]*$)/iu
const VALUE = /^[`"'“(\[*_]{0,4}[\p{L}\p{N}\p{Extended_Pictographic}]/u
/** The marker states.md puts on proposals, at the start of a clause, however it is worded; "an unconfirmed order" is no marker. */
const UNCONFIRMED = /(?:^|[.;:,(–—-]\s{0,4})(?:proposed\b[\s,;:–—-]{0,4})?(?:but\s+)?(?:not\s+(?:yet\s+)?confirmed\b|unconfirmed[\s.)*_]{0,8}$)/im
/** The marker as a paragraph after the states, where only its own words count: a comment may say that something else isn't confirmed. */
const PROPOSED = /^[\s*_(]{0,8}proposed\b[\s,;:–—-]{0,4}(?:but\s+)?(?:not\s+(?:yet\s+)?confirmed|unconfirmed)\b/i

/** [lines] with those of each fenced code block emptied. */
function withoutCode(lines) {
  let fence = null
  return lines.map((line) => {
    const mark = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    const inside = fence !== null
    if (!inside && mark) fence = mark
    else if (inside && mark?.startsWith(fence)) fence = null
    return inside || mark ? '' : line
  })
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
  return UNCONFIRMED.test(states) || later.some((each) => LISTED.test(each) ? UNCONFIRMED.test(each) : PROPOSED.test(each)) ? 'proposed' : 'settled'
}
