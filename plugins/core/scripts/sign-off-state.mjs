/**
 * What a sign-off's own scripts leave for the next one, in the repo's git dir under
 * `skrymer-ai/sign-off/`: the gates its plan selected, and whether its last build check passed, on
 * which code. Each is the branch's and the project's own, so what an earlier branch, or another
 * project of the repo, left there counts for nothing. Unlike the event log, it needs no issue on
 * the branch.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const PLAN = 'plan'
const CHECK = 'check'

/** A file that is read, not built, wherever it sits: Markdown, a docs folder, and the workflow's own `.claude/`. */
export const DOC = /(?:^|\/)(?:docs|\.claude|\.scratch)\/|\.md$/

/** A doc by its path from the project: only at its top, since a stack may build a page out of any deeper one. */
const PROJECT_DOC = /^(?:(?:docs|\.claude|\.scratch)\/|[^/]+\.md$)/

/** Records the [gates] the plan selected, and whether it names docs for the [diagrams] auditor. */
export const savePlan = (projectDir, { gates, diagrams }) => save(projectDir, PLAN, { gates, diagrams })

/** The branch's last plan, `{ gates, diagrams }`, or null when it has none. */
export const lastPlan = (projectDir) => load(projectDir, PLAN)

/**
 * Records the build check of the project whose stacks sit in [roots]: whether it [passed], null
 * while it hasn't finished, and the [code] it ran on, as `codeNow` read it before the check ran.
 */
export const saveCheck = (projectDir, { passed, roots, code }) => save(projectDir, CHECK, { passed, roots, code })

/** The branch's last build check, `{ passed, roots, code }`, or null when it has none. */
export const lastCheck = (projectDir) => load(projectDir, CHECK)

/**
 * The code in the working tree now, as `{ trees, untracked }`: the hashes `treeOf` may give a
 * commit of it, and the files under a stack's root that git doesn't track, which the check reads
 * and a commit without them wouldn't hold. Untracked files elsewhere, such as a report nobody
 * commits, build nothing, so one hash leaves them out; the other is for a check run before they
 * are committed.
 */
export function codeNow(projectDir, roots) {
  const { top, offset, isDoc } = placeOf(projectDir, roots)
  const files = blobsOf(top, 'HEAD', isDoc)
  const paths = (...args) => git(top, ...args).split('\0').filter((path) => path && !isDoc(path))
  update(top, files, paths('diff', '--name-only', '--no-renames', '--no-ext-diff', '-z', 'HEAD'))
  const all = paths('ls-files', '--others', '--exclude-standard', '-z')
  const built = all.filter((path) => roots.some((root) => under(path, [offset, root].filter(Boolean).join('/'))))
  update(top, files, built)
  const tree = hashOf(files)
  update(top, files, all.filter((path) => !built.includes(path)))
  return { trees: [...new Set([tree, hashOf(files)])], untracked: built }
}

/** The code [commit] holds, for the project whose stacks sit in [roots], as one hash. */
export function treeOf(projectDir, commit, roots) {
  const { top, isDoc } = placeOf(projectDir, roots)
  return hashOf(blobsOf(top, commit, isDoc))
}

const under = (path, dir) => !dir || path.startsWith(`${dir}/`)

/** The repo's `top`, the project's `offset` from it, and `isDoc`, whether a path from the top is a doc no stack in [roots] could build from. */
function placeOf(projectDir, roots) {
  const top = git(projectDir, 'rev-parse', '--show-toplevel').trim()
  const offset = git(projectDir, 'rev-parse', '--show-prefix').trim().replace(/\/$/, '')
  const isDoc = (path) => {
    const own = offset && under(path, offset) ? path.slice(offset.length + 1) : path
    return PROJECT_DOC.test(own) && !roots.some((root) => root && under(own, root))
  }
  return { top, offset, isDoc }
}

/** Each file of [commit] but the docs, from the repo's [top], with its mode and the hash of its content. */
function blobsOf(top, commit, isDoc) {
  const entries = git(top, 'ls-tree', '-r', '-z', '--full-tree', commit).split('\0').filter(Boolean)
  return new Map(
    entries
      .map((entry) => {
        const [mode, , blob] = entry.slice(0, entry.indexOf('\t')).split(' ')
        return [entry.slice(entry.indexOf('\t') + 1), `${mode} ${blob}`]
      })
      .filter(([path]) => !isDoc(path))
  )
}

/** Sets each of [paths] in [files] to its mode and content in the working tree under [top], hashed as git would commit it; a deleted one goes. */
function update(top, files, paths) {
  const regular = []
  for (const path of paths) {
    const stat = statOf(join(top, path))
    if (!stat) files.delete(path)
    else if (stat.isSymbolicLink()) files.set(path, `120000 ${git(top, { input: readlinkSync(join(top, path)) }, 'hash-object', '--stdin').trim()}`)
    else if (stat.isDirectory()) files.set(path, `160000 ${headOf(join(top, path))}`)
    else regular.push([path, stat.mode & 0o100 ? '100755' : '100644'])
  }
  if (!regular.length) return
  const hashes = git(top, { input: `${regular.map(([path]) => path).join('\n')}\n` }, 'hash-object', '--stdin-paths').trim().split('\n')
  regular.forEach(([path, mode], i) => files.set(path, `${mode} ${hashes[i]}`))
}

/** What [path] is, or null when it is gone, its folder replaced by a file included. */
function statOf(path) {
  try {
    return lstatSync(path)
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null
    throw error
  }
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

/** The file holding the project's [kind] of state, a linked worktree having its own. */
function fileOf(projectDir, kind) {
  const { offset } = placeOf(projectDir, [])
  const folder = resolve(projectDir, git(projectDir, 'rev-parse', '--git-path', 'skrymer-ai/sign-off').trim())
  return join(folder, `${[kind, offset && encodeURIComponent(offset)].filter(Boolean).join('-')}.json`)
}

/** The branch HEAD is on, or HEAD itself while it is detached. */
const branchName = (projectDir) => git(projectDir, 'rev-parse', '--abbrev-ref', 'HEAD').trim()

function save(projectDir, kind, state) {
  const file = fileOf(projectDir, kind)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, `${JSON.stringify({ branch: branchName(projectDir), at: new Date().toISOString(), ...state })}\n`)
}

function load(projectDir, kind) {
  try {
    const { branch, at, ...state } = JSON.parse(readFileSync(fileOf(projectDir, kind), 'utf8'))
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
