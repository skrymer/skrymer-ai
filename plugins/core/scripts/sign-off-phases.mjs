/**
 * Where a conductor stands in its sign-off, read from its transcript entries: the one definition
 * the instance summary's phase split, the rework report, the session-start reload line and the guards of a
 * running sign-off share, so what counts as rework and what counts as a running sign-off can't drift apart.
 */

import { briefedAgents } from './rendered-briefs.mjs'
import { programsIn, stepsOf } from './shell-words.mjs'
import { toolResults, toolUses, typedPrompt, withoutFailedSkills } from './transcript-entries.mjs'

/** The sign-off's skill, which conducts it. */
export const SIGN_OFF = 'core:feature-sign-off'

/** The phase holding the sign-off's judging message and its resolutions pass. */
export const SIGN_OFF_JUDGING = 'core:sign-off-judging'

/** The phase the sign-off ends in, with its push and its report. */
export const SIGN_OFF_CLOSE = 'core:sign-off-close'

/** The skills the sign-off invokes as its own phases, in order; each is part of the sign-off, not a gate. */
export const SIGN_OFF_PHASES = [SIGN_OFF_JUDGING, SIGN_OFF_CLOSE]

/** The question that offers to file the issue a change lacks, which the sign-off may put to the user before any gate runs: its plan prints it, and the question guard lets it through. */
export const ISSUE_OFFER = 'Should I file an issue for this change first?'

/** The skills that interrupt no other, a grill or a sign-off: a mid-run handoff, and reporting a refusal. */
export const ASIDES = ['core:handoff', 'core:report']

/** The skills a running sign-off may start without leaving it, besides its phases: also a review of decisions, which changes nothing while it runs. */
const SIGN_OFF_ASIDES = [...ASIDES, 'core:review-decisions']

/** The agents another skill briefs on its own too, so their brief is no sign that a sign-off goes on. */
const SHARED_AGENTS = ['break-it-tester', 'check-adrs', 'mutant-triager']

/** Before the sign-off, in it, in rework after leaving it, and back in it. */
export const [BEFORE, SIGNING, LEFT, REENTERED] = ['before', 'signing', 'left', 're-entered']

/** The label of a line no skill runs on. */
export const NO_SKILL = '(no skill)'

