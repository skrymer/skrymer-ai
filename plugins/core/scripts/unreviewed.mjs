/**
 * What the branch changed since a code reviewer last read it, for the closing code review (brief.mjs), and for
 * the pack lint and the conformance check, which hold the pull request to naming what nobody read (ADR 0060).
 */

import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { branchOf } from './branch.mjs'
import { isSource } from './change-size.mjs'
import { loadConfig } from './config.mjs'
import { roundsOf } from './sign-off-state.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const REVIEWER = 'code-reviewer'

/** The lockfiles a gate's diff leaves out: they change with every dependency and judge nothing. */
export const LOCKFILES = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'gradle.lockfile', 'Cargo.lock', 'poetry.lock']

/**
 * What the running sign-off of the project at [projectDir] changed on [branch] since its last code review, as `changedSince`
 * gives it, with how many `reviews` there were and whether the closing one was among them, `closed`, or null when there was none. Nothing is unread on files any of them read.
 */
export async function unreviewed(projectDir, branch = branchOf(projectDir), commit = 'HEAD') {
  const rounds = roundsOf(projectDir)[REVIEWER] ?? []
  if (!rounds.length) return null
  const tree = branch.git('rev-parse', `${commit}^{tree}`)
  const since = rounds.at(-1).commit
  const changed = rounds.some((round) => round.tree === tree) ? { since, paths: [], source: [] } : await changedSince(projectDir, branch, since, commit)
  return { ...changed, reviews: rounds.length, closed: rounds.some(({ closing }) => closing) }
}

/**
 * What the [branch] of the project at [projectDir] changed from the commit [since] to [commit]: `{ since, paths, source }`, every
 * path from the repo's top, and of those the source files, from the project. What a rebase brought in from the default branch
 * is not the branch's, so it is left out.
 */
export async function changedSince(projectDir, { git, top, base }, since, commit) {
  const changed = (from) => git('-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', '--no-ext-diff', from, commit).split('\n').filter(Boolean)
  const own = new Set(changed(base))
  const paths = changed(since).filter((path) => own.has(path) && !LOCKFILES.includes(path.split('/').at(-1)))
  const { config } = await loadConfig(projectDir, PLUGIN_ROOT)
  const source = paths.map((path) => relative(projectDir, join(top, path))).filter((file) => isSource(file, config ?? { duplication: [], stacks: [] }))
  return { since, paths, source }
}
