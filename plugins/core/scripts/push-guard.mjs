#!/usr/bin/env node
/**
 * PreToolUse hook (Bash): refuses `git push` while a sign-off runs and its closing phase isn't
 * loaded, since what the gates haven't passed isn't ready to be seen. Commits stay allowed: the
 * gates commit along the way. A push the user asked for since the sign-off began goes through, and
 * so does a push of another repo, a dry run, and any push with no sign-off running.
 *
 * Fails open on any error: a gate that cannot read its input never blocks.
 */

import { readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { denyAs, gitIn } from './config.mjs'
import { commandsOf } from './shell.mjs'
import { isRunning, newPhases, SIGN_OFF, SIGN_OFF_CLOSE, walk } from './sign-off-phases.mjs'
import { readEntries, skillCheck, typedPrompt } from './transcript-entries.mjs'

/** A git command's options before its subcommand, those taking a value with it, read with quoted text blanked. */
const VALUE = String.raw`(?:"[^"]*"|'[^']*'|\S+)`
const OPTIONS = String.raw`(?:\s+(?:-[Cc]\s+${VALUE}|--(?:git-dir|work-tree|namespace)\s+${VALUE}|-\S+))*`
const PUSH = new RegExp(String.raw`^\s*[({]?\s*(?:\w+=\S*\s+)*git${OPTIONS}\s+push\b(?!.*\s(?:--dry-run|-\w*n\w*)\b)`)
const IN_DIR = /\s-C\s+(?:"([^"]+)"|'([^']+)'|(\S+))/
const CD = /^\s*[({]?\s*cd\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s*$/

/** A prompt asking for a push, and not only for none yet. */
const ASKS = /(?<!\b(?:not|never|without|before|don['’]t)\s+(?:you\s+|a\s+|to\s+)?)\bpush(?:es|ing)?\b/i

/** The directories [command], run in [cwd], pushes from. */
function pushesFrom(command, cwd) {
  const from = []
  let dir = cwd
  const path = ([, double, single, bare]) => resolve(dir, (double ?? single ?? bare).replace(/^~(?=\/|$)/, homedir()))
  for (const { text, code } of commandsOf(command)) {
    const moved = CD.exec(text)
    if (moved) dir = path(moved)
    else if (PUSH.test(code)) {
      const inDir = IN_DIR.exec(text.slice(0, code.search(/\bpush\b/)))
      from.push(inDir ? path(inDir) : dir)
    }
  }
  return from
}

/** Whether a sign-off runs in the session's [entries] with its close not started, and the user hasn't asked for a push since it began. */
function holdsPushes(entries, isSkill) {
  const state = newPhases()
  let asked = false
  for (const entry of entries) {
    const starts = state.starts.length
    walk([entry], isSkill, state)
    const prompt = typedPrompt(entry, isSkill)
    // The prompt that starts the sign-off asks for its push, which the close makes.
    if (state.starts.length > starts) asked = false
    else if (prompt && prompt.skill !== SIGN_OFF && ASKS.test(prompt.text)) asked = true
  }
  return isRunning(state) && !state.invoked.has(SIGN_OFF_CLOSE) && !asked
}

/** The git folder the checkout at [dir] shares with its worktrees, or null outside a repo. */
function repoOf(dir) {
  const common = gitIn(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  return common && realpathSync(common)
}

function main() {
  const payload = JSON.parse(readFileSync(0, 'utf8'))
  const command = payload?.tool_input?.command
  // A subagent's push is not the conductor's: its transcript holds no sign-off.
  if (typeof command !== 'string' || !payload.transcript_path || payload.agent_id) return
  const projectDir = process.env.CLAUDE_PROJECT_DIR ?? payload.cwd
  const from = pushesFrom(command, payload.cwd ?? projectDir)
  if (!from.length) return
  const repo = repoOf(projectDir)
  if (!repo || !from.some((dir) => repoOf(dir) === repo)) return
  if (!holdsPushes(readEntries(payload.transcript_path), skillCheck(projectDir))) return
  process.stdout.write(
    JSON.stringify(
      denyAs(
        'push-guard',
        'A sign-off is running and its close has not begun, so this push would ship a branch its gates have not passed. ' +
          'Commit freely, finish the gates, then load core:sign-off-close with the Skill tool, which pushes. ' +
          'For a work-in-progress push, ask the user: once they ask for the push in a prompt, it goes through.'
      )
    )
  )
}

try {
  main()
} catch {
  // Fail open: a gate that cannot read its input must not block a command.
}
