/** Reading Markdown tables, for the scripts that read a resolutions pack or an agent's report. */

/** The cells of the Markdown table row [line], trimmed, split at every pipe not escaped as `\|`. */
export const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim())
