/** How a resolutions pack's cell quotes the user from the issue, and how the quote is looked up there. */

export const RULED = /^RULED: "([^"]+)" — \S/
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
