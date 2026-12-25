/**
 * Finds the source files a sign-off keeps fixing: those that changed for the third time or more since
 * its first judge was briefed. A fix that breaks what the last one mended shows only over several checks,
 * and the agent making them doesn't notice, while which files changed needs nobody to.
 *
 * Each run of `sign-off.mjs check` that passes records the version of every source file the branch changed, tests, docs
 * and generated files aside, and a file changed when its version differs from the last that passed. So neither a run
 * that was refused nor the repair of a failed build counts, and an answer holds until a run passes. The first
 * run compares with the commit the first judge had, so nothing made before the judging counts. A version is what the
 * branch did to the file, not the file's own content, so a rebase onto the default branch changes none.
 *
 * A file is at its limit once LIMIT of its changes passed. From then on a root cause lets no further change through
 * (ADR 0060): the file goes back to a version that passed, or a decision it hasn't had, once, or the user's ruling does.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { relative, join } from 'node:path'
import { isSource } from './change-size.mjs'
import { saveVersions, sinceFirstJudge } from './sign-off-state.mjs'

/** How many times a file may change since the judging began before the sign-off has to say why. */
const MOST = 2
/** How many changes of a file a sign-off checks before what is still found in it goes to a follow-up issue. */
export const LIMIT = 4

/** A file a tool writes, by its path: a folder or a name that says so, a lockfile, or the OpenAPI document the backend's tests write. */
const GENERATED = /(?:^|\/)(?:__)?generated(?:__)?\/|\.(?:gen|generated)\.[^./]+$|(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|gradle\.lockfile|Cargo\.lock|poetry\.lock|openapi\.json)$/

/**
 * What the [branch] holds now, in the project at [projectDir] with [config]: the `versions` of its source files, for `saveVersions`
 * once the check passed on them, null before the first judge's brief, and as `repeated` each file that has changed more than
 * MOST times since that brief and was changed again since the sign-off last said why: `{ file, times, commits, uncommitted,
 * past, undone, decided, cited }`, the commits those that changed it since that brief, whether the working tree changes it
 * too, whether this change is past its LIMIT, whether it is back at a version that passed, whether its one decision past the limit is
 * used, and the decisions given for it so far.
 */
export function repeatedFixes(projectDir, branch, config) {
  const [first, ...since] = sinceFirstJudge(projectDir)
  if (!first) return { versions: null, repeated: [] }
  const versions = versionsAt(projectDir, branch, config)
  if (!since.some((line) => line.versions)) {
    const judged = judgedVersions(projectDir, branch, config, first.commit) ?? versions
    saveVersions(projectDir, judged)
    since.push({ versions: judged })
  }
  const passed = since.flatMap((line) => line.versions ?? [])
  const times = timesChanged([...passed, versions])
  const answers = answersOf(since)
  const last = passed.at(-1)
  const open = new Set(since.slice(since.findLastIndex((line) => line.versions) + 1).flatMap(({ answered }) => answered ?? []))
  const repeated = [...times]
    .filter(([file, count]) => count > MOST && last[file] !== versions[file] && !open.has(file))
    .map(([file, count]) => {
      const mine = answers.filter(({ files }) => files.includes(file))
      return {
        file,
        times: count,
        commits: commitsOf(projectDir, branch, first.commit, file),
        uncommitted: git(projectDir, 'status', '--porcelain', '--', literal(file)) !== '',
        past: count > LIMIT,
        undone: count > LIMIT && passed.some((each) => each[file] === versions[file]),
        decided: mine.some(({ way }) => way === WAYS.decision),
        cited: mine.flatMap(({ cited }) => cited),
      }
    })
  return { versions, repeated }
}

/** What lets a change through: a root cause up to the LIMIT, and past it a decision, the user's ruling, or going back to a version that passed. */
export const WAYS = { cause: 'cause', decision: 'decision', ruling: 'ruling', undone: 'undone' }

/** Each source file at its limit in the sign-off running at [projectDir], `{ file, times, past }`, `past` what took it further: `{ way, cited, ruling }` each. */
export function filesAtLimit(projectDir) {
  const since = sinceFirstJudge(projectDir)
  const answers = answersOf(since).filter(({ way }) => way === WAYS.decision || way === WAYS.ruling)
  return [...timesChanged(since.flatMap((line) => line.versions ?? []))]
    .filter(([, times]) => times >= LIMIT)
    .map(([file, times]) => ({ file, times, past: answers.filter(({ files }) => files.includes(file)) }))
}

/** How often each file changed from one of the [versions] to the next. */
function timesChanged(versions) {
  const times = new Map()
  versions.slice(1).forEach((now, i) => {
    const before = versions[i]
    for (const file of new Set([...Object.keys(before), ...Object.keys(now)])) if (before[file] !== now[file]) times.set(file, (times.get(file) ?? 0) + 1)
  })
  return times
}

/** The answers the log's [lines] hold, `{ files, way, cited, ruling }` each. */
const answersOf = (lines) => lines.filter(({ answered }) => answered).map(({ answered, way = WAYS.cause, cited = [], ruling }) => ({ files: answered, way, cited, ruling }))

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
