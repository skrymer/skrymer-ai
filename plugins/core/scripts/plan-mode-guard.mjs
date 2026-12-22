#!/usr/bin/env node
/**
 * PreToolUse hook (EnterPlanMode): refuses plan mode while a grill (`core:grill-with-docs`,
 * `core:architecture`) is the session's current skill, since plan mode blocks the glossary and ADR
 * writes the grill exists to make. A grill is a conversation, so the prompts after it don't tell
 * when it ended. It is refused once, then: entering plan mode again goes through, so a grill that is
 * over, or a user who wants plan mode, costs one refusal.
 *
 * Fails open on any error: a gate that cannot read its input never blocks.
 */

import { readFileSync } from 'node:fs'
import { denyAs } from './config.mjs'
import { asCore } from './sign-off-phases.mjs'
import { readEntries, skillCheck, toolUses, typedPrompt } from './transcript-entries.mjs'

const GRILLS = ['core:grill-with-docs', 'core:architecture']

/** [name] as the grill it is, whether named with core's namespace or bare, or null. */
const grillOf = (name) => (GRILLS.includes(asCore(name)) && [asCore(name), asCore(name).slice('core:'.length)].includes(name) ? asCore(name) : null)

/**
 * The grill current in the session's [entries], or null: none, one that another plugin or user skill
 * followed, or one plan mode was already refused in, but for the [call] being judged.
 */
function currentGrill(entries, isSkill, call) {
  let grill = null
  const start = (name) => {
    if (grillOf(name) || isSkill(name)) grill = grillOf(name)
  }
  for (const entry of entries) {
    const typed = typedPrompt(entry, (name) => grillOf(name) !== null || isSkill(name))?.skill
    if (typed) start(typed)
    for (const block of toolUses(entry)) {
      if (block.name === 'Skill' && typeof block.input?.skill === 'string') start(block.input.skill)
      else if (block.name === 'EnterPlanMode' && block.id !== call) grill = null
    }
  }
  return grill
}

try {
  const payload = JSON.parse(readFileSync(0, 'utf8'))
  const grill = payload.transcript_path && currentGrill(readEntries(payload.transcript_path), skillCheck(process.env.CLAUDE_PROJECT_DIR ?? payload.cwd), payload.tool_use_id)
  if (grill) {
    process.stdout.write(
      JSON.stringify(
        denyAs(
          'plan-mode-guard',
          `${grill} is running, and plan mode blocks the writes to CONTEXT.md and the ADRs it exists to make. ` +
            'Go on with it in the conversation. If it is over, or the user wants plan mode, enter plan mode again: it goes through.'
        )
      )
    )
  }
} catch {
  // Fail open: a gate that cannot read its input must not block a tool.
}
