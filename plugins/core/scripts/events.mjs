/**
 * The workflow event log: what core's hooks and scripts did on an issue, one JSON line per
 * event, in `<git common dir>/skrymer-ai/events/<issue>.jsonl` beside the session ledger, so it
 * is never committed. Each issue the branch names gets the event, by the session ledger's rule; on
 * the default branch or a branch naming no issue nothing is logged. Every line carries `at`,
 * `session`, `issue`, `branch`, `by` (the hook or script) and `type`, then the event's own
 * fields; the schema is ADR 0043's. `transcript.mjs run --instance` summarises it for the retro.
 *
 * Logging fails open: a write that fails is dropped, and never changes what a hook or script
 * answers.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { issueAt } from './session-ledger.mjs'

/** The event log directory, under the repo's common git dir. */
export const EVENTS_DIR = join('skrymer-ai', 'events')

/** The event log of [issue] in the repo whose common git dir is [common]. */
export const eventsFile = (common, issue) => join(common, EVENTS_DIR, `${issue}.jsonl`)

/**
 * Appends a [type] event with [fields] to the log of each issue the repo at [cwd] works on. [by]
 * names the emitter; [session] defaults to the session Claude Code names in a Bash command's
 * environment; [at] is an `issueAt` already resolved, to spare reading it again. Gives whether it was logged.
 */
export function logEvent(type, fields = {}, { by, cwd = process.cwd(), session = process.env.CLAUDE_CODE_SESSION_ID, at: resolved } = {}) {
  try {
    const at = resolved ?? issueAt(cwd)
    if (!at) return false
    mkdirSync(join(at.common, EVENTS_DIR), { recursive: true })
    const time = new Date().toISOString()
    for (const issue of at.issues) {
      const event = { at: time, session: session ?? null, issue, branch: at.branch, by: by ?? null, type, ...fields }
      appendFileSync(eventsFile(at.common, issue), `${JSON.stringify(event)}\n`)
    }
    return true
  } catch {
    // Fail open: an event that can't be written is dropped.
    return false
  }
}

/** Every event in the log at [file] that parses, and how many of its lines didn't. */
export function readEventLog(file) {
  if (!existsSync(file)) return { events: [], unreadable: 0 }
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
  const events = lines.flatMap((line) => {
    try {
      return [JSON.parse(line)]
    } catch {
      return []
    }
  })
  return { events, unreadable: lines.length - events.length }
}

/** Every event in the log at [file] that parses. */
export const readEvents = (file) => readEventLog(file).events

let input

/** The hook's stdin, read once, so a hook and the wrapper logging its decision both see it. */
export function hookInput() {
  input ??= readFileSync(0, 'utf8')
  return input
}

const REASON_CHARS = 500

/** [text] parsed as JSON, or an empty answer when it is empty or not JSON. */
function parsed(text) {
  try {
    return text ? JSON.parse(text) : {}
  } catch {
    return {}
  }
}

/**
 * Runs the PreToolUse gate [main] as [gate], [fail] answering an error it throws as before, and
 * logs its decision: `deny` with its reason, `error` with the message it printed or threw, or `allow` when [main]
 * returned true, having judged the write; a write the gate doesn't judge (no project config, a
 * file it doesn't gate) is not logged. Each with the file and how long it took. What the gate
 * prints is left exactly as it was.
 */
export async function gated(gate, main, fail = () => {}) {
  const started = performance.now()
  const printed = []
  const write = process.stdout.write
  process.stdout.write = function (chunk, ...rest) {
    printed.push(String(chunk))
    return write.call(this, chunk, ...rest)
  }
  let threw = null
  let judged = false
  try {
    judged = (await main()) === true
  } catch (error) {
    threw = error ?? new Error('the gate threw')
    fail(error)
  } finally {
    process.stdout.write = write
  }
  try {
    const ms = Math.round(performance.now() - started)
    const payload = input === undefined ? {} : JSON.parse(input)
    const answer = parsed(printed.join(''))
    const out = answer.hookSpecificOutput ?? {}
    const denied = out.permissionDecision === 'deny'
    if (!denied && !threw && !judged) return
    const decision = denied ? 'deny' : threw ? 'error' : 'allow'
    const reason = denied ? String(out.permissionDecisionReason ?? '').slice(0, REASON_CHARS) : threw ? String(answer.systemMessage ?? threw.message ?? threw).slice(0, REASON_CHARS) : undefined
    const file = payload.tool_input?.file_path
    logEvent('gate', { gate, decision, ...(reason !== undefined && { reason }), ...(file && { file }), ...(payload.agent_id && { agentId: payload.agent_id }), ms }, { by: gate, cwd: payload.cwd ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd(), session: payload.session_id })
  } catch {
    // Fail open: a decision that can't be logged is still the decision.
  }
}
