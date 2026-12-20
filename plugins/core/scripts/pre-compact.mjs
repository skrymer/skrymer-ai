#!/usr/bin/env node
/**
 * PreCompact hook: Claude Code uses what it prints as the instructions for the compaction's
 * summary, so the summary is written as a handoff, carrying what core's reference lists, and the
 * workflow continues through the compaction rather than stopping for a handoff and a `/clear`.
 *
 * Never blocks: blocking a compaction at the context limit fails the request. It prints the
 * instructions whatever its input, reading the issue from the project dir when the input has no
 * cwd, and leaves out only the list when its own reference can't be read.
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { issueAt } from './session-ledger.mjs'

const CONTENTS = join(dirname(fileURLToPath(import.meta.url)), '..', 'reference', 'handoff-contents.md')

/** The line naming the issue and branch the work at [cwd] is on, or null off an issue branch. */
function issueLine(cwd) {
  try {
    const at = issueAt(cwd)
    return at ? `The work is on issue ${at.issues.map((issue) => `#${issue}`).join(' and ')}, branch ${at.branch}.` : null
  } catch {
    return null
  }
}

/** The input as an object, or an empty one when it isn't JSON or isn't an object. */
function payloadOf(text) {
  try {
    const payload = JSON.parse(text)
    return payload && typeof payload === 'object' ? payload : {}
  } catch {
    return {}
  }
}

/** The lines introducing the reference's items, from its first bullet on with any wrapped lines, or none when it can't be read. */
function items() {
  try {
    const text = readFileSync(CONTENTS, 'utf8')
    return ['', 'It carries:', text.slice(text.indexOf('\n- ') + 1).trimEnd()]
  } catch {
    return []
  }
}

function main() {
  const payload = payloadOf(readFileSync(0, 'utf8'))
  const custom = typeof payload.custom_instructions === 'string' && payload.custom_instructions.trim()
  const lines = [
    'Write this summary as a handoff for the session that continues after the compaction. Drop stale tool output and finished detours, but keep the code, error text and test output the work in progress depends on.',
    custom ? "Where the user's own instructions for this compaction differ from this, follow theirs." : null,
    issueLine(typeof payload.cwd === 'string' ? payload.cwd : process.env.CLAUDE_PROJECT_DIR),
    ...items(),
  ]
  process.stdout.write(`${lines.filter((line) => line !== null).join('\n')}\n`)
}

try {
  main()
} catch {
  // Fail open: a compaction always runs.
}
