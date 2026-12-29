/**
 * Whether the repo is as it was when a verify walker was briefed. The walker keeps Bash, so nothing stops it from writing
 * a file, and the results' own stamp doesn't show it all: it leaves out tests and docs, which no walk can see, and a
 * walker that commits or stamps its own edit walks a code of its own. The renderer keeps the repo's state with the brief,
 * and the transcript check compares it, once, as the walker returns: what is fixed after that is the sign-off's (ADR 0067).
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gitPath } from './rendered-briefs.mjs'
import { DOC } from './sign-off-state.mjs'
import { git, withAllStaged } from './verify-common.mjs'

/** Where the state the repo at [top] was in when the brief that goes by [name] was rendered is kept. */
const fileOf = (top, name) => join(gitPath(top, 'skrymer-ai/sign-off'), 'checkouts', name)

/** The commit checked out at [top], and the tree everything there now would commit as. */
const stateOf = (top) => ({ commit: git(top, ['rev-parse', 'HEAD']).trim(), tree: withAllStaged(top, (staged) => staged('write-tree').trim()) })

/** Keeps the state the repo at [top] is in now, for the walker briefed as [name]. */
export function saveCheckout(top, name) {
  const file = fileOf(top, name)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(stateOf(top)))
}

/** Whether the repo at [top] is still to be compared for the walker briefed as [name], its own check not having passed yet. */
export const uncompared = (top, name) => existsSync(fileOf(top, name))

/** Marks the walker briefed as [name] as held to the checkout, so what the sign-off fixes next is not taken for its doing. */
export const forgetCheckout = (top, name) => rmSync(fileOf(top, name), { force: true })

/**
 * How the repo at [top] differs from when the walker briefed as [name] was: HEAD moved, or files changed, or null when it
 * doesn't, or no state is kept. A doc git doesn't track is left out, as the conductor may keep its pack there.
 */
export function changedSinceBrief(top, name) {
  const file = fileOf(top, name)
  if (!existsSync(file)) return null
  const before = JSON.parse(readFileSync(file, 'utf8'))
  const now = stateOf(top)
  const names = (...args) => git(top, args).split('\0').filter(Boolean)
  const tracked = new Set(names('ls-tree', '-r', '-z', '--name-only', '--full-tree', before.commit))
  const files = names('diff', '--name-only', '--no-renames', '-z', before.tree, now.tree).filter((path) => tracked.has(path) || !DOC.test(path))
  const moved = before.commit === now.commit ? [] : [`HEAD moved from ${before.commit.slice(0, 7)} to ${now.commit.slice(0, 7)}`]
  return [...moved, ...(files.length ? [`${files.join(', ')} changed`] : [])].join(', and ') || null
}
