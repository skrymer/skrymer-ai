#!/usr/bin/env node
/**
 * SessionStart hook: one warning, for the user and for Claude, naming what this machine lacks for
 * the workflow, each with its fix: the enabled packs' language servers and plugins, mise, the packs'
 * tools, and plugins of skrymer-ai that aren't at the release the project pins (preflight.mjs, ADR 0042).
 *
 * Warns only, and fails open on any error: a session always starts. The project's config errors
 * are session-context.mjs's to name, so a config that doesn't load prints nothing here.
 *
 * Each command found on the PATH is cached for a day, per machine and PATH, in the plugin's data
 * dir (`CLAUDE_PLUGIN_DATA`, which survives plugin updates), else `$XDG_CACHE_HOME/skrymer-ai`. A
 * command not found is looked up again at every session, so installing it clears the warning at once.
 */

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig } from './config.mjs'
import { hookInput, logEvent } from './events.mjs'
import { onPath } from './machine.mjs'
import { lackingOf, sessionProblems } from './preflight.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DAY_MS = 24 * 3600 * 1000

/** Where the cache lives: the plugin's data dir, else the user's cache dir. */
const cacheDir = (env) => join(env.CLAUDE_PLUGIN_DATA || join(env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'skrymer-ai'), 'preflight')

/**
 * `{ has, save }` for the commands found on this machine's PATH, read from [file] while it is under
 * [ttl] ms old: `has` looks up a command not yet found with [lookup], and `save` writes the new finds
 * back. A cache that can't be read is empty, and one that can't be written is left unwritten.
 */
export function cachedLookup(file, { ttl = DAY_MS, now = Date.now(), lookup = onPath } = {}) {
  let cache
  try {
    cache = JSON.parse(readFileSync(file, 'utf8'))
  } catch {}
  const fresh = Number.isFinite(cache?.at) && now - cache.at < ttl && Array.isArray(cache.found)
  const at = fresh ? cache.at : now
  const found = new Set(fresh ? cache.found : [])
  let changed = !fresh
  return {
    has: (command) => {
      if (found.has(command)) return true
      const there = lookup(command)
      if (there) {
        found.add(command)
        changed = true
      }
      return there
    },
    save: () => {
      if (!changed) return
      try {
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, JSON.stringify({ at, found: [...found] }))
      } catch {}
    },
  }
}

async function main(env) {
  // The input is read so Claude Code's write never meets a closed pipe; only its session id is used, for the event log.
  let session
  try {
    session = JSON.parse(hookInput()).session_id
  } catch {}
  const projectDir = env.CLAUDE_PROJECT_DIR
  if (!projectDir) return
  const { config } = await loadConfig(projectDir, PLUGIN_ROOT)
  if (!config) return
  const key = createHash('sha256').update(`${hostname()}\0${env.PATH ?? ''}`).digest('hex').slice(0, 16)
  const lookup = cachedLookup(join(cacheDir(env), `${key}.json`))
  const problems = await sessionProblems(config, projectDir, { loadedFrom: env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT, has: lookup.has, env })
  lookup.save()
  logEvent('preflight', { mode: 'session', outcome: problems.length ? 'warn' : 'ready', lacking: lackingOf(problems) }, { by: 'session-preflight', cwd: projectDir, session })
  if (!problems.length) return
  // systemMessage reaches the user, and additionalContext Claude, which then knows why a plugin or gate fails (https://code.claude.com/docs/en/hooks).
  const warning = `skrymer-ai: this machine isn't ready for the workflow, so a gate or plugin will fail later:\n${problems.map((line) => `- ${line}`).join('\n')}`
  process.stdout.write(JSON.stringify({ systemMessage: warning, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: warning } }))
}

try {
  await main(process.env)
} catch {
  // Fail open: a session must start even when this hook cannot.
}
