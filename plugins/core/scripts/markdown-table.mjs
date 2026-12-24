/** Reading Markdown tables, for the scripts that read a resolutions pack or an agent's report. */

/** The cells of the Markdown table row [line], trimmed, split at every pipe not escaped as `\|`. */
export const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim())

/** What stops a script, its message saying why and what to do. */
export class Stop extends Error {}

/** The rows of the first table under the [heading], as objects keyed by [columns], or a Stop when it isn't there. */
export function tableUnder(markdown, heading, columns) {
  const lines = markdown.split('\n')
  const start = lines.findIndex((line) => new RegExp(`^#{1,6}\\s+${heading}\\s*$`, 'i').test(line))
  if (start === -1) throw new Stop(`the pack has no "${heading}" section with its table: | ${columns.join(' | ')} |.`)
  const table = []
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(line)) break
    if (line.trim().startsWith('|')) table.push(line)
  }
  if (table.length < 2 || cells(table[0]).join('|').toLowerCase() !== columns.join('|')) {
    throw new Stop(`the pack's "${heading}" table has the columns | ${columns.join(' | ')} |.`)
  }
  return table.slice(2).map((line) => Object.fromEntries(columns.map((column, i) => [column, cells(line)[i] ?? ''])))
}
