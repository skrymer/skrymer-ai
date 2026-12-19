/**
 * Reading the entries of a session JSONL Claude Code writes, shared by the transcript reader and
 * the scripts that read one agent's report from it, so there is one way to find a hand-back.
 */

import { readFileSync } from 'node:fs'

/** The tool an agent hands its report back through. */
export const HANDBACK = 'SubagentHandback'

/** Every line of the session JSONL at [path] that parses. */
export function readEntries(path) {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((text) => {
      try {
        return [JSON.parse(text)]
      } catch {
        return []
      }
    })
}

/** The tool_use blocks of an assistant [entry]. */
export const toolUses = (entry) => (entry.type === 'assistant' && Array.isArray(entry.message?.content) ? entry.message.content.filter((block) => block.type === 'tool_use') : [])
