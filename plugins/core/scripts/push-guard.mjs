#!/usr/bin/env node
/**
 * PreToolUse hook (Bash): refuses `git push` while a sign-off runs and its closing phase isn't
 * loaded, since what the gates haven't passed isn't ready to be seen. Commits stay allowed: the
 * gates commit along the way. A work-in-progress push the user asked for says so in the command,
 * `WIP_PUSH=1 git push`, which goes through and leaves the claim in the transcript; so do a push of
 * another repo, a dry run, and any push with no sign-off running.
 *
 * Fails open on any error: a gate that cannot read its input never blocks.
 */

import { readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { denyAs, gitIn } from './config.mjs'
import { isRunning, newPhases, SIGN_OFF, SIGN_OFF_CLOSE, SIGN_OFF_PHASES, walk } from './sign-off-phases.mjs'
import { readEntries, skillCheck, toolResults, toolUses, typedPrompt } from './transcript-entries.mjs'

/** One word of a command, quoted or not. */
const WORD = String.raw`(?:"[^"]*"|'[^']*'|[^\s"';&|()]+)`
/** `git … push`, with the options before the subcommand captured; a path before `git`, and any word before it, are fine. */
const PUSH = new RegExp(String.raw`(?<=^|[\s;&|({!"'\`/])git((?:\s+(?:-[Cc]\s+${WORD}|--(?:git-dir|work-tree|namespace)\s+${WORD}|-${WORD}))*)\s+push(?![\w.-])([^;&|\n]*)`, 'g')
const DRY = /\s(?:--dry-run|-[a-zA-Z]*n[a-zA-Z]*)(?=\s|$)/
const IN_DIR = new RegExp(String.raw`\s-C\s+(${WORD})`, 'g')
const CD = new RegExp(String.raw`(?<=^|[;&|\n({])\s*cd\s+(?:(?:-[LPe]+|--)\s+)*(${WORD})(?=\s*(?:\d?>|[;&|\n)]|$))`, 'g')
const WIP = /(?:^|\s)WIP_PUSH=1\s/
/** Text before a quote that makes the quoted string a script a shell runs. */
const RUNS_STRING = /(?:\b(?:sh|bash|zsh|dash|ksh)(?:\s+-\w+)*\s+-\w*c\w*|\beval)\s*$/

/**
 * [command] as `{ text, code }`, the same length: heredoc bodies, escaped newlines and closed
 * subshells blanked in both, and in `code` the inside of each quoted string too, however many lines it
 * spans, unless a shell runs it. So `code` holds the command words, and `text` the paths.
 */
function readable(command) {
  const blank = (string) => string.replace(/[^\n]/g, ' ')
  const text = command.replace(/\\\n/g, '  ').replace(/(<<-?\s*(['"]?)([\w.-]+)\2[^\n]*\n)([^]*?\n)?([ \t]*\3)(?=\n|\s*\)|$)/g, (_, opener, quote, word, body = '', end) => opener + blank(body) + blank(end))
  let code = ''
  for (let i = 0; i < text.length; i++) {
    const quote = text[i]
    if (quote === '\\') {
      code += text.slice(i, i + 2)
      i++
    } else if (quote === "'" || quote === '"') {
      let end = i + 1
      while (end < text.length && text[end] !== quote) end += quote === '"' && text[end] === '\\' ? 2 : 1
      const inside = text.slice(i + 1, end)
      code += quote + (RUNS_STRING.test(code) ? inside : inside.replace(/[^]/g, ' ')) + (end < text.length ? quote : '')
      i = Math.min(end, text.length)
    } else code += quote
  }
  return { text, code }
}

/**
 * The directories [command], run in [cwd], pushes from, null where only the shell knows. A push the
 * command marks as the user's work in progress is left out.
 */
function pushesFrom(command, cwd) {
  const { text, code } = readable(command)
  const go = (dir, word) => {
    if (dir === null || /[$`]/.test(word)) return null
    return resolve(dir, word.replace(/^(["'])(.*)\1$/, '$2').replace(/^~(?=\/|$)/, homedir()))
  }
  return [...code.matchAll(PUSH)].flatMap((push) => {
    const [, options, rest] = push
    // A `cd` in a subshell that closed before the push moved nothing.
    let before = code.slice(0, push.index)
    for (let inner = before; (inner = before.replace(/\([^()]*\)/g, (group) => ' '.repeat(group.length))) !== before; ) before = inner
    if (DRY.test(rest) || WIP.test(before.slice(before.search(/[^;&|\n]*$/)))) return []
    const written = ({ index, 0: whole, 1: word }, from = 0) => text.slice(from + index + whole.length - word.length, from + index + whole.length)
    let dir = [...before.matchAll(CD)].reduce((at, cd) => go(at, written(cd)), cwd)
    const start = push.index + 'git'.length
    for (const option of options.matchAll(IN_DIR)) dir = go(dir, written(option, start))
    return [dir]
  })
}

/** Whether a sign-off runs in the session's [entries] with its close not loaded. */
function holdsPushes(entries, isSkill) {
  const failed = new Set(entries.flatMap(toolResults).filter((block) => block.is_error === true).map((block) => block.tool_use_id))
  // A Skill call that failed loaded nothing.
  const loaded = entries.filter((entry) => !toolUses(entry).some((block) => block.name === 'Skill' && failed.has(block.id)))
  const started = loaded.flatMap((entry) => [typedPrompt(entry, isSkill)?.skill, ...toolUses(entry).filter((block) => block.name === 'Skill').map((block) => block.input?.skill)]).find((skill) => [SIGN_OFF, ...SIGN_OFF_PHASES].includes(skill))
  // A session that goes on with a handed-off sign-off starts at the phase it left.
  const resumed = started && started !== SIGN_OFF ? [{ type: 'user', message: { content: `<command-name>/${SIGN_OFF}</command-name>` } }] : []
  const state = newPhases()
  walk([...resumed, ...loaded], isSkill, state)
  return isRunning(state) && !state.invoked.has(SIGN_OFF_CLOSE)
}

/** The git folder the checkout at [dir] shares with its worktrees, or null outside a repo. */
function repoOf(dir) {
  const common = gitIn(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  return common && realpathSync(common)
}

function main() {
  const payload = JSON.parse(readFileSync(0, 'utf8'))
  const command = payload?.tool_input?.command
  // A subagent's push is not the conductor's, whose transcript this is.
  if (typeof command !== 'string' || !payload.transcript_path || payload.agent_id) return
  const projectDir = process.env.CLAUDE_PROJECT_DIR ?? payload.cwd
  const from = pushesFrom(command, payload.cwd ?? projectDir)
  if (!from.length) return
  const repo = repoOf(projectDir)
  if (!repo || !from.some((dir) => dir === null || repoOf(dir) === repo)) return
  if (!holdsPushes(readEntries(payload.transcript_path), skillCheck(projectDir))) return
  process.stdout.write(
    JSON.stringify(
      denyAs(
        'push-guard',
        'A sign-off is running and its close is not loaded, so this push would ship a branch its gates have not passed. ' +
          'Commit freely, finish the gates, then load core:sign-off-close with the Skill tool, which pushes. ' +
          'Only when the user asked for a work-in-progress push, say so in the command: WIP_PUSH=1 git push.'
      )
    )
  )
}

try {
  main()
} catch {
  // Fail open: a gate that cannot read its input must not block a command.
}
