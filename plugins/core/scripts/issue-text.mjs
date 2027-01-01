/**
 * An issue's text as the sign-off saves it: `gh issue view <n>; gh issue view <n> --comments`, one after the
 * other for a branch of several issues, or a local tracker's file.
 */

import { statesOf } from './issue-states.mjs'

/** A comment's header as gh prints it when its output is saved. */
const COMMENT = /^author:\t(.*)\r?\nassociation:\t(.*)$/gm

/**
 * The [issue] text up to its first comment by someone who can't write to the repo, `{ text, stranger }`,
 * naming them when there was one. Anyone may comment on a public repo, and a stranger's "ruling" would silence
 * every judge. What follows such a comment is left out too, since its text could hold a header that looks like the owner's.
 */
export function trusted(issue) {
  const found = [...issue.matchAll(COMMENT)].find(([, , association]) => !['owner', 'member', 'collaborator'].includes(association.trim().toLowerCase()))
  return found ? { text: issue.slice(0, found.index), stranger: found[1].trim() } : { text: issue }
}

/** A line that records what the user ruled on. */
const RULING = /^\s*[-*] \*\*Ruling[^*]*:?\*\*:?\s*(\S.*)$/gm

/** What the user has ruled on in the [text] `trusted` returned: each Ruling line's question and their words. */
export const rulingsIn = (text) => [...text.matchAll(RULING)].map((match) => match[1].trim())

/** The part of [text] that is of each issue, by number: gh gives the number a line of its own, `number:<tab>12`. */
export const byIssue = (text) => new Map(partsOf(text).reverse())

const partsOf = (text) => text.split(/^(?=number:\t\d+\s*$)/m).filter((part) => /^number:\t\d/.test(part)).map((part) => [/\d+/.exec(part)[0], part])

/** What is wrong with [file]'s [text] when it holds two texts of one issue that ask for different things: anyone's comment can hold such a line, and criteria of their own. */
export function forged(text, file) {
  const parts = partsOf(text)
  const twice = [...new Set(parts.map(([issue]) => issue))].filter((issue) => new Set(parts.filter(([each]) => each === issue).map(([, part]) => markedCriteriaIn(part).join('\n'))).size > 1)
  return twice.length ? `${file} holds more than one text of issue ${twice.join(' and ')}, so a comment may give criteria that aren't the issue's. Save each issue's body alone, under a line "number:<tab><n>" of its own.` : null
}

/**
 * The checklist items of the acceptance criteria section in an issue's [text], or of the whole body when it has
 * no such heading, in order, each with the lines indented under it, less the comments gh prints after the body.
 * The nth is `AC-<issue>.<n>`. The mark that gives one its level is left out, since it is none of its words.
 */
export const criteriaIn = (text) => markedCriteriaIn(text).map(withoutLevel)

const CHECKBOX = String.raw`^(\s*[-*+]\s+\[[ xX]\]\s+)`
/** A mark in its place, right after the checkbox; a link there is the criterion's own. */
const markOf = (words) => new RegExp(String.raw`${CHECKBOX}\[(${words})\](?![([])\s*`, 'i')
const LEVEL = markOf('important|low')
const MISNAMED = markOf('critical|high|minor|trivial')
const withoutLevel = (line) => line.replace(LEVEL, '$1')

/** The criteria in [text], each whole as it stands, whose mark is a word close to a level and is none. */
export const misnamedLevels = (text) => markedCriteriaIn(text).filter((line) => MISNAMED.test(line))

/**
 * The criteria in an issue's [text], each `{ words, level, marked, own }`: its words as `criteriaIn` gives them, less the checkbox;
 * its level, `important`, `low` or `normal`; how it is `marked`, if it is; and whether it is the agent's `own`. A low mark is the
 * user's to give, since it skips checks, so one on the agent's own criterion, or in a list nobody confirmed, counts as normal.
 */
