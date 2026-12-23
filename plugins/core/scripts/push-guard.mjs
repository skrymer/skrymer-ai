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

import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { denyAs, gitIn } from './config.mjs'
import { isShell, stepsOf } from './shell-words.mjs'
import { coreSkill, isRunning, newPhases, SIGN_OFF, SIGN_OFF_CLOSE, SIGN_OFF_JUDGING, walk } from './sign-off-phases.mjs'
import { readEntries, skillCheck, toolUses, typedPrompt, withoutFailedSkills } from './transcript-entries.mjs'

/** Words a command may stand behind in a script. */
const KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'do', 'while', 'until', '!', '{', 'time'])
/** Programs that run the command after their own options, and the options that take a value. */
const WRAPPERS = { env: ['-u', '-C'], command: [], exec: ['-a'], nohup: [], sudo: ['-u', '-g'], nice: ['-n'], timeout: ['-k', '-s'], stdbuf: ['-i', '-o', '-e'], xargs: ['-n', '-I', '-P', '-L'] }
const ASSIGNMENT = /^\w+=/
/** Git's own options that take their value as the next word. */
const GIT_VALUES = ['-C', '-c', '--git-dir', '--work-tree', '--namespace']
/** git push's options that take their value as the next word. */
const PUSH_VALUES = ['-o', '--push-option', '--repo', '--receive-pack', '--exec']

/** The program [words] run and its arguments, and whether the command is marked as the user's work in progress. */
function programOf(words) {
  let at = 0
  let marked = false
  const assignments = () => {
    while (at < words.length && ASSIGNMENT.test(words[at].value)) marked ||= words[at++].value === 'WIP_PUSH=1'
  }
  while (at < words.length && KEYWORDS.has(words[at].value)) at++
  assignments()
  for (let name; (name = words[at]?.value.split('/').at(-1)) !== undefined && Object.hasOwn(WRAPPERS, name); ) {
    at++
    while (words[at]?.value.startsWith('-')) at += WRAPPERS[name].includes(words[at].value) ? 2 : 1
    if (name === 'timeout') at++
    assignments()
  }
  return { words: words.slice(at), marked }
}

/**
 * The directories the script [steps], run in [cwd], pushes from, null where only the shell knows, less
 * any push marked as the user's work in progress.
 */
function pushesFrom(steps, cwd) {
  const from = []
  let dir = cwd
  for (const { words = [], inner = [], subshell } of steps) {
    // What a subshell or a substitution changes into is its own.
    for (const script of subshell ? [subshell] : inner) from.push(...pushesFrom(script, dir))
    const { words: [program, ...args], marked } = programOf(words)
    const name = program?.value.split('/').at(-1)
    if (name === 'cd') dir = into(dir, args.find((word) => !/^-(?:[LPe]+|-)$/.test(word.value)))
    else if (name === 'eval') from.push(...pushesFrom(stepsOf(args.map(({ value }) => value).join(' ')), dir))
    else if (isShell(program)) {
      const at = args.findIndex(({ value }) => /^-\w*c\w*$/.test(value))
      if (at >= 0 && args[at + 1]) from.push(...pushesFrom(stepsOf(args[at + 1].value), dir))
    } else if (name === 'git' && !marked) from.push(...gitPush(args, dir))
  }
  return from
}

/** The directory `git [args]`, run in [cwd], pushes from, as a list, empty when it doesn't push. */
function gitPush(args, cwd) {
  let dir = cwd
  let at = 0
  for (; args[at]?.value.startsWith('-'); at++) {
    if (!GIT_VALUES.includes(args[at].value)) continue
    if (args[at].value === '-C') dir = into(dir, args[at + 1])
    at++
  }
  if (args[at]?.value !== 'push') return []
  const options = args.slice(at + 1).filter(({ value }, i, all) => value.startsWith('-') && !PUSH_VALUES.includes(all[i - 1]?.value))
  return options.some(({ value }) => value === '--dry-run' || /^-[a-zA-Z]*n/.test(value)) ? [] : [dir]
}

/** The directory `cd [word]` leaves a shell in [dir] in, or null when only the shell knows. */
function into(dir, word) {
  if (word === undefined) return homedir()
  if (!word.known || word.value === '-') return null
  const path = word.value.replace(/^~(?=\/|$)/, homedir())
  const next = dir === null && !path.startsWith('/') ? null : resolve(dir ?? '/', path)
  // A cd that fails leaves the shell where it was.
  return next && existsSync(next) ? next : null
}

/**
 * Whether a sign-off runs in the session's [entries] and has not come to its close. It runs as the phase split has it
 * (`walk`), and from its judging on where that begins outside it: in a session that takes up a handed-off
 * sign-off, or back from rework.
 */
function holdsPushes(entries, isSkill) {
  const knows = (name) => isSkill(name) || coreSkill(name, isSkill) !== null
  const start = { type: 'user', message: { content: `<command-name>/${SIGN_OFF}</command-name>` } }
  const state = newPhases()
  let held = false
  for (const entry of withoutFailedSkills(entries)) {
    const typed = typedPrompt(entry, knows)?.skill
    const called = toolUses(entry).filter(({ name, input }) => name === 'Skill' && typeof input?.skill === 'string').map(({ input }) => input.skill)
    const skills = [typed, ...called].flatMap((name) => (name ? [coreSkill(name, isSkill)] : []))
    if (skills.includes(SIGN_OFF_JUDGING) && !isRunning(state)) walk([start], knows, state)
    const ran = isRunning(state)
    walk([entry], knows, state)
    if (skills.includes(SIGN_OFF_CLOSE) || (ran && !isRunning(state))) held = false
    // The agent loads the sign-off again after a compaction, its close included; the user typing it begins a new one.
    else if (skills.includes(SIGN_OFF_JUDGING) || (isRunning(state) && (!ran || typed === SIGN_OFF))) held = true
  }
  return held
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
  if (typeof command !== 'string' || !/\bpush\b/.test(command) || !payload.transcript_path || payload.agent_id) return
  const projectDir = process.env.CLAUDE_PROJECT_DIR ?? payload.cwd
  const from = pushesFrom(stepsOf(command), payload.cwd ?? projectDir)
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
