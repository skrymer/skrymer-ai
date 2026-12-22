/**
 * The branch a change lives on, measured from where it left origin's default branch. The
 * duplication gate, the mutation sweep, the check-adrs scope and the sign-off all scope to it,
 * so a change is judged on what it added, committed or not, and never on what it merely sits
 * beside. The migration gate reads the default branch itself.
 */

import { spawnSync } from 'node:child_process'
import { isAbsolute, join, relative } from 'node:path'

const FETCH_TIMEOUT_MS = 60_000

/**
 * The repo [dir] is in, as `{ top, base, git, untracked }`: its top level, the merge base of
 * HEAD with origin's default branch, `git [args]` run at the top, and the files git doesn't
 * track yet. Each git call fails after [timeout] ms with git's own last word. [from], when given,
 * is the ref the merge base is taken with instead, for a repo with no origin.
 */
export function branchOf(dir, { timeout, from } = {}) {
  const top = git(dir, timeout, 'rev-parse', '--show-toplevel')
  const base = git(top, timeout, 'merge-base', 'HEAD', from ?? defaultBranch(top, { timeout }))
  return {
    top,
    base,
    git: (...args) => git(top, timeout, ...args),
    untracked: () => git(top, timeout, 'ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean),
  }
}

/**
 * The branch [projectDir] is on, as `branchOf` gives it plus `changed`: every file the branch
 * changed since its merge base, committed or not, untracked and deleted ones included,
 * relative to [projectDir] and sorted. Fetches origin first, because an unfetched origin
 * anchors the merge base wherever this clone last looked; a fetch that fails is passed to
 * [warn] and the measure goes on; with [fetch] false it measures from the refs it has, fetching nothing.
 * [from] names the base's ref instead, for a repo with no origin.
 * An unresolved base throws, with git's reason.
 */
export function changedOnBranch(projectDir, warn, { fetch: fetching = true, from } = {}) {
  const fetch = fetching && from === undefined ? spawnSync('git', ['fetch', '-q', 'origin'], { cwd: projectDir, encoding: 'utf8', timeout: FETCH_TIMEOUT_MS }) : { status: 0 }
  if (fetch.status !== 0) warn(`could not fetch origin (${fetch.error?.message ?? fetch.stderr.trim().split('\n').at(-1)}); the base is where this clone last looked.`)
  const branch = branchOf(projectDir, { from })
  const { top, base, git, untracked } = branch
  const changed = [...new Set([...git('-c', 'core.quotePath=false', 'diff', '--name-only', base).split('\n'), ...untracked()])]
    .filter(Boolean)
    .map((file) => relative(projectDir, join(top, file)))
    .filter((file) => !file.startsWith('..') && !isAbsolute(file))
    .sort()
  return { ...branch, changed }
}

/** What a repo with neither origin/HEAD nor origin/main throws: there is no default branch to measure from. */
export class NoBaseline extends Error {}

/**
 * origin's default branch in the repo [dir] is in, as `origin/HEAD` names it, else `origin/main`,
 * whichever exists. Each git call fails after [timeout] ms; a [dir] outside any repo throws
 * "not a git repository".
 */
export function defaultBranch(dir, { timeout } = {}) {
  const run = (...args) => {
    const result = spawnSync('git', args, { cwd: dir, encoding: 'utf8', timeout })
    if (result.error) throw result.error
    return result
  }
  if (run('rev-parse', '--git-dir').status !== 0) throw new Error(`${dir} is not a git repository`)
  const head = run('symbolic-ref', '--short', 'refs/remotes/origin/HEAD').stdout?.trim()
  const ref = [head, 'origin/main'].find((candidate) => candidate && run('rev-parse', '--verify', '--quiet', `${candidate}^{commit}`).status === 0)
  if (ref) return ref
  throw new NoBaseline('no baseline to compare with: neither origin/HEAD nor origin/main exists. `git remote set-head origin -a` sets origin/HEAD.')
}

/** The files on [rev] under [path], both relative to [dir], whatever path [dir] was reached by. */
export function filesOn(dir, rev, path, { timeout } = {}) {
  return git(dir, timeout, '-c', 'core.quotePath=false', 'ls-tree', '-r', '--name-only', rev, '--', path || '.').split('\n').filter(Boolean)
}

/** The output of `git [args]` run in [cwd], or an error carrying git's own last word. */
function git(cwd, timeout, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`git: ${result.stderr.trim().split('\n').at(-1)}`)
  return result.stdout.trim()
}
