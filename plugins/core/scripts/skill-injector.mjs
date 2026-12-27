#!/usr/bin/env node
/**
 * UserPromptSubmit hook: reminds Claude of the skills that cover what a prompt is about,
 * before it starts the work. The rules are the merged config's `skills.prompts`: the
 * packs', then the project's, then core's own.
 *
 * A prompt the harness submits, a subagent's hand-back or a background task's notification, gets
 * no reminder: nobody asked for work in it.
 *
 * Advisory only. It never blocks a prompt and it fails open on any error.
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { escapeRegex, loadConfig } from './config.mjs'
import { logEvent } from './events.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * How many reminders one prompt may produce. Rules come packs first and core last, and a rule
 * marked `broad` (a playbook matching most prompts of its stack) after every other, so the cap
 * drops the broad ones first, then core's general ones.
 */
const MAX_REMINDERS = 3

/**
 * How a prompt starts that the harness submits and no user typed. Read from session transcripts, not
 * documented: were one to change, its prompts would be matched again, as a user's are.
 */
const FROM_HARNESS = /^\s*(?:<task-notification>|(?:Another Claude session sent a message:\s*)?<agent-message\b)/

/** The skills [prompt] should be reminded of, each with the reasons of every rule naming it. */
function selectSkills(rules, prompt) {
  const bySkill = new Map()
  for (const rule of [...rules.filter((rule) => !rule.broad), ...rules.filter((rule) => rule.broad)]) {
    if (!rule.pattern.test(prompt)) continue
    for (const skill of rule.skills) {
      if (alreadyInvoked(prompt, skill)) continue
      const reminder = bySkill.get(skill) ?? { skill, whys: [], worktreeScoped: false }
      reminder.whys.push(rule.why)
      reminder.worktreeScoped ||= rule.worktreeScoped === true
      bySkill.set(skill, reminder)
    }
  }
  return [...bySkill.values()].slice(0, MAX_REMINDERS)
}

/** Whether [prompt] invokes [skill] itself, by its full name or a plugin skill's short one. */
function alreadyInvoked(prompt, skill) {
  const names = [skill, skill.split(':').pop()].map(escapeRegex).join('|')
  return new RegExp(`(^|\\s)/(?:${names})(?![\\w:-])`, 'i').test(prompt)
}

function render(reminders) {
  return [
    'Project convention: these skills cover what this prompt is about.',
    'Invoke each with the Skill tool BEFORE starting the work:',
    ...reminders.map(
      ({ skill, whys, worktreeScoped }) =>
        `- /${skill} — ${whys.join(' Also ')}${worktreeScoped ? ' In a worktree, invoke its scoped copy.' : ''}`
    ),
  ].join('\n')
}

async function main() {
  const payload = JSON.parse(readFileSync(0, 'utf8'))
  const started = performance.now()
  const prompt = payload?.prompt
  if (typeof prompt !== 'string' || !prompt.trim() || FROM_HARNESS.test(prompt)) return
  const { config, errors } = await loadConfig(process.env.CLAUDE_PROJECT_DIR, PLUGIN_ROOT)
  if (errors) {
    const message = `skrymer-ai: the skill injector is off until the project config is fixed:\n${errors.join('\n')}`
    process.stdout.write(JSON.stringify({ systemMessage: message }))
    return
  }
  if (!config) return
  const reminders = selectSkills(config.skills.prompts, prompt)
  if (reminders.length === 0) return
  logEvent('skills-injected', { skills: reminders.map(({ skill }) => skill), ms: Math.round(performance.now() - started) }, { by: 'skill-injector', cwd: payload.cwd ?? process.env.CLAUDE_PROJECT_DIR, session: payload.session_id })
  process.stdout.write(
    JSON.stringify({
      systemMessage: `skill-injector: ${reminders.map((r) => r.skill).join(', ')}`,
      hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: render(reminders) },
    })
  )
}

try {
  await main()
} catch {
  // Fail open: a hook that cannot read its input must not block a prompt.
}
