/**
 * An issue's text as the sign-off saves it: `gh issue view <n>; gh issue view <n> --comments`, one after the
 * other for a branch of several issues, or a local tracker's file.
 */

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

/** The part of [text] that is of each issue, by number: gh gives the number a line of its own, `number:<tab>12`. */
export const byIssue = (text) => new Map(partsOf(text).reverse())

const partsOf = (text) => text.split(/^(?=number:\t\d+\s*$)/m).filter((part) => /^number:\t\d/.test(part)).map((part) => [/\d+/.exec(part)[0], part])

/** What is wrong with [file]'s [text] when it holds two texts of one issue that ask for different things: anyone's comment can hold such a line, and criteria of their own. */
export function forged(text, file) {
  const parts = partsOf(text)
  const twice = [...new Set(parts.map(([issue]) => issue))].filter((issue) => new Set(parts.filter(([each]) => each === issue).map(([, part]) => criteriaIn(part).join('\n'))).size > 1)
  return twice.length ? `${file} holds more than one text of issue ${twice.join(' and ')}, so a comment may give criteria that aren't the issue's. Save each issue's body alone, under a line "number:<tab><n>" of its own.` : null
}

/**
 * The checklist items of the acceptance criteria section in an issue's [text], or of the whole body when it has
 * no such heading, in order, each with the lines indented under it, less the comments gh prints after the body.
 * The nth is `AC-<issue>.<n>`.
 */
export function criteriaIn(text) {
  const lines = text.split(new RegExp(COMMENT.source, 'm'))[0].split(/\r?\n/)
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
