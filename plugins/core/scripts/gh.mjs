/** What the scripts that read or write a project's GitHub issues share: how gh is run, and which tracker the project has. */

import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig } from './config.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const GH_TIMEOUT_MS = 30_000

/** Runs `gh issue` with [args] in [projectDir], [input] on its stdin. `SKRYMER_AI_GH` names another command to run in place of gh. */
export const runGh = (projectDir, args, input) => gh(projectDir, ['issue', ...args], input)

/** The text of [branch]'s open pull request, its title and body, or null with none, or none gh can read. */
export function openPullRequest(projectDir, branch) {
  const run = gh(projectDir, ['pr', 'view', branch, '--json', 'state,title,body'])
  try {
    const { state, title, body } = JSON.parse(run.stdout)
    return run.status === 0 && state === 'OPEN' ? `${title}\n${body}` : null
  } catch {
    return null
  }
}

function gh(projectDir, args, input) {
  const [command, ...own] = (process.env.SKRYMER_AI_GH ?? 'gh').split(/\s+/).filter(Boolean)
  return spawnSync(command, [...own, ...args], { cwd: projectDir, input, encoding: 'utf8', timeout: GH_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 })
}

/** Why a [run] of gh failed, in its own words. */
export const ghError = (run) => (run.stderr || run.error?.message || 'no output').trim()

/**
 * The tracker of the project at [projectDir], `{ kind, labels }`, or `{ errors }` when its config can't be read or is
 * wrong in one of [parts], since that could name a local tracker, whose findings no public one should hold.
 */
export async function trackerOf(projectDir, parts = ['tracker.kind']) {
  const { config, errors } = await loadConfig(projectDir, PLUGIN_ROOT)
  const unread = errors ?? config?.contextErrors.filter((error) => parts.some((part) => error.startsWith(part)))
  return unread?.length ? { errors: unread } : { kind: 'github', labels: { bug: 'bug' }, ...config?.tracker }
}
