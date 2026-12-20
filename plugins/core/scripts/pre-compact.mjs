#!/usr/bin/env node
/**
 * PreCompact hook: Claude Code uses what it prints as the instructions for the compaction's
 * summary, so the summary is written as a handoff, carrying what core's reference lists, and the
 * workflow continues through the compaction rather than stopping for a handoff and a `/clear`.
 *
 * Never blocks: blocking a compaction at the context limit fails the request. It prints the
 * instructions even when its input can't be read, and nothing only when its own reference can't.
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

function main() {
  let payload = {}
  try {
    payload = JSON.parse(readFileSync(0, 'utf8'))
  } catch {
    // An unreadable payload still gets the instructions, without the issue line.
  }
  const items = readFileSync(CONTENTS, 'utf8').split('\n').filter((line) => line.startsWith('- '))
  const lines = [
    'Write this summary as a handoff for the session that continues after the compaction. Leave out tool output, file contents and finished detours; keep what the next session needs to carry on.',
    issueLine(payload.cwd ?? process.env.CLAUDE_PROJECT_DIR),
    '',
    'It carries:',
    ...items,
  ]
  process.stdout.write(`${lines.filter((line) => line !== null).join('\n')}\n`)
}

try {
  main()
} catch {
  // Fail open: a compaction always runs.
}
