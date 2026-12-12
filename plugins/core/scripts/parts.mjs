/**
 * [text], a starter file or template, with each part between a line naming `<[name]>` and one
 * naming `</[name]>` kept, the marker lines dropped, when [kept], else left out with the blank line
 * after it, so the file reads as if it never had the part. The planner hands it to every pack's
 * steps (new.mjs's `plan`), since a pack can't import another's helpers.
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
      blankAfter = !kept
      continue
    }
    const droppedBlank = blankAfter && line.trim() === ''
    blankAfter = false
    if (!skipping && !droppedBlank) out.push(line)
  }
  return out.join('\n')
}
