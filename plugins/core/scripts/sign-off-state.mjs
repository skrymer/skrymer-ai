/**
 * What a sign-off's own scripts leave for the next one, in the repo's git dir under
 * `skrymer-ai/sign-off/`: the gates its plan selected, whether its last build check passed, on
 * which code, each judge's rounds, which version of each source file each check since passed on, and the release the run was last audited at. Each is the branch's and the project's own, so what an earlier branch, or another
 * project of the repo, left there counts for nothing. Unlike the event log, it needs no issue on
 * the branch.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, lstatSync, mkdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const PLAN = 'plan'
const CHECK = 'check'
const ROUNDS = 'rounds'
/** What each stack's end-to-end tests share that a whole run of them passed on. */
const WHOLE_RUNS = 'whole-runs'
const AUDITED = 'audited'

/** A file that is read, not built, wherever it sits: Markdown, a docs folder, the workflow's own `.claude/`, and `.scratch/`, where a local tracker keeps its issues. */
export const DOC = /(?:^|\/)(?:docs|\.claude|\.scratch)\/|\.md$/

/** A doc by its path from the project: only at its top, since a stack may build a page out of any deeper one. */
const PROJECT_DOC = /^(?:(?:docs|\.claude|\.scratch)\/|[^/]+\.md$)/

/**
 * Records the [gates] the plan selected, the [size] it gave the change, whether it names docs for the [diagrams] auditor, and whether
 * the conformance auditor and the retro are due, by [audit], with the [issues] the change delivers and their criteria's levels, if any.
 */
export const savePlan = (projectDir, { gates, size, diagrams, audit, issues = [] }) => save(projectDir, PLAN, { gates, size, diagrams, audit, ...(issues.length && { issues }) })

/** Where git keeps that the full sign-off was asked for: with the branch, so a rename carries it, each worktree sees it and deleting the branch ends it. */
const askedKey = (projectDir) => `branch.${branchName(projectDir)}.skrymer-ai-full-sign-off`

/** Records that the user asked for the full sign-off, which holds for the branch. The log keeps it where HEAD is detached, or git's config can't be written. */
export function saveAsked(projectDir) {
  try {
    if (branchName(projectDir) === 'HEAD') throw new Error('no branch')
    git(projectDir, 'config', '--local', askedKey(projectDir), 'true')
  } catch {
    log(projectDir, { asked: true })
  }
}

/** Whether the user asked for the full sign-off on this branch, in this sign-off or an earlier one. */
export function wasAsked(projectDir) {
  if (loggedEver(projectDir).some(({ asked }) => asked)) return true
  try {
    return git(projectDir, 'config', '--get', askedKey(projectDir)).trim() === 'true'
  } catch {
    return false
  }
}

/**
 * Each brief a judge got in this sign-off, oldest first, `{ <judge>: [{ name, commit, tree, closing }…] }`, one for
 * each tree it was briefed on: its rounds. A judge briefed twice on the same files, as one rejected for
 * its transcript is, ran one round. A line is appended for each, never the file rewritten, as the briefs of
 * one batch render side by side.
 */
export function roundsOf(projectDir) {
  const judges = {}
  for (const { judge, name, commit, tree, closing } of logged(projectDir)) {
    if (judge && !(judges[judge] ??= []).some((round) => round.tree === tree)) judges[judge].push({ name, commit, tree, ...(closing && { closing }) })
  }
  return judges
}

/** Records that [judge]'s brief [name] was rendered for [commit], with the folder it may write its [inputs] in, if any, and whether it is the code reviewer's [closing] review. */
export const saveRound = (projectDir, judge, name, commit, inputs, closing) => log(projectDir, { judge, name, commit, tree: git(projectDir, 'rev-parse', `${commit}^{tree}`).trim(), ...(inputs && { inputs }), ...(closing && { closing }) })

/** Each time [judge] was launched in this sign-off, oldest first, `{ name, commit, inputs }`: one for each label, on the commit it first had, two on the same files included. */
export function launchesOf(projectDir, judge) {
  const mine = logged(projectDir).filter((line) => line.judge === judge)
  return mine.filter(({ name }, i) => mine.findIndex((each) => each.name === name) === i).map(({ name, commit, inputs }) => ({ name, commit, inputs }))
}

/** Records that the result of [key] was carried to code it wasn't walked on, for the verdict auditor to judge. */
export const saveCarry = (projectDir, key) => log(projectDir, { carried: key })

/** The keys carried on this branch since a verdict auditor was last briefed, whichever sign-off carried them, as the result outlives it. */
export function unauditedCarries(projectDir) {
  const lines = loggedEver(projectDir)
  return [...new Set(lines.slice(lines.findLastIndex(({ judge }) => judge === 'verdict-auditor') + 1).flatMap(({ carried }) => carried ?? []))]
}

/** Records the [versions] of the source files a check passed on, `{ <file>: <hash> }`, for `sinceFirstJudge`. */
export const saveVersions = (projectDir, versions) => log(projectDir, { versions })

/** Records what let the change of each of [files] through: the [way] (repeated-fixes.mjs), with the decisions [cited] or the user's [ruling]. */
export const saveAnswered = (projectDir, files, { way, cited, ruling }) => log(projectDir, { answered: files, way, cited, ...(ruling && { ruling }) })

/** What the branch's sign-off logged from its first judge's brief on, that brief first; nothing before one. */
export function sinceFirstJudge(projectDir) {
  const lines = logged(projectDir)
  const first = lines.findIndex(({ judge }) => judge)
  return first < 0 ? [] : lines.slice(first)
}