export function criteriaWithLevels(text) {
  const body = bodyIn(text)
  const proposed = /\bproposed, not yet confirmed\b/i.test(flat(body)) || statesOf(body) === 'proposed'
  const isOwn = agentsOwnIn(body)
  return markedCriteriaIn(text).map((line) => {
    const words = flat(withoutLevel(line).replace(new RegExp(CHECKBOX), '')).trim()
    const marked = LEVEL.exec(line)?.[2].toLowerCase()
    const own = AGENTS_OWN.test(words) || isOwn(words)
    return { words, level: marked === 'low' && (proposed || own) ? 'normal' : (marked ?? 'normal'), marked, own }
  })
}

/** [text] less the comments gh prints after the body. */
const bodyIn = (text) => text.split(new RegExp(COMMENT.source, 'm'))[0]

/** The criteria as `criteriaIn` reads them, each with its mark. */
function markedCriteriaIn(text) {
  const lines = bodyIn(text).split(/\r?\n/)
  const start = lines.findIndex((line) => /^#{1,6}\s+acceptance criteria\b/i.test(line))
  let section = lines
  if (start >= 0) {
    const level = lines[start].match(/^#+/)[0].length
    const end = lines.findIndex((line, i) => i > start && /^(#+)\s/.test(line) && line.match(/^#+/)[0].length <= level)
    section = lines.slice(start + 1, end < 0 ? undefined : end)
  }
  const criteria = []
  let open = false
  for (const line of section) {
    if (/^\s*[-*+]\s+\[[ xX]\]\s/.test(line)) open = criteria.push(line) > 0
    else if (open && /^\s+\S/.test(line)) criteria.push(`${criteria.pop()} ${line.trim()}`)
    else open = false
  }
  return criteria
}

/** [text] with straight quotes and no emphasis, as two copies of the same words may differ in both. */
export const straight = (text) => text.replaceAll(/[“”]/g, '"').replaceAll(/[‘’]/g, "'").replaceAll('**', '')

/** [text] as two copies of the same words are compared: with straight quotes, on one line, and without emphasis or a quoted block's marks. */
export const flat = (text) => straight(text.replaceAll(/^[ \t]*>[ \t]?/gm, '')).replace(/\s+/g, ' ')

/**
 * What marks a criterion in the issue as the agent's own, not the user's: the words in brackets, or ending the
 * line after a dash. A sentence that only speaks of a decision may be the user's ruling on it.
 */
const AGENTS_OWN = /[([](?:decided by (?:the )?agent|agent(?:'s)? decision)\b[^)\]]*[)\]]|[—–-]\s*(?:decided by (?:the )?agent|agent(?:'s)? decision),?\s*D-\d+\W*$/i

/**
 * Whether every place [issueText] states some words is a criterion the agent wrote, as a function of the
 * words. A list item, numbered or not, a table row, a heading and a paragraph
 * each stand alone, and a marker alone in the one after a criterion marks that criterion.
 */
export function agentsOwnIn(issueText) {
  const items = []
  let text = ''
  for (const raw of issueText.split(/\n(?=[ \t>]*(?:[-*+][ \t]|\d+[.)][ \t]|\||#{1,6}[ \t]|\n))/)) {
    const words = flat(raw).trim()
    if (!words) continue
    const own = AGENTS_OWN.test(words)
    const above = items.at(-1)
    if (own && above && /^[-*+\s]*[([][^)\]]*[)\]]\W*$/.test(words)) above.own = true
    const from = text ? text.length + 1 : 0
    text += `${text ? ' ' : ''}${words}`
    items.push({ from, to: text.length, own })
  }
  return (quoted) => {
    const words = flat(quoted).trim()
    const places = []
    for (let at = text.indexOf(words); words && at >= 0; at = text.indexOf(words, at + 1)) places.push(items.some(({ from, to, own }) => own && from < at + words.length && at < to))
    return places.length > 0 && places.every(Boolean)
  }
}
