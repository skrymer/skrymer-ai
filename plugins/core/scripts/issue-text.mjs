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
export function byIssue(text) {
  const parts = text.split(/^(?=number:\t\d+\s*$)/m).filter((part) => /^number:\t\d/.test(part)).map((part) => [/\d+/.exec(part)[0], part])
  // The first, as a comment could hold such a line too.
  return new Map(parts.reverse())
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
