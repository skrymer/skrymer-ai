/**
 * Reading the entries of a session JSONL Claude Code writes, shared by the transcript reader and
 * the scripts that read one agent's report from it, so there is one way to find a hand-back.
 */

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** The tool an agent hands its report back through. */
export const HANDBACK = 'SubagentHandback'

/** Every line of the session JSONL at [path] that parses. */
export function readEntries(path) {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((text) => {
      try {
        return [JSON.parse(text) ?? []].flat()
      } catch {
        return []
      }
    })
}

/** The tool_use blocks of an assistant [entry]. */
export const toolUses = (entry) => (entry.type === 'assistant' && Array.isArray(entry.message?.content) ? entry.message.content.filter((block) => block?.type === 'tool_use') : [])

/** The tool_result blocks of a user [entry]. */
export const toolResults = (entry) => (entry.type === 'user' && Array.isArray(entry.message?.content) ? entry.message.content.filter((block) => block?.type === 'tool_result') : [])

/** [entries] less the Skill calls whose result is an error, which loaded nothing. */
export function withoutFailedSkills(entries) {
  const failed = new Set(entries.flatMap(toolResults).filter((block) => block.is_error === true).map((block) => block.tool_use_id))
  return entries.filter((entry) => !toolUses(entry).some((block) => block.name === 'Skill' && failed.has(block.id)))
}

/**
 * Whether [name] is a plugin or user skill rather than one of Claude Code's built-in commands or
 * skills (`/clear`, `/model`, `/loop`, `code-review`): a plugin's names its plugin (`core:tdd`),
 * and a user or project skill has its SKILL.md under `~/.claude/skills` (or
 * `$CLAUDE_CONFIG_DIR/skills`) or the project's `.claude/skills`.
 */
export function skillCheck(projectDir) {
  const dirs = [join(projectDir, '.claude', 'skills'), join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'skills')]
  const known = new Map()
  return (name) => {
    if (name.includes(':')) return true
    if (!known.has(name)) known.set(name, dirs.some((dir) => existsSync(join(dir, name, 'SKILL.md'))))
    return known.get(name)
  }
}

/** What Claude Code writes as a user line itself: a built-in or `!` command's output, or an interruption, never a prompt. */
const COMMAND_OUTPUT = /^\s*(?:<(?:local-command-(?:stdout|stderr|caveat)|bash-stdout|bash-stderr)>|\[Request interrupted by user\b)/

/**
 * A prompt the user typed, with the skill it starts if any (one [isSkill] counts), or null for any
 * other line: a tool result, a meta or compaction line, a built-in command (`/context`, `/compact`,
 * `/model`) and what it printed, or what a finished task or another agent told the session.
 */
export function typedPrompt(entry, isSkill) {
  if (entry.type !== 'user' || entry.isMeta || entry.isCompactSummary || (entry.origin?.kind ?? 'human') !== 'human') return null
  const content = entry.message?.content
  if (Array.isArray(content) && content.some((block) => block?.type === 'tool_result')) return null
  const text = typeof content === 'string' ? content : Array.isArray(content) ? content.filter((block) => block?.type === 'text').map((block) => block.text).join('') : ''
  if (!text || COMMAND_OUTPUT.test(text)) return null
  const command = /<command-name>\/?([^<\s]+)<\/command-name>/.exec(text)?.[1] ?? null
  if (command && !isSkill(command)) return null
  return { skill: command, text }
}
