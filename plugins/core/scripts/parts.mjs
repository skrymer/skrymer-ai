/**
 * [text], a starter file or template, with each part between a line naming `<[name]>` and one
 * naming `</[name]>` kept, the marker lines dropped, when [kept], else left out, so the file reads
 * as if it never had the part. A part standing as a block of its own, at the top or after a blank
 * line, goes with the blank line after it; one ending a block, such as a table's last row or a
 * file's last lines, leaves that blank line, or the file's last newline, to end the block, so what
 * follows isn't joined to it (#373). The planner hands it to every pack's steps (new.mjs's `plan`),
 * since a pack can't import another's helpers.
 */
export function withPart(text, name, kept) {
  const out = []
  let skipping = false
  let blankAfter = false
  for (const line of text.split('\n')) {
    if (line.includes(`<${name}>`)) {
      skipping = !kept
      continue
    }
    if (line.includes(`</${name}>`)) {
      skipping = false
      blankAfter = !kept && (out.length === 0 || out.at(-1).trim() === '')
      continue
    }
    const droppedBlank = blankAfter && line.trim() === ''
    blankAfter = false
    if (!skipping && !droppedBlank) out.push(line)
  }
  return out.join('\n')
}
