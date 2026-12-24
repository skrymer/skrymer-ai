/**
 * What the user ruled on a question while a sign-off ran, as its resolutions pack quotes it from the issue:
 * `RULED: "<the user's words>" — <what was done>`, ending ` — D-<n>` where it settles a decision published for
 * their review. The pack lint holds the cell to the issue, and the decisions script takes the words as the
 * user's answer on that entry while the sign-off that decided it still runs.
 */

import { trusted } from './issue-text.mjs'

/** The columns of a pack's Resolutions table. */
export const RESOLUTIONS = ['id', 'agent', 'finding', 'remedy', 'resolution', 'class', 'step']

const RULED = /^RULED: "([^"]+)" — \S/
/** How a cell ends that names an entry of the decisions file. */
export const LOGGED = / — (D-\d+)$/

/**
 * What marks a criterion in the issue as the agent's own, not the user's: the words in brackets, or ending the
 * line after a dash. A sentence that only speaks of a decision may be the user's ruling on it.
 */
const AGENTS_OWN = /[([](?:decided by (?:the )?agent|agent(?:'s)? decision)\b[^)\]]*[)\]]|[—–-]\s*(?:decided by (?:the )?agent|agent(?:'s)? decision),?\s*D-\d+\W*$/i

/** [text] with straight quotes and no emphasis, as two copies of the same words may differ in both. */
export const straight = (text) => text.replaceAll(/[“”]/g, '"').replaceAll(/[‘’]/g, "'").replaceAll('**', '')

/** [text] as a quote is looked up in it: straight, on one line, and out of any block quote. */
export const flat = (text) => straight(text.replaceAll(/^[ \t]*>[ \t]?/gm, '')).replace(/\s+/g, ' ')

/** The user's words a RULED [cell] quotes, less how it ends, or null when it is out of form. */
export const ruling = (cell) => RULED.exec(straight(cell).replaceAll('\\|', '|'))?.[1] ?? null

/** What the pack's [rows] rule on published decisions: the words given for each entry, by its id, of those the user wrote in the [issue]'s text. */
export function ruledAnswers(rows, issue) {
  const { text } = trusted(issue.replaceAll('\r\n', '\n'))
  const [stated, agentsOwn] = [flat(text), agentsOwnIn(text)]
  const answers = new Map()
  for (const { resolution } of rows) {
    const [, id] = LOGGED.exec(resolution) ?? []
    const words = ruling(resolution.replace(LOGGED, ''))
    if (id && words && stated.includes(flat(words)) && !agentsOwn(words)) answers.set(id, [...(answers.get(id) ?? []), words])
  }
  return answers
}

/**
 * Whether every place [issueText] states some words is a criterion the agent wrote, as a function of the
 * words. A list item, numbered or not, a table row, a heading and a paragraph each stand alone, and a
 * marker alone in the one after a criterion marks that criterion.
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