/** Forgets the rounds, since the sign-off they belong to is over, and marks its plan so. */
export function endSignOff(projectDir) {
  log(projectDir, { ended: true })
  const plan = lastPlan(projectDir)
  if (plan) save(projectDir, PLAN, { ...plan, over: true })
}

/** The plan of the branch's sign-off while it runs, or null. */
export function runningPlan(projectDir) {
  const plan = lastPlan(projectDir)
  return plan && !plan.over ? plan : null
}

/** The folder that keeps the running sign-off's copy of its pack and reports, one for each sign-off of the branch, or null when none runs. */
export function copyDir(projectDir) {
  if (!runningPlan(projectDir)) return null
  const nth = loggedEver(projectDir).filter(({ ended }) => ended).length + 1
  return join(fileOf(projectDir, 'copy').replace(/\.json$/, ''), encodeURIComponent(branchName(projectDir)), String(nth))
}

/** What the branch's sign-off logged since the last one ended. */
function logged(projectDir) {
  const lines = loggedEver(projectDir)
  return lines.slice(lines.findLastIndex(({ ended }) => ended) + 1)
}

/** What the branch's sign-offs logged, oldest first. */
function loggedEver(projectDir) {
  let text
  try {
    text = readFileSync(fileOf(projectDir, ROUNDS), 'utf8')
  } catch {
    return []
  }
  const branch = branchName(projectDir)
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((line) => line.branch === branch)
}

function log(projectDir, line) {
  const file = fileOf(projectDir, ROUNDS)
  mkdirSync(join(file, '..'), { recursive: true })
  appendFileSync(file, `${JSON.stringify({ branch: branchName(projectDir), at: new Date().toISOString(), ...line })}\n`)
}

/** The skrymer-ai release a sign-off of the project was last audited at, or null: one for every branch and worktree. */
export function auditedAt(projectDir) {
  try {
    return JSON.parse(readFileSync(auditedFile(projectDir), 'utf8')).release
  } catch {
    return null
  }
}

/** Records that a sign-off of the project was audited at [release]. */
export function saveAudited(projectDir, release) {
  const file = auditedFile(projectDir)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, `${JSON.stringify({ release, at: new Date().toISOString() })}\n`)
}

function auditedFile(projectDir) {
  const { offset } = placeOf(projectDir, [])
  const common = resolve(projectDir, git(projectDir, 'rev-parse', '--git-common-dir').trim())
  return join(common, 'skrymer-ai', `${[AUDITED, offset && encodeURIComponent(offset)].filter(Boolean).join('-')}.json`)
}

/** The branch's last plan, `{ gates, size, diagrams, audit, issues, over }`, or null when it has none. */
export const lastPlan = (projectDir) => load(projectDir, PLAN)

/**
 * Records the build check of the project whose stacks sit in [roots]: whether it [passed], null
 * while it hasn't finished, and the [code] it ran on, as `codeNow` read it before the check ran. [beforeSimplify] says that it
 * passed with the end-to-end tests left out, which is no pass.
 */
export const saveCheck = (projectDir, { passed, roots, code, beforeSimplify }) => save(projectDir, CHECK, { passed, roots, code, ...(beforeSimplify && { beforeSimplify }) })

/** The branch's last build check, `{ passed, roots, code, beforeSimplify }`, or null when it has none. */
export const lastCheck = (projectDir) => load(projectDir, CHECK)

/** Records the files the end-to-end tests of [stack] share, as `{ <file>: <hash> }`, that a whole run of them passed on. */
export const saveWholeRun = (projectDir, stack, shared) => save(projectDir, WHOLE_RUNS, { ...load(projectDir, WHOLE_RUNS), [stack]: shared })

/** What `saveWholeRun` last recorded for [stack] on the branch, or null. */
export const lastWholeRun = (projectDir, stack) => load(projectDir, WHOLE_RUNS)?.[stack] ?? null

/**
 * The code in the working tree now, as `{ trees, untracked }`: the hashes `treeOf` may give a
 * commit of it, and the files under a stack's root that git doesn't track, which the check reads
 * and a commit without them wouldn't hold. Untracked files elsewhere, such as a report nobody
 * commits, build nothing, so one hash leaves them out; the other is for a check run before they
 * are committed. A path [aside] matches is left out too.
 */
export function codeNow(projectDir, roots, aside) {
  const { top, offset, isDoc } = placeOf(projectDir, roots, aside)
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

/** The code [commit] holds, for the project whose stacks sit in [roots], as one hash, less each path [aside] matches. */
export function treeOf(projectDir, commit, roots, aside) {
  const { top, isDoc } = placeOf(projectDir, roots, aside)
  return hashOf(blobsOf(top, commit, isDoc))
}

const under = (path, dir) => !dir || path.startsWith(`${dir}/`)

/** The repo's `top`, the project's `offset` from it, and `isDoc`, whether a path from the top is a doc no stack in [roots] could build from, or one [aside] matches. */
function placeOf(projectDir, roots, aside) {
  const top = git(projectDir, 'rev-parse', '--show-toplevel').trim()
  const offset = git(projectDir, 'rev-parse', '--show-prefix').trim().replace(/\/$/, '')
  const isDoc = (path) => {
    const own = offset && under(path, offset) ? path.slice(offset.length + 1) : path
    return Boolean(aside?.test(own)) || (PROJECT_DOC.test(own) && !roots.some((root) => root && under(own, root)))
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
function branchName(projectDir) {
  const run = spawnSync('git', ['symbolic-ref', '--quiet', 'HEAD'], { cwd: projectDir, encoding: 'utf8' })
  // The short form of git's own reads `heads/<name>` once a tag has the name too.
  return run.status === 0 ? run.stdout.trim().replace(/^refs\/heads\//, '') : 'HEAD'
}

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
