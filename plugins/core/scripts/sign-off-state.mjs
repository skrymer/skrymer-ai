/**
 * What a sign-off's own scripts leave for the next one, in the repo's git dir under
 * `skrymer-ai/sign-off/`: the gates its plan selected, and whether its last build check passed, on
 * which code. Each is the branch's own, so what an earlier branch left there counts for nothing.
 * Unlike the event log, it needs no issue on the branch.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const PLAN = 'plan.json'
const CHECK = 'check.json'

/** A file that is read, not built: Markdown, the docs folder, and the workflow's own `.claude/`. */
export const DOC = /(?:^|\/)(?:docs|\.claude)\/|\.md$/

/** Records the [gates] the plan selected, and whether it names docs for the [diagrams] auditor. */
export const savePlan = (projectDir, { gates, diagrams }) => save(projectDir, PLAN, { gates, diagrams })

/** The branch's last plan, `{ gates, diagrams }`, or null when it has none. */
export const lastPlan = (projectDir) => load(projectDir, PLAN)

/** Records that the build check [passed] or failed on [trees], the code as `treesNow` read it before the check ran. */
export const saveCheck = (projectDir, passed, trees) => save(projectDir, CHECK, { passed, trees })

/** The branch's last build check, `{ passed, trees }`, or null when it has none. */
export const lastCheck = (projectDir) => load(projectDir, CHECK)

/**
 * The code in the working tree now, docs left out, as the hashes `treeOf` gives a commit of it:
 * one of the files git tracks, and one with those it doesn't track yet, since a check may run
 * before a new file is committed, or beside a report nobody commits.
 */
export function treesNow(projectDir) {
  const top = git(projectDir, 'rev-parse', '--show-toplevel').trim()
  const files = blobsOf(top, 'HEAD')
  const paths = (...args) => git(top, ...args).split('\0').filter(Boolean)
  update(top, files, paths('diff', '--name-only', '--no-renames', '--no-ext-diff', '-z', 'HEAD'))
  const tracked = hashOf(files)
  update(top, files, paths('ls-files', '--others', '--exclude-standard', '-z'))
  return [...new Set([tracked, hashOf(files)])]
}

/** The code [commit] holds, docs left out, as one hash. */
export const treeOf = (projectDir, commit) => hashOf(blobsOf(git(projectDir, 'rev-parse', '--show-toplevel').trim(), commit))

/** Each file of [commit] but the docs, from the repo's [top], with the hash of its content. */
function blobsOf(top, commit) {
  const entries = git(top, 'ls-tree', '-r', '-z', '--full-tree', commit).split('\0').filter(Boolean)
  return new Map(entries.map((entry) => [entry.slice(entry.indexOf('\t') + 1), entry.slice(0, entry.indexOf('\t')).split(' ')[2]]).filter(([path]) => !DOC.test(path)))
}

/** Sets each of [paths] in [files] to its content in the working tree under [top], hashed as git would commit it; a deleted one goes. */
function update(top, files, paths) {
  const regular = []
  for (const path of paths.filter((each) => !DOC.test(each))) {
    const stat = lstatSync(join(top, path), { throwIfNoEntry: false })
    if (!stat) files.delete(path)
    else if (stat.isSymbolicLink()) files.set(path, git(top, { input: readlinkSync(join(top, path)) }, 'hash-object', '--stdin').trim())
    else if (stat.isDirectory()) files.set(path, headOf(join(top, path)))
    else regular.push(path)
  }
  if (!regular.length) return
  const hashes = git(top, { input: `${regular.join('\n')}\n` }, 'hash-object', '--stdin-paths').trim().split('\n')
  regular.forEach((path, i) => files.set(path, hashes[i]))
}

/** The commit checked out in [dir], a submodule or a repo of its own inside this one, or 'none' before its first. */
function headOf(dir) {
  try {
    return git(dir, 'rev-parse', '--verify', 'HEAD').trim()
  } catch {
    return 'none'
  }
}

const hashOf = (files) => createHash('sha256').update([...files].map(([path, blob]) => `${path}\0${blob}\n`).sort().join('')).digest('hex')

/** The folder this repo's sign-off state sits in, a linked worktree having its own. */
const folder = (projectDir) => resolve(projectDir, git(projectDir, 'rev-parse', '--git-path', 'skrymer-ai/sign-off').trim())

/** The branch HEAD is on, or HEAD itself while it is detached. */
const branchName = (projectDir) => git(projectDir, 'rev-parse', '--abbrev-ref', 'HEAD').trim()

function save(projectDir, name, state) {
  mkdirSync(folder(projectDir), { recursive: true })
  writeFileSync(join(folder(projectDir), name), `${JSON.stringify({ branch: branchName(projectDir), at: new Date().toISOString(), ...state })}\n`)
}

function load(projectDir, name) {
  try {
    const { branch, at, ...state } = JSON.parse(readFileSync(join(folder(projectDir), name), 'utf8'))
    return branch === branchName(projectDir) ? state : null
  } catch {
    return null
  }
}

/** The output of git run in [cwd] with [args], the first of which may be `{ input }`, its stdin; an error carries git's last word. */
function git(cwd, ...args) {
  const { input } = typeof args[0] === 'object' ? args.shift() : {}
  const run = spawnSync('git', args, { cwd, encoding: 'utf8', input, maxBuffer: 256 * 1024 * 1024 })
  if (run.error) throw run.error
  if (run.status !== 0) throw new Error(`git: ${run.stderr.trim().split('\n').at(-1)}`)
  return run.stdout
}
