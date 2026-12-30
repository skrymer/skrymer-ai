import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { tempDir } from './temp-dir.mjs'

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'plan-mode-guard.mjs')

const typed = (text) => ({ type: 'user', message: { role: 'user', content: text } })
const slash = (skill) => typed(`<command-name>/${skill}</command-name>`)
const call = (name, input, id) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } })
const failed = (id) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Unknown skill', is_error: true }] } })

/** The reason the hook refuses plan mode with after [entries], whose own call, `now`, is already in the transcript, or null. */
function refusal(entries) {
  const dir = tempDir('plan-mode-guard-')
  const transcript = join(dir, 'session.jsonl')
  writeFileSync(transcript, [...entries, call('EnterPlanMode', {}, 'now')].map((entry) => `${JSON.stringify(entry)}\n`).join(''))
  const { status, stdout } = spawnSync('node', [HOOK], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'EnterPlanMode', tool_input: {}, tool_use_id: 'now', cwd: dir, transcript_path: transcript }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
    encoding: 'utf8',
  })
  assert.equal(status, 0)
  return stdout ? JSON.parse(stdout).hookSpecificOutput.permissionDecisionReason : null
}

test('plan mode is refused during a grill, its answers included', () => {
  // Given a grill the user typed and answered, an architecture grill the agent loaded, one named bare, one in which a built-in skill was loaded, one that filed a report, and one in which another skill failed to load
  const grills = [
    [slash('core:grill-with-docs'), typed('orders are placed by a customer')],
    [typed('settle the architecture'), call('Skill', { skill: 'core:architecture' }, 's')],
    [call('Skill', { skill: 'grill-with-docs' }, 's'), typed("don't use plan mode")],
    [slash('core:grill-with-docs'), call('Skill', { skill: 'dataviz' }, 's')],
    [slash('core:grill-with-docs'), slash('core:report')],
    [slash('core:grill-with-docs'), call('Skill', { skill: 'core:nope' }, 's'), failed('s')],
  ]

  // When plan mode is entered in each
  const reasons = grills.map(refusal)

  // Then each is refused, saying why and how to go on
  assert.match(reasons[0], /^core:grill-with-docs is running, and plan mode blocks the writes to CONTEXT\.md and the ADRs it exists to make\. Go on with it in the conversation\. If it is over, or the user wants plan mode, enter plan mode again: it goes through\./)
  assert.match(reasons[1], /^core:architecture is running, /)
  for (const reason of reasons.slice(2)) assert.match(reason, /^core:grill-with-docs is running, /)
})

test('plan mode goes through without a grill, after another skill, another plugin’s own architecture skill included, and when entered again', () => {
  // Given a session with no grill, one that moved on to another skill, one that moved on to a review of decisions, one running another plugin's skill of the same name, and one refused once already, and one whose grill failed to load
  const sessions = [
    [typed('add a discount')],
    [slash('core:grill-with-docs'), call('Skill', { skill: 'core:to-epic' }, 's')],
    [slash('core:grill-with-docs'), slash('core:review-decisions')],
    [slash('acme:architecture')],
    [slash('core:grill-with-docs'), call('EnterPlanMode', {}, 'earlier')],
    [call('Skill', { skill: 'core:architecture' }, 's'), failed('s')],
  ]

  // When plan mode is entered in each
  const reasons = sessions.map(refusal)

  // Then none is refused
  assert.deepEqual(reasons, sessions.map(() => null))
})
