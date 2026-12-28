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
 * What [commit] changed of the [branch] of the project at [projectDir] since the last of the running sign-off's code reviews
 * before it, or null when there is none: `{ since, reviews, paths, source }`, the commit that review read, how many there were,
 * every path changed since, from the repo's top, and of those the source files, from the project. What a rebase brought in from
 * the default branch is not the branch's, so it is left out.
 */
export async function changedSinceReview(projectDir, branch = branchOf(projectDir), commit = 'HEAD') {
  const { git, top, base } = branch
  const tree = git('rev-parse', `${commit}^{tree}`)
  const rounds = roundsOf(projectDir)[REVIEWER] ?? []
  const at = rounds.findIndex((round) => round.tree === tree)
  const reviews = at > 0 ? rounds.slice(0, at) : rounds
  if (!reviews.length) return null
  const since = reviews.at(-1).commit
  const changed = (from) => git('-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', '--no-ext-diff', from, commit).split('\n').filter(Boolean)
  const own = new Set(changed(base))
  const paths = changed(since).filter((path) => own.has(path) && !LOCKFILES.includes(path.split('/').at(-1)))
  const { config } = await loadConfig(projectDir, PLUGIN_ROOT)
  const source = paths.map((path) => relative(projectDir, join(top, path))).filter((file) => isSource(file, config ?? { duplication: [], stacks: [] }))
  return { since, reviews: reviews.length, paths, source }
}
