#!/usr/bin/env node
/**
 * PreToolUse hook (Write, Edit): has Probity judge a write to a TDD-gated file, using the
 * config `core` ships, and answers with Probity's verdict. Which files are gated comes from
 * the merged project config, so Probity starts only for a gated write and the project needs
 * no Probity config or install of its own (ADR 0005).
 *
 * Before that it asks once for the states the branch's issue never settled (`settled.mjs`).
 *
 * `SKRYMER_AI_PROBITY` names another command to run Probity with, such as a local install.
 *
 * A gated write that Probity can't judge, because it fails to start, crashes or runs past the
 * hook's timeout, or answers with something that isn't a hook decision, is denied, so TDD is never
 * silently off. A project config that doesn't load lets the write through and says the gate is
 * off. Input the gate can't read is let through silently. Probity's own verdicts pass through,
 * a refusal with a paragraph naming /core:report after its reason.
 */

import { spawnSync } from 'node:child_process'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { denyAs, isTddGated, loadConfigFor, withReportHint } from './config.mjs'
import { gated, hookInput } from './events.mjs'
import { unsettled } from './settled.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PROBITY_CONFIG = join(PLUGIN_ROOT, 'scripts', 'probity.config.mjs')
const PROBITY = 'npx -y @nizos/probity@1.10.1'
/** With the 25 seconds the settled check may take, inside the hook's 150-second timeout, which Claude Code would treat as a pass. */
const PROBITY_TIMEOUT_MS = 110_000

async function main() {
  const input = hookInput()
  const payload = JSON.parse(input)
  const filePath = payload?.tool_input?.file_path
  if (typeof filePath !== 'string') return
  const { dir, config, errors } = await loadConfigFor(process.env.CLAUDE_PROJECT_DIR, filePath, PLUGIN_ROOT)
  if (errors) {
    const message = `skrymer-ai: the TDD gate is off until the project config is fixed:\n${errors.join('\n')}`
    process.stdout.write(JSON.stringify({ systemMessage: message }))
    return
  }
  if (!config) return
  if (!isTddGated(dir, filePath, config.tdd.files, config.tdd.ignore)) return
  const unsettledStates = unsettled(dir, config, payload.session_id)
  if (unsettledStates) {
    process.stdout.write(JSON.stringify(denyAs('tdd-gate', unsettledStates)))
    return
  }
  const [command, ...args] = (process.env.SKRYMER_AI_PROBITY?.trim() || PROBITY).split(/\s+/)
  const probity = spawnSync(command, [...args, '--agent', 'claude-code', '--config', PROBITY_CONFIG], {
    input,
    encoding: 'utf8',
    timeout: PROBITY_TIMEOUT_MS,
  })
  // A verdict stands whatever Probity exits with; silence allows only from a clean exit.
  if (!probity.error && (isDecision(probity.stdout) || (probity.status === 0 && !probity.stdout.trim()))) {
    process.stdout.write(hinted(probity.stdout))
    return true
  }
  if (probity.error?.code === 'ENOENT') {
    deny(
      `skrymer-ai: ${basename(filePath)} is TDD-gated, but Probity did not run (${probity.error.message}), so the ` +
        `write can't be judged. Probity runs as \`${PROBITY}\` unless SKRYMER_AI_PROBITY names ` +
        'another command. Once it runs, retry the Edit/Write.'
    )
    return
  }
  const how = probity.error ? probity.error.message : probity.signal ? `killed by ${probity.signal}` : `exit ${probity.status}`
  const said = lastLine(probity.stderr) || lastLine(probity.stdout)
  deny(
    `skrymer-ai: ${basename(filePath)} is TDD-gated, but Probity's answer was not a hook decision ` +
      `(${how}${said ? `: ${said}` : ''}), so the write can't be judged. Retry the Edit/Write; if it ` +
      'keeps happening, run Probity by hand to see why.'
  )
}

/** The last line of [text] with anything in it, cut to a length a reason can hold. */
const lastLine = (text = '') => text.trim().split('\n').at(-1).slice(0, 200)

/** Whether [stdout] is a hook decision: a JSON object holding a permission decision or a decision. */
function isDecision(stdout) {
  try {
    const answer = JSON.parse(stdout)
    return typeof answer?.hookSpecificOutput?.permissionDecision === 'string' || typeof answer?.decision === 'string'
  } catch {
    return false
  }
}

/** Probity's answer [stdout], a refusal's reason ending with the line naming /core:report; any other answer as it is. */
function hinted(stdout) {
  if (!isDecision(stdout)) return stdout
  const answer = JSON.parse(stdout)
  const out = answer.hookSpecificOutput
  if (out?.permissionDecision === 'deny') return JSON.stringify(denyAs('tdd-gate', String(out.permissionDecisionReason ?? 'Probity refused the write.')))
  if (answer.decision === 'block') return JSON.stringify({ ...answer, reason: withReportHint(String(answer.reason ?? 'Probity refused the write.'), 'tdd-gate') })
  return stdout
}

/**
 * Answers with a deny for [reason]: Probity didn't run or didn't answer, a fault of this machine
 * or of Probity rather than a judgement, so it names no /core:report.
 */
function deny(reason) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }))
}

// Fail open: a gate that cannot read its input must not block a write.
await gated('tdd-gate', main)
