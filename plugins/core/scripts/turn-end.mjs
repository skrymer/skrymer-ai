#!/usr/bin/env node
/**
 * Stop hook: a turn inside a running sign-off doesn't end with nothing running (ADR 0060). A
 * sign-off that stops between two gates sits idle until the user notices, and says nothing is wrong.
 *
 * A session is in a sign-off from the `sign-off-plan` event it logs on this branch, or, with none of its
 * own still running, from the first gate it runs in the last one another session planned there, until
 * `sign-off.mjs done`. One left for rework is held again from its next gate. One whose last gate is over
 * STALE_MS old was abandoned, unless it was paused since, and one planned before `done` existed (its plan has no `ends`) is left alone. There, a turn that ends is
 * refused, unless:
 *   - something will wake the session: a background task or a scheduled wakeup. A task that never
 *     ends, such as a server, can't be told from one that will, so it lets the turn end too;
 *   - the conductor paused it with `sign-off.mjs pause`, for a question to the user or because they
 *     said to stop. A pause holds for the one turn that ends on it, and work the conductor does after it
 *     voids it, not a judge that returns;
 *   - no work was logged or committed since the last refusal, so a session that can't go on isn't held in a loop.
 *     `stop_hook_active` can't tell that: it stays true for the rest of a turn that did go on.
 *
 * Logs each refusal and each pause used to the issue's event log, so it holds only on a branch that
 * names an issue. Fails open: an input it can't read, or a log it can't read or write, lets the turn end.
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gitIn } from './config.mjs'
import { eventsFile, logEvent, readEvents } from './events.mjs'
import { issueAt } from './session-ledger.mjs'
import { sh } from './shell-quote.mjs'
import { LEFT, newPhases, walk } from './sign-off-phases.mjs'
import { readEntries, skillCheck, withoutFailedSkills } from './transcript-entries.mjs'

const SIGN_OFF = join(dirname(fileURLToPath(import.meta.url)), 'sign-off.mjs')

/** The events only a gate of a sign-off logs, each with the words that name it. */
const GATE_EVENTS = {
  'sign-off-plan': () => 'the plan',
  check: ({ stack }) => `the check of ${stack}`,
  brief: ({ name }) => `the brief of ${name}`,
  mutation: ({ stack }) => `the mutation sweep of ${stack}`,
  'test-weakening': () => 'the test weakening check',
  findings: () => 'the pack lint',
  verify: ({ command }) => `verify's ${command}`,
}

/** Whether [event] is a gate of the sign-off for sure: a mutation sweep also runs on its own, so it starts and refreshes none. */
const isSignOffGate = ({ type }) => type in GATE_EVENTS && type !== 'mutation'

/** How long after its last gate a sign-off with no end recorded counts as abandoned. */
const STALE_MS = 6 * 60 * 60 * 1000

/** Whether [event] shows work went on: a gate's own, a judged write, or a named agent's. Claude Code logs an unnamed agent's end around plain talk. */
const isWork = ({ type, agent }) => type in GATE_EVENTS || type === 'gate' || (/^agent-(?:start|end)$/.test(type) && Boolean(agent))

/** Whether [event] is work the conductor itself did, not what an agent it had already launched did. */
const isOwnWork = (event) => isWork(event) && event.type !== 'agent-end' && !event.agentId

/**
 * Why [session]'s turn on [branch] may not end, from the issue's [events] at [now], or null when it
 * may; and whether that uses up a pause. [head] is the commit checked out, and [leftAt] gives when the
 * session last left the sign-off for rework, or null, read only when nothing else lets the turn end.
 */
export function hold(events, session, branch, { now = Date.now(), head = null, leftAt = () => null } = {}) {
  const here = events.filter((event) => event && event.branch === branch)
  const isPlan = ({ type }) => type === 'sign-off-plan'
  const planned = here.findLastIndex((event) => isPlan(event) && event.session === session)
  const over = (from) => here.slice(from).some(({ type }) => type === 'sign-off-done')
  const start = planned < 0 || over(planned) ? here.findLastIndex(isPlan) : planned
  if (start < 0 || !here[start].ends || over(start)) return { reason: null }
  const own = here.slice(start).filter((event) => event.session === session)
  const latest = (test) => own.findLastIndex(test)
  const typed = (name) => latest(({ type }) => type === name)
  const lastGate = latest(isSignOffGate)
  const gate = own[lastGate]
  const [paused, refused] = [typed('sign-off-paused'), typed('turn-refused')]
  if (!gate) return { reason: null }
  // A sweep that began in time is the sign-off's, however long it took.
  const sweep = own.findLast((event, at) => at > lastGate && event.type === 'mutation' && Date.parse(event.at) - (event.ms ?? 0) - Date.parse(gate.at) <= STALE_MS)
  const last = sweep ?? gate
  if (now - Date.parse(last.at) > STALE_MS && paused < lastGate) return { reason: null }
  if (typed('sign-off-pause') > Math.max(paused, latest(isOwnWork))) return { reason: null, paused: true }
  if (refused > Math.max(paused, latest(isWork)) && own[refused].head === head) return { reason: null }
  if (leftAt() > Date.parse(gate.at)) return { reason: null }
  const gates = here[start].gates?.join(', ')
  return {
    reason:
      `The sign-off is still running, and this turn would end with nothing running, so it would sit idle until the user noticed. ` +
      `The last step it logged is ${GATE_EVENTS[last.type](last)}${gates ? `; its gates, in order, are ${gates}` : ''}. Go on with the next step now. ` +
      `If the user said to pause or stop, or a question only they can answer blocks every step left, run \`node ${sh(SIGN_OFF)} pause "<why>"\`, tell them the sign-off is paused, on what, and which step is next, and end the turn with no work after the pause, which would void it. ` +
      `If the sign-off is over, run \`node ${sh(SIGN_OFF)} done\`.`,
  }
}

/** When the session whose Stop hook [input] this is last left its sign-off for rework, or null when it is in it. */
function leftAt({ transcript_path: path, cwd }) {
  if (!path || !existsSync(path)) return null
  const state = newPhases()
  walk(withoutFailedSkills(readEntries(path)), skillCheck(cwd), state)
  return state.phase === LEFT ? state.leftAt : null
}

function main() {
  const input = JSON.parse(readFileSync(0, 'utf8'))
  // Without both lists nothing says whether the session is waiting on something.
  if (!input.session_id || !Array.isArray(input.background_tasks) || !Array.isArray(input.session_crons)) return
  if (input.background_tasks.length || input.session_crons.length) return
  const at = issueAt(input.cwd)
  if (!at) return
  const file = eventsFile(at.common, at.issues[0])
  const head = gitIn(input.cwd, ['rev-parse', 'HEAD'])
  const events = readEvents(file)
  const { reason, paused } = hold(events, input.session_id, at.branch, { head, leftAt: () => leftAt(input) })
  const log = (type, fields) => logEvent(type, fields, { by: 'turn-end', session: input.session_id, at })
  if (paused) log('sign-off-paused')
  if (!reason) return
  log('turn-refused', { head })
  // A refusal that can't be recorded would be given again at every turn's end.
  if (readEvents(file).length === events.length) return
  process.stdout.write(JSON.stringify({ decision: 'block', reason }))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch {
    // Fail open: a turn whose sign-off can't be read ends.
  }
}
