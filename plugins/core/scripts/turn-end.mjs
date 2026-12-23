#!/usr/bin/env node
/**
 * Stop hook: a turn inside a running sign-off doesn't end with nothing running (ADR 0060). A
 * sign-off that stops between two gates sits idle until the user notices, and says nothing is wrong.
 *
 * A session is in a sign-off from the `sign-off-plan` event it logs on this branch, or, with none of its
 * own still running, from the first gate it runs in the last one another session planned there, until `sign-off.mjs done`, or until the retro
 * miner, its last agent, has returned. One whose last gate is over STALE_MS old was abandoned, and one
 * planned before `done` existed (its plan has no `ends`) is left alone. There, a turn that ends is
 * refused, unless:
 *   - something will wake the session: a background task or a scheduled wakeup. A task that never
 *     ends, such as a server, can't be told from one that will, so it lets the turn end too;
 *   - the conductor paused it with `sign-off.mjs pause`, for a question to the user or because they
 *     said to stop. A pause holds for the one turn that ends on it, and work after it voids it;
 *   - no work was logged since the last refusal, so a session that can't go on isn't held in a loop.
 *     `stop_hook_active` can't tell that: it stays true for the rest of a turn that did go on.
 *
 * Logs each refusal and each pause used to the issue's event log, so it holds only on a branch that
 * names an issue. Fails open: an input or a log it can't read lets the turn end.
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { eventsFile, logEvent, readEvents } from './events.mjs'
import { issueAt } from './session-ledger.mjs'
import { sh } from './shell-quote.mjs'

const SIGN_OFF = join(dirname(fileURLToPath(import.meta.url)), 'sign-off.mjs')

/** The events only a gate of a sign-off logs, each with the words that name it. */
const GATE_EVENTS = {
  'sign-off-plan': () => 'the plan',
  check: ({ stack }) => `the check of ${stack}`,
  brief: ({ name }) => `the brief of ${name}`,
  'test-weakening': () => 'the test weakening check',
  findings: () => 'the pack lint',
  verify: ({ command }) => `verify's ${command}`,
}

/** How long after its last gate a sign-off with no end recorded counts as abandoned. */
const STALE_MS = 6 * 60 * 60 * 1000
const LAST_AGENT = /(?:^|:)retro-miner$/

/** Whether [event] shows work went on: a gate's own, a judged write, or a named agent's. Claude Code logs an unnamed agent's end around plain talk. */
const isWork = ({ type, agent }) => type in GATE_EVENTS || type === 'gate' || (/^agent-(?:start|end)$/.test(type) && Boolean(agent))

/**
 * Why [session]'s turn on [branch] may not end, from the issue's [events] at [now], or null when it
 * may; and whether that uses up a pause.
 */
export function hold(events, session, branch, now = Date.now()) {
  const here = events.filter((event) => event && event.branch === branch)
  const isPlan = ({ type }) => type === 'sign-off-plan'
  const planned = here.findLastIndex((event) => isPlan(event) && event.session === session)
  const over = (from) => here.slice(from).some(({ type, agent, session: by }) => type === 'sign-off-done' || (type === 'agent-end' && by === session && LAST_AGENT.test(agent)))
  const start = planned < 0 || over(planned) ? here.findLastIndex(isPlan) : planned
  if (start < 0 || !here[start].ends || over(start)) return { reason: null }
  const own = here.slice(start).filter((event) => event.session === session)
  const last = own.findLast(({ type }) => type in GATE_EVENTS)
  if (!last || now - Date.parse(last.at) > STALE_MS) return { reason: null }
  const latest = (test) => own.findLastIndex(test)
  const typed = (name) => latest(({ type }) => type === name)
  if (typed('sign-off-pause') > Math.max(typed('sign-off-paused'), latest(isWork))) return { reason: null, paused: true }
  if (typed('turn-refused') > latest(isWork)) return { reason: null }
  const gates = here[start].gates?.join(', ')
  return {
    reason:
      `The sign-off is still running, and this turn would end with nothing running, so it would sit idle until the user noticed. ` +
      `The last step it logged is ${GATE_EVENTS[last.type](last)}${gates ? `; its gates, in order, are ${gates}` : ''}. Go on with the next step now. ` +
      `If the user said to pause or stop, or a question only they can answer blocks every step left, run \`node ${sh(SIGN_OFF)} pause "<why>"\`, tell them the sign-off is paused, on what, and which step is next, and end the turn with no work after the pause, which would void it. ` +
      `If the sign-off is over, run \`node ${sh(SIGN_OFF)} done\`.`,
  }
}

function main() {
  const input = JSON.parse(readFileSync(0, 'utf8'))
  // Without both lists nothing says whether the session is waiting on something.
  if (!input.session_id || !Array.isArray(input.background_tasks) || !Array.isArray(input.session_crons)) return
  if (input.background_tasks.length || input.session_crons.length) return
  const at = issueAt(input.cwd)
  if (!at) return
  const { reason, paused } = hold(readEvents(eventsFile(at.common, at.issues[0])), input.session_id, at.branch)
  const log = (type) => logEvent(type, {}, { by: 'turn-end', session: input.session_id, at })
  if (paused) log('sign-off-paused')
  if (!reason) return
  log('turn-refused')
  process.stdout.write(JSON.stringify({ decision: 'block', reason }))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch {
    // Fail open: a turn whose sign-off can't be read ends.
  }
}
