#!/usr/bin/env node
/**
 * PreToolUse hook: refuses a write to a file whose skills this session has not loaded. The
 * prompt-time skill injector only sees the words of a prompt, so a session started from a
 * pasted path or a handoff, or a test written an hour in, is never reminded; this sees the
 * file instead. Which files need which skills comes from the merged project config.
 *
 * Fails open on any error: a gate that cannot read its input never blocks.
 */

import { readFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { denyAs, loadConfigFor, requiredSkills } from './config.mjs'
import { gated, hookInput } from './events.mjs'
import { isLoaded, loadedSkills } from './loaded-skills.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * The transcript of whoever is writing. A subagent's hook is handed its parent's
 * `transcript_path` plus its own `agent_id`, and keeps its own record beside the parent's,
 * under `<session>/subagents/agent-<id>.jsonl`.
 */
function transcriptOf(payload) {
  const parent = payload.transcript_path
  if (!payload.agent_id) return parent
  return join(parent.replace(/\.jsonl$/, ''), 'subagents', `agent-${payload.agent_id}.jsonl`)
}

async function main() {
  const payload = JSON.parse(hookInput())
  const filePath = payload?.tool_input?.file_path
  if (typeof filePath !== 'string') return
  const { dir, config, errors } = await loadConfigFor(process.env.CLAUDE_PROJECT_DIR, filePath, PLUGIN_ROOT)
  if (errors) {
    const message = `skrymer-ai: the skill gate is off until the project config is fixed:\n${errors.join('\n')}`
    process.stdout.write(JSON.stringify({ systemMessage: message }))
    return
  }
  if (!config) return
  const inProject = relative(dir, filePath)
  if (inProject.startsWith('..') || isAbsolute(inProject)) return
  const required = requiredSkills(config.skills.files, [inProject])
  if (required.length === 0) return
  const loaded = loadedSkills(readFileSync(transcriptOf(payload), 'utf8'))
  const missing = required.filter((skill) => !isLoaded(skill, loaded))
  if (missing.length === 0) return true
  const skills = missing.map((skill) => `/${skill}`).join(' and ')
  process.stdout.write(JSON.stringify(denyAs('skill-gate', `Project convention: load ${skills} with the Skill tool before writing ${basename(filePath)}, then retry the edit.`)))
}

// Fail open: a gate that cannot read its input must not block a write.
await gated('skill-gate', main)
