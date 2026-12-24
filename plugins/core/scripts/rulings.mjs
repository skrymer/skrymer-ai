/**
 * What the user ruled on a question while a sign-off ran, as its resolutions pack quotes it from the issue:
 * `RULED: "<the user's words>" — <what was done>`, ending ` — D-<n>` where it settles a decision published for
 * their review. The pack lint holds the cell to the issue, and the decisions script takes the words as the
 * user's answer on that entry while the sign-off that decided it still runs.
 */

import { agentsOwnIn, flat, straight, trusted } from './issue-text.mjs'

/** The columns of a pack's Resolutions table. */
export const RESOLUTIONS = ['id', 'agent', 'finding', 'remedy', 'resolution', 'class', 'step']

const RULED = /^RULED: "([^"]+)" — \S/
/** How a cell ends that names an entry of the decisions file. */
export const LOGGED = / — (D-\d+)$/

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