/** The sign-off's check, run with node: its failure leaves the sign-off for rework at the next step. */
const CHECK = /\bnode\s+(?:\S*\/)?sign-off\.mjs['"]?\s+check\b/

/** The sign-off's preflight and plan, run with node: a failure stops it before any gate, which ends that run without rework. */
const HALTING = /\bnode\s+(?:\S*\/)?(?:sign-off\.mjs['"]?(?!\s+(?:check|pause|done)\b)|preflight\.mjs\b[^\n;&|]*--sign-off\b)/

/** What records the sign-off as over, passed or given up, run as a command and not quoted, as in a commit message. */
const DONE = /(?:^|[\n;&|(]\s*)(?:\w+=\S*\s+)*node\s+(?:\S*\/)?sign-off\.mjs['"]?\s+done\b/

/** Whether [command] runs the sign-off's check, or renders the brief of an agent only it launches, and doesn't just name them. */
const judges = (command) =>
  programsIn(stepsOf(command)).some((words) => {
    const [program, script, ...args] = words.map(({ value }) => value)
    const runs = (name) => program.split('/').at(-1) === 'node' && script?.split('/').at(-1) === name
    // Each of brief.mjs's options takes a value, as its next word or after a `=`.
    const agent = () => args.find((arg, i) => !arg.startsWith('-') && !/^--[^=]+$/.test(args[i - 1] ?? ''))?.replace(/^core:/, '')
    return (runs('sign-off.mjs') && args[0] === 'check') || (runs('brief.mjs') && briefedAgents().includes(agent()) && !SHARED_AGENTS.includes(agent()))
  })

/** The heading the sign-off's report opens with (references/report-template.md). */
const REPORT = /^## Feature sign-off\b/m

/** [skill] under core's namespace, whether it was named with it or bare. */
const asCore = (skill) => `core:${skill.split(':').pop()}`

/** Core's skill that [name] loads, by its full name or a bare one no skill of the user's or the project's has, by [isSkill]; else null. */
export const coreSkill = (name, isSkill) => (name.startsWith('core:') ? name : name.includes(':') || isSkill(name) ? null : `core:${name}`)

/** Whether [state] is in the sign-off's phases for the rework split: entered or re-entered, and not left. */
const signing = (state) => state.phase === SIGNING || state.phase === REENTERED

/** Whether the sign-off is running in [state], for the reload line: in its phases, and neither stopped nor finished with its report. */
export const isRunning = (state) => signing(state) && !state.over

/**
 * The phase state `walk` carries across an instance's sessions, before the sign-off: its phase;
 * whether its check failed, or its preflight or plan halted it, since the last passing run; the
 * runs of those commands it awaits the result of; whether the current run is over; the phase skills
 * that run invoked; when each phase was first entered and each entry began; the runs of the sign-off, each
 * with its entry's number, when it began and when it was over or left (null while it goes on); when it was last left; and
 * the phase it goes on in at the next sign of judging, or null when it wasn't left by a skill the user typed.
 */
export const newPhases = () => ({ phase: BEFORE, failed: false, halted: false, checks: new Map(), over: false, invoked: new Set(), from: new Map(), starts: [], runs: [], leftAt: null, resumes: null })

/**
 * Labels each of a conductor's [entries] with the skill running and the phase, carrying the phase
 * across sessions in [state]. A skill runs from its Skill call or slash command until the next
 * prompt the user types or the next skill; only plugin and user skills count, by [isSkill], and a
 * built-in command (`/context`, `/compact`) or an interruption is neither a skill nor a prompt. The
 * sign-off starts at its first Skill call or command, and invoking it again while it runs, as a
 * reload after a compaction does, changes nothing.
 *
 * Its phase skills, a mid-run handoff, a report of a refusal and a review of decisions run inside it, never as gates: starting one never leaves
 * it, and [state] notes each phase invoked since the run began. Any other skill the user starts
 * leaves it for rework, and so, after its `sign-off.mjs check` fails, does the next prompt typed or
 * skill started, the phase skill's own call excepted, until a passing check clears the failure.
 * Left by a skill the user typed, with no failed check open, the same run goes on at the next phase skill,
 * `sign-off.mjs check` or brief of an agent only the sign-off launches. Left after a failed check, it stays left.
 * A run is over, without rework, when its preflight or plan halted it before the next prompt or
 * skill, when its report follows the close phase, or when `sign-off.mjs done` records its end; starting the sign-off then begins a new run,
 * no re-entry. Starting it again after leaving is its re-entry.
 */
export function walk(entries, isSkill, state) {
  let skill = null
  return entries.map((entry) => {
    const at = Date.parse(entry.timestamp)
    const prompt = typedPrompt(entry, isSkill)
    const called = toolUses(entry).filter((block) => block.name === 'Skill' && typeof block.input?.skill === 'string' && isSkill(block.input.skill)).at(-1)?.input.skill ?? null
    const started = prompt ? prompt.skill : called
    if (prompt || started) skill = started
    const core = started && asCore(started)
    if (state.resumes && (SIGN_OFF_PHASES.includes(core) || toolUses(entry).some(({ name, input }) => name === 'Bash' && judges(String(input?.command ?? ''))))) resume(state)
    if (core === SIGN_OFF) {
      if (!signing(state)) enter(state, state.phase === BEFORE ? SIGNING : REENTERED, at)
      else if (state.over || state.halted) restart(state, at)
    } else if (signing(state) && !state.over && (SIGN_OFF_PHASES.includes(core) || SIGN_OFF_ASIDES.includes(started))) {
      if (!SIGN_OFF_ASIDES.includes(started)) state.invoked.add(core)
    } else if (signing(state) && state.halted && (prompt || started)) end(state, at)
    else if (signing(state) && ((started && (prompt || state.failed)) || (prompt && state.failed))) {
      const resumes = state.failed || state.over ? null : state.phase
      enter(state, LEFT, at)
      state.resumes = resumes
    }
    for (const block of toolUses(entry)) {
      const command = String(block.input?.command ?? '')
      if (block.name === 'Bash') for (const [kind, pattern] of [['check', CHECK], ['halt', HALTING], ['done', DONE]]) if (pattern.test(command)) state.checks.set(block.id, kind)
    }
    for (const block of toolResults(entry)) {
      const kind = state.checks.get(block.tool_use_id)
      if (kind === 'check') state.failed = block.is_error === true
      if (kind === 'halt') state.halted = block.is_error === true
      if (kind === 'done' && block.is_error !== true) {
        // One the user left is over too, so no later sign takes it up.
        state.resumes = null
        if (isRunning(state)) end(state, at)
      }
    }
    if (isRunning(state) && state.invoked.has(SIGN_OFF_CLOSE) && reports(entry)) end(state, at)
    return { skill: skill ?? NO_SKILL, phase: state.phase }
  })
}

/**
 * Whether a sign-off runs in the session's [entries] and has not come to its close. It runs as the phase split has it
 * (`walk`), and from its judging on where that begins outside it: in a session that takes up a handed-off
 * sign-off, or back from rework.
 */
export function runsBeforeClose(entries, isSkill) {
  const knows = (name) => isSkill(name) || coreSkill(name, isSkill) !== null
  const start = { type: 'user', message: { content: `<command-name>/${SIGN_OFF}</command-name>` } }
  const state = newPhases()
  let before = false
  for (const entry of withoutFailedSkills(entries)) {
    const typed = typedPrompt(entry, knows)?.skill
    const called = toolUses(entry).filter(({ name, input }) => name === 'Skill' && typeof input?.skill === 'string').map(({ input }) => input.skill)
    const skills = [typed, ...called].flatMap((name) => (name ? [coreSkill(name, isSkill)] : []))
    if (skills.includes(SIGN_OFF_JUDGING) && !isRunning(state)) walk([start], knows, state)
    const ran = isRunning(state)
    walk([entry], knows, state)
    if (skills.includes(SIGN_OFF_CLOSE) || (ran && !isRunning(state))) before = false
    // The agent loads the sign-off again after a compaction, its close included; the user typing it begins a new one.
    // One that goes on after another skill is past its judging if it had loaded its close.
    else if (skills.includes(SIGN_OFF_JUDGING) || (isRunning(state) && ((!ran && !state.invoked.has(SIGN_OFF_CLOSE)) || typed === SIGN_OFF))) before = true
  }
  return before
}

/** Whether the assistant [entry] emits the sign-off's report. */
function reports(entry) {
  return entry.type === 'assistant' && Array.isArray(entry.message?.content) && entry.message.content.some((block) => block?.type === 'text' && REPORT.test(block.text ?? ''))
}

/** Moves [state] into [phase] at [at], noting when the phase was first entered. */
function enter(state, phase, at) {
  state.phase = phase
  state.failed = false
  state.resumes = null
  if (phase === LEFT) {
    state.leftAt = at
    close(state, at)
  }
  if (phase === SIGNING || phase === REENTERED) {
    state.starts.push(at)
    restart(state, at)
  }
  if (!state.from.has(phase) && !Number.isNaN(at)) state.from.set(phase, at)
}

/** Takes [state]'s last run up again where the user left it: the same run, so no new start. */
function resume(state) {
  state.runs.at(-1).to = null
  Object.assign(state, { phase: state.resumes, resumes: null, failed: false, halted: false })
}

/** Begins a new run of the sign-off in [state] at [at], its phase unchanged: a stopped or finished run started again is no re-entry. */
function restart(state, at) {
  close(state, at)
  state.runs.push({ entry: state.starts.length, from: at, to: null })
  Object.assign(state, { failed: false, halted: false, over: false, invoked: new Set() })
}

/** Records that [state]'s run is over at [at]. */
function end(state, at) {
  state.over = true
  close(state, at)
}

/** Notes when [state]'s last run ended, unless it already had, or [at] is before it began, as in a session that ran beside this one and is read after it. */
function close(state, at) {
  const run = state.runs.at(-1)
  if (run && !(at < run.from)) run.to ??= at
}
