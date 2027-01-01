/**
 * What the TDD gate asks before it has a write judged: whether the issue the branch names settled its
 * states (`reference/states.md`), so what nobody settled is asked for before the build and not found in
 * the sign-off. The sign-off's preflight still warns.
 *
 * It is part of the TDD gate and no hook of its own: Claude Code runs a write's hooks side by side and
 * shows the agent one refusal, which was the slowest hook's when measured, so a refusal given once
 * would be lost behind the TDD gate's.
 *
 * It holds the work up once: each issue is refused at most once, whatever the session, and read at
 * most once in a session. Both are files in the repo's git dir, made before the refusal is given, so
 * one that can't be made refuses nothing. An issue that can't be read lets the write through, and a
 * later session asks again. An issue on a local tracker can't be found from the branch, since its
 * number repeats in each feature's folder.
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { statesOf } from './issue-states.mjs'
import { issueText } from './issue-source.mjs'
import { issueAt } from './session-ledger.mjs'

const STATES = join(dirname(fileURLToPath(import.meta.url)), '..', 'reference', 'states.md')
/** No further issue is read after this long. A read takes 10 seconds at most, so all of them take under 25, which the hook's timeout leaves beside Probity's. */
const READING_MS = 15_000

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

/**
 * The refusal of a gated write in the project at [dir] whose branch names issues that settled nothing,
 * or null. Null too when the check itself fails: it never blocks a write it can't judge.
 */
export function unsettled(dir, { tracker }, session) {
  if (tracker.kind !== 'github') return null
  try {
    const at = issueAt(dir)
    if (!at) return null
    const records = join(at.common, 'skrymer-ai', 'settled')
    const reader = String(session ?? 'none').replace(/[^\w-]/g, '')
    const started = Date.now()
    const missing = at.issues.filter((issue) => {
      if (existsSync(join(records, `${issue}.refused`)) || Date.now() - started > READING_MS || !mark(join(records, `${issue}.read-${reader}`))) return false
      const text = issueText(dir, String(issue), tracker)
      return text !== null && statesOf(text) === 'missing'
    })
    const refused = missing.filter((issue) => mark(join(records, `${issue}.refused`)))
    return refused.length ? refusal(refused) : null
  } catch {
    return null
  }
}
