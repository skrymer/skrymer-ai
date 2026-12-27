#!/usr/bin/env node
/**
 * PreToolUse hook (Write, Edit): refuses the first write to a TDD-gated file on a branch whose GitHub
 * issue has no filled-in `**States:**` line, so what nobody settled is asked for before the build and
 * not found in the sign-off (`reference/states.md`). The sign-off's preflight still warns.
 *
 * It holds the work up once: each issue is refused at most once, whatever the session, and read at
 * most once in a session. Both are files in the repo's git dir, made before the refusal is given, so
 * one that can't be made refuses nothing. An issue that can't be read lets the write through, and a
 * later session asks again. An issue on a local tracker can't be found from the branch, since its
 * number repeats in each feature's folder.
 *
 * Fails open on any error: a gate that cannot read its input never blocks.
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { denyAs, isTddGated, loadConfigFor } from './config.mjs'
import { gated, hookInput } from './events.mjs'
import { statesOf } from './issue-states.mjs'
import { issueText } from './preflight.mjs'
import { issueAt } from './session-ledger.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const STATES = join(PLUGIN_ROOT, 'reference', 'states.md')

/** Makes the file [path], or returns false when it is there: of two writes at once, one makes it. */
function mark(path) {
  mkdirSync(dirname(path), { recursive: true })
  try {
    writeFileSync(path, '', { flag: 'wx' })
    return true
  } catch (error) {
    if (error.code === 'EEXIST') return false
    throw error
  }
}

const listed = (issues) => issues.map((issue) => `#${issue}`).join(' and ')

const refusal = (issues) =>
  `${listed(issues)} ${issues.length === 1 ? 'has' : 'have'} no filled-in **States:** line, so nothing says that loading, empty, failed and boundary behaviour was settled. ` +
  'What nobody settled comes up in the sign-off, one finding at a time, when the change is built. ' +
  `Before you write code, read ${STATES} and do one of these for each issue:\n` +
  '- The change has a screen, an endpoint, a job or a rule over data, and the user is there: settle the list with them, as one question, and write the answers into the issue.\n' +
  '- The same, and the user is not there: write your proposals into the issue as its criteria, end the line with "Proposed, not yet confirmed.", and go on.\n' +
  '- There is nothing to settle: add "**States:** none, no screen, endpoint, job or rule over data changes."\n' +
  'Then write the file again. This is asked once for an issue.'

async function main() {
  const payload = JSON.parse(hookInput())
  const filePath = payload?.tool_input?.file_path
  if (typeof filePath !== 'string') return
  const { dir, config } = await loadConfigFor(process.env.CLAUDE_PROJECT_DIR, filePath, PLUGIN_ROOT)
  // The TDD gate says so when the config doesn't load.
  if (!config || config.tracker.kind !== 'github' || !isTddGated(dir, filePath, config.tdd.files, config.tdd.ignore)) return
  const at = issueAt(dir)
  if (!at) return
  const records = join(at.common, 'skrymer-ai', 'settled-gate')
  const session = String(payload.session_id ?? 'none').replace(/[^\w-]/g, '')
  const unsettled = at.issues.filter((issue) => {
    if (existsSync(join(records, `${issue}.refused`)) || !mark(join(records, `${issue}.read-${session}`))) return false
    const text = issueText(dir, String(issue), config.tracker)
    return text !== null && statesOf(text) === 'missing'
  })
  const refused = unsettled.filter((issue) => mark(join(records, `${issue}.refused`)))
  if (refused.length) process.stdout.write(JSON.stringify(denyAs('settled-gate', refusal(refused))))
}

// Fail open: a gate that cannot read its input must not block a write.
await gated('settled-gate', main)
