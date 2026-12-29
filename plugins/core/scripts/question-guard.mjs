#!/usr/bin/env node
/**
 * PreToolUse hook (AskUserQuestion): refuses a question while a sign-off runs and its closing phase isn't loaded,
 * unless every question in the call says why only the user can answer it (ADR 0060). A sign-off that waits for an
 * answer stands still over what it could decide and log. The reason is one of STOP_CASES, in the question itself,
 * so the user reads it too and a false one is plain. One other goes through, until a gate runs: the offer to file the
 * issue the change lacks (ISSUE_OFFER), since nothing waits on it yet. The close asks for the user's yes, so it stays free, and so
 * does a subagent.
 *
 * Logs each refusal to the issue's event log. Fails open on any error: a gate that cannot read its input never blocks.
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { denyAs } from './config.mjs'
import { logEvent } from './events.mjs'
import { sh } from './shell-quote.mjs'
import { coreSkill, ISSUE_OFFER, runsBeforeClose, SIGN_OFF } from './sign-off-phases.mjs'
import { roundsOf } from './sign-off-state.mjs'
import { readEntries, skillCheck, toolUses, typedPrompt } from './transcript-entries.mjs'

const DECISIONS = join(dirname(fileURLToPath(import.meta.url)), 'decisions.mjs')

/** Why only the user can answer a question, as it says so after ONLY_YOU: the cases of the sign-off's references/decisions.md, which a test holds to these words. */
const STOP_CASES = [
  'it acts outside the repo or destroys data',
  'it weakens security or privacy',
  'it goes against a criterion or a recorded decision, and no option keeps to it',
  'the answers lead to different features',
  'a file at its limit still breaks an ordinary case',
  'you asked to decide this',
]
const ONLY_YOU = 'Only you can answer this:'
const QUESTION_CHARS = 300

const flat = (text) => text.replaceAll('*', '').replaceAll(/\s+/g, ' ').trim()

/** Whether [question] says why only the user can answer it. */
const namesACase = (question) => STOP_CASES.some((each) => flat(question).toLowerCase().includes(`${ONLY_YOU} ${each}`.toLowerCase()))

/** Whether no gate of the sign-off in [entries] has run: the sign-off is the last skill loaded, and no judge of the branch was briefed. */
function beforeAnyGate(entries, isSkill, projectDir) {
  const knows = (name) => isSkill(name) || coreSkill(name, isSkill) !== null
  const loaded = entries.flatMap((entry) => [typedPrompt(entry, knows)?.skill, ...toolUses(entry).filter(({ name }) => name === 'Skill').map(({ input }) => input?.skill)]).filter((name) => typeof name === 'string')
  return coreSkill(loaded.at(-1) ?? '', isSkill) === SIGN_OFF && !Object.keys(roundsOf(projectDir)).length
}

function main() {
  const payload = JSON.parse(readFileSync(0, 'utf8'))
  // A subagent's question is not the conductor's, whose transcript this is.
  if (!payload.transcript_path || payload.agent_id) return
  const unnamed = payload.tool_input.questions.map(({ question }) => question).filter((question) => !namesACase(question))
  if (!unnamed.length) return
  const projectDir = process.env.CLAUDE_PROJECT_DIR ?? payload.cwd
  const entries = readEntries(payload.transcript_path)
  const isSkill = skillCheck(projectDir)
  if (!runsBeforeClose(entries, isSkill)) return
  const offers = (question) => flat(question).includes(ISSUE_OFFER) && beforeAnyGate(entries, isSkill, projectDir)
  const refused = unnamed.filter((question) => !offers(question)).map((question) => flat(question).slice(0, QUESTION_CHARS))
  if (!refused.length) return
  process.stdout.write(
    JSON.stringify(
      denyAs(
        'question-guard',
        `A sign-off is running, and ${refused.map((question) => `"${question}"`).join(' and ')} ${refused.length === 1 ? "doesn't" : "don't"} say why only the user can answer ${refused.length === 1 ? 'it' : 'them'}. ` +
          `Take the option you recommend, log it for their review with \`node ${sh(DECISIONS)} write\`, as the sign-off's references/decisions.md says, and go on. ` +
          `Only where one of these is true, ask again with that line in the question, for the user to read:\n${STOP_CASES.map((each) => `- ${ONLY_YOU} ${each}`).join('\n')}`
      )
    )
  )
  logEvent('question-refused', { questions: refused }, { by: 'question-guard', cwd: payload.cwd ?? projectDir, session: payload.session_id })
}

try {
  main()
} catch {
  // Fail open: a gate that cannot read its input must not block a question.
}
