/**
 * Where a conductor stands in its sign-off, read from its transcript entries: the one definition
 * the instance summary's phase split, the rework report and the session-start reload line share,
 * so what counts as rework and what counts as a running sign-off can't drift apart.
 */

import { toolResults, toolUses, typedPrompt } from './transcript-entries.mjs'

/** The sign-off's skill, which conducts it. */
export const SIGN_OFF = 'core:feature-sign-off'

/** The skills the sign-off invokes as its own phases, in order; each is part of the sign-off, not a gate. */
export const SIGN_OFF_PHASES = ['core:sign-off-judging', 'core:sign-off-close']

/** The phase the sign-off ends in, with its report. */
const CLOSE = 'core:sign-off-close'

/** A skill a running sign-off may start without leaving it, besides its phases: a mid-run handoff. */
const HANDOFF = 'core:handoff'

/** Before the sign-off, in it, in rework after leaving it, back in it, and after it finished with its report. */
export const [BEFORE, SIGNING, LEFT, REENTERED, DONE] = ['before', 'signing', 'left', 're-entered', 'done']

/** The label of a line no skill runs on. */
export const NO_SKILL = '(no skill)'

/** The sign-off's own commands whose failure stops it: its preflight, its plan and its check. */
const STOPPING = /\bsign-off\.mjs\b|\bpreflight\.mjs\b[^\n;&|]*--sign-off\b/

/** The heading the sign-off's report opens with (references/report-template.md). */
const REPORT = /^## Feature sign-off\b/m

/** [skill] under core's namespace, whether it was named with it or bare. */
const asCore = (skill) => `core:${skill.split(':').pop()}`

/** Whether the sign-off is running in [state]: entered or re-entered, and neither left nor finished. */
export const isRunning = (state) => state.phase === SIGNING || state.phase === REENTERED

/** The phase state `walk` carries across an instance's sessions, before the sign-off. */
export const newPhases = () => ({ phase: BEFORE, failed: false, checks: new Set(), invoked: new Set(), from: new Map(), starts: [] })

/**
 * Labels each of a conductor's [entries] with the skill running and the phase, carrying the phase
 * across sessions in [state]. A skill runs from its Skill call or slash command until the next
 * prompt the user types or the next skill; only plugin and user skills count, by [isSkill], and a
 * built-in command (`/context`, `/compact`) is neither a skill nor a prompt. The sign-off starts at
 * its first Skill call or command, and invoking it again while it runs, as a reload after a
 * compaction does, changes nothing.
 *
 * Its phase skills and a mid-run handoff run inside it, never as gates: starting one never leaves
 * it, and [state] notes each phase invoked since the sign-off was last entered. Any other skill the
 * user starts leaves it for rework. So does a stop: after its preflight, its plan or its check
 * fails, the next prompt typed or skill started leaves it, the phase skill's own call excepted; a
 * passing run of one of them clears the stop. It finishes when its report follows the close phase.
 * Starting it again after leaving or finishing is its re-entry.
 */
export function walk(entries, isSkill, state) {
  let skill = null
  return entries.map((entry) => {
    const at = Date.parse(entry.timestamp)
    const prompt = typedPrompt(entry, isSkill)
    const called = toolUses(entry).filter((block) => block.name === 'Skill' && typeof block.input?.skill === 'string' && isSkill(block.input.skill)).at(-1)?.input.skill ?? null
    const started = prompt ? prompt.skill : called
    if (prompt || started) skill = started
    const running = isRunning(state)
    const core = started && asCore(started)
    if (core === SIGN_OFF) {
      if (!running) enter(state, state.phase === BEFORE ? SIGNING : REENTERED, at)
    } else if (running && (SIGN_OFF_PHASES.includes(core) || core === HANDOFF)) {
      if (core !== HANDOFF) state.invoked.add(core)
    } else if (running && ((started && (prompt || state.failed)) || (prompt && state.failed))) enter(state, LEFT, at)
    for (const block of toolUses(entry)) if (block.name === 'Bash' && STOPPING.test(String(block.input?.command ?? ''))) state.checks.add(block.id)
    for (const block of toolResults(entry)) if (state.checks.has(block.tool_use_id)) state.failed = block.is_error === true
    if (isRunning(state) && state.invoked.has(CLOSE) && reports(entry)) enter(state, DONE, at)
    return { skill: skill ?? NO_SKILL, phase: state.phase }
  })
}

/** Whether the assistant [entry] emits the sign-off's report. */
function reports(entry) {
  return entry.type === 'assistant' && Array.isArray(entry.message?.content) && entry.message.content.some((block) => block.type === 'text' && REPORT.test(block.text ?? ''))
}

/** Moves [state] into [phase] at [at], noting when the phase was first entered. */
function enter(state, phase, at) {
  state.phase = phase
  state.failed = false
  if (phase === SIGNING || phase === REENTERED) {
    state.starts.push(at)
    state.invoked = new Set()
  }
  if (!state.from.has(phase) && !Number.isNaN(at)) state.from.set(phase, at)
}
