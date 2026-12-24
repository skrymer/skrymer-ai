/**
 * Finds the source files a sign-off keeps fixing: those that changed for the third time or more since
 * its first judge was briefed. A fix that breaks what the last one mended shows only over several checks,
 * and the agent making them doesn't notice, while which files changed needs nobody to.
 *
 * Each run of `sign-off.mjs check` records the version of every source file the branch changed, tests, docs
 * and generated files aside, and a file changed when its version differs from the run before. The first
 * run compares with the commit the first judge had, so nothing made before the judging counts. A version is what the
 * branch did to the file, not the file's own content, so a rebase onto the default branch changes none.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { relative, join } from 'node:path'
import { isSource } from './change-size.mjs'
import { saveVersions, sinceFirstJudge } from './sign-off-state.mjs'

/** How many times a file may change since the judging began before the sign-off has to say why. */
const MOST = 2

/** A file a tool writes, by its path: a folder or a name that says so, a lockfile, or the OpenAPI document the backend's tests write. */
const GENERATED = /(?:^|\/)(?:__)?generated(?:__)?\/|\.(?:gen|generated)\.[^./]+$|(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|gradle\.lockfile|Cargo\.lock|poetry\.lock|openapi\.json)$/

/**
 * Records what the [branch] holds now, in the project at [projectDir] with [config], and returns each source file that has
 * changed more than MOST times since the first judge's brief and was changed again since the sign-off last said why:
 * `{ file, times, commits, uncommitted }`, the commits those that changed it since that brief, and whether the working tree
 * changes it too.
 */
export function repeatedFixes(projectDir, branch, config) {
  const [first, ...since] = sinceFirstJudge(projectDir)
  if (!first) return []
  const versions = versionsAt(projectDir, branch, config)
  if (!since.some((line) => line.versions)) {
    const judged = judgedVersions(projectDir, branch, config, first.commit) ?? versions
    saveVersions(projectDir, judged)
    since.push({ versions: judged })
  }
  saveVersions(projectDir, versions)
  const times = new Map()
  const answered = new Map()
  let before
  for (const line of [...since, { versions }]) {
    for (const file of line.answered ?? []) answered.set(file, times.get(file))
    if (!line.versions) continue
    for (const file of before ? new Set([...Object.keys(before), ...Object.keys(line.versions)]) : []) {
      if (before[file] !== line.versions[file]) times.set(file, (times.get(file) ?? 0) + 1)
    }
    before = line.versions
  }
  return [...times]
    .filter(([file, count]) => count > MOST && count > (answered.get(file) ?? 0))
    .map(([file, count]) => ({ file, times: count, commits: commitsOf(projectDir, branch, first.commit, file), uncommitted: git(projectDir, 'status', '--porcelain', '--', literal(file)) !== '' }))
}

/** The versions at the [commit] the first judge had, or null when it is gone, as after a rebase and a prune. */
function judgedVersions(projectDir, branch, config, commit) {
  try {
    return versionsAt(projectDir, { ...branch, base: branch.git('merge-base', commit, branch.base) }, config, commit)
  } catch {
    return null
  }
}

/** The version of each source file the branch changed since its base, `{ <file>: <hash> }`, at [commit], or in the working tree without one. */
function versionsAt(projectDir, { top, base, git: atTop, untracked }, config, commit) {
  const to = commit ? [base, commit] : [base]
  const fresh = commit ? [] : untracked()
  const paths = [...atTop('-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', '--no-ext-diff', ...to).split('\n').filter(Boolean), ...fresh]
  const versions = {}
  for (const path of paths) {
    const file = relative(projectDir, join(top, path))
    if (file.startsWith('../') || GENERATED.test(file) || !isSource(file, config)) continue
    // One not tracked yet reads as it will once committed.
    const change = git(projectDir, 'diff', '-U0', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', ...(fresh.includes(path) ? ['--no-index', '--', '/dev/null', file] : [...to, '--', literal(file)]))
    const at = change.search(/^@@ /m)
    // Without the line numbers, which a change above it moves. A file git can't show as text is its header, which holds its hash.
    versions[file] = createHash('sha256').update(at < 0 ? change : change.slice(at).split('\n').filter((line) => /^[-+]/.test(line)).join('\n')).digest('hex').slice(0, 16)
  }
  return versions
}

/** The commits that changed [file] since [first], as `<hash> <subject>`, oldest first, less the default branch's and those a rebase only moved. */
function commitsOf(projectDir, { base }, first, file) {
  const since = (range) => git(projectDir, 'log', '--reverse', '--format=%h %s', ...range, `^${base}`, '--', literal(file)).split('\n').filter(Boolean)
  try {
    return since(['--cherry-pick', '--right-only', `${first}...HEAD`])
  } catch {
    return since(['HEAD'])
  }
}

const literal = (file) => `:(literal)${file}`

function git(cwd, ...args) {
  const { status, stdout, stderr, error } = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (error) throw error
  // A diff with --no-index exits 1 when the two differ.
  if (status !== 0 && !(status === 1 && args.includes('--no-index'))) throw new Error(`git: ${stderr.trim().split('\n').at(-1)}`)
  return stdout
}
