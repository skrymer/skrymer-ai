#!/usr/bin/env node
/**
 * The mutation sweep, scripted so that no step of it is a prose recipe a session retypes. A
 * mis-quoted shell variable once gave a silent zero-scope run, and survivors were copied into
 * the log by hand.
 *
 *   node mutation.mjs                    the plan: each enabled stack's scope, or why it is skipped
 *   node mutation.mjs run <pack> [root]  one stack's sweep
 *   … --since <commit>                   either one, over only what changed since a swept commit
 *
 * The scope is every file the branch changed since its merge base with origin's default branch,
 * committed or not, that the pack's mutation `source` globs match and its test globs don't. A
 * branch with no change, or no base to measure from, stops the plan; a stack with nothing in
 * scope is skipped with a note, and a sweep asked to run over nothing fails.
 *
 * A sweep runs the pack's engine in the stack root, under a systemd memory cap where there is
 * one, with HEAD and `git status` stamped into its log. Every mutant no test detected becomes
 * one line of the survivors file: `file:line<TAB>mutator → replacement<TAB>status`, no header,
 * so its line count is the survivor count. Both files sit in the repo's git dir, under
 * `skrymer-ai/mutation/`, named for the stack.
 *
 * `--since` narrows the branch's scope to the files changed after a commit, for a re-sweep after a
 * fix. It builds on the stack's last finished sweep and refuses a commit later than that one,
 * which would leave a change unswept unseen. Its log and survivors file are numbered (`-2`, `-3`)
 * beside the full sweep's, which stay; the next full sweep clears them. What the last sweep
 * covered is in `<stack>.swept.json`: its commit, and the files it swept with uncommitted changes.
 *
 * `SKRYMER_AI_MUTATION_CAP=off` runs the engine without the memory cap.
 */

import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { dirname, join, matchesGlob, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { changedOnBranch } from './branch.mjs'
import { ignores, loadConfig, trimRoot } from './config.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const PLUGIN_ROOT = join(dirname(SCRIPT), '..')

class Stop extends Error {}

async function main(args, projectDir) {
  const { command, pack, root, since: ref } = parsed(args)
  const { config, errors } = await loadConfig(projectDir, PLUGIN_ROOT)
  if (errors) throw new Stop(`the project config has errors:\n${errors.map((error) => `  ${error}`).join('\n')}`)
  if (!config) throw new Stop('the project has no skrymer-ai config. /core:setup writes one.')
  if (!config.mutation.length) throw new Stop('no stack in the project config has a mutation engine.')
  const branch = measure(projectDir, config.tdd.ignore)
  const since = ref === undefined ? undefined : commitOf(branch, ref)
  if (command === undefined) return plan(config.mutation, branch, since, projectDir)
  if (command === 'run') return sweep(stackOf(config.mutation, pack, root), config.mutation, branch, since, projectDir)
  throw new Stop(`unknown command "${command}". ${USAGE}`)
}

const USAGE = 'Usage: mutation.mjs [run <pack> [root]] [--since <commit>]'

/** The command line's words and its `--since`. */
function parsed(args) {
  try {
    const { values, positionals } = parseArgs({ args, options: { since: { type: 'string' } }, allowPositionals: true })
    const [command, pack, root] = positionals
    return { command, pack, root, since: values.since }
  } catch (error) {
    throw new Stop(`${error.message}. ${USAGE}`)
  }
}

/** The commit [ref] names, which HEAD must hold. */
function commitOf({ git }, ref) {
  let commit
  try {
    commit = git('rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`)
  } catch {
    throw new Stop(`"${ref}" is not a commit. --since takes the HEAD the last sweep's log records.`)
  }
  if (!holds(git, 'HEAD', commit)) throw new Stop(`${short(commit)} isn't in this branch's history, as after a rebase or an amend, so what changed since can't be told. Sweep in full, without --since.`)
  return commit
}

/** Whether [commit] is [head] or an ancestor of it. */
function holds(git, head, commit) {
  try {
    git('merge-base', '--is-ancestor', commit, head)
    return true
  } catch {
    return false
  }
}

/** Where the sweeps' files sit, and the name [stack]'s start with. */
const outDir = ({ top, git }) => resolve(top, git('rev-parse', '--git-path', 'skrymer-ai/mutation'))
const nameOf = (stack) => [stack.pack, stack.root.replaceAll('/', '-')].filter(Boolean).join('-')

/** What [stack]'s last finished sweep covered, `{ head, dirty }`, or null. */
function lastSweep(branch, stack) {
  const file = join(outDir(branch), `${nameOf(stack)}.swept.json`)
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
}

/** The files among [files] with uncommitted changes, or changed since [commit] when it is given. */
function changedSince({ top, git, untracked }, projectDir, files, commit = 'HEAD') {
  const changed = new Set([...git('-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', commit).split('\n'), ...untracked()].map((file) => relative(projectDir, join(top, file))))
  return files.filter((file) => changed.has(file))
}

/** [stack]'s files on the branch changed since [since], or swept with changes no commit holds; or `{ refused }`, why it can't be narrowed. */
function narrowed(stack, branch, since, projectDir) {
  const last = lastSweep(branch, stack)
  if (!last) return { refused: 'no finished sweep of this stack to build on' }
  if (!holds(branch.git, last.head, since)) {
    return { refused: `the last sweep was at ${short(last.head)}, so narrowing to ${short(since)} would leave what changed between them unswept. Pass --since ${short(last.head)} or an earlier commit` }
  }
  const full = branch.scopeOf(stack)
  const changed = new Set([...changedSince(branch, projectDir, full, since), ...last.dirty])
  return { scope: full.filter((file) => changed.has(file)) }
}

const unchanged = (since) => `no mutable source in the branch's scope changed since ${short(since)}, so nothing was swept`

/**
 * The branch as `changedOnBranch` measures it, plus each stack's scope among the changed files
 * still on disk, leaving out tests and what the TDD gate [ignore]s. The sign-off's preflight reads
 * the same scope, with [options] passed to `changedOnBranch`.
 */
export function measure(projectDir, ignore, warn = (warning) => process.stdout.write(`warning: ${warning}\n`), options = {}) {
  let branch
  try {
    branch = changedOnBranch(projectDir, warn, options)
  } catch (error) {
    throw new Stop(`the base is unresolved: ${error.message}`)
  }
  const { base, changed } = branch
  if (!changed.length) throw new Stop(`the branch holds no change since ${base.slice(0, 7)}. Nothing was measured, so this is not a skip.`)
  const onDisk = changed.filter((file) => existsSync(join(projectDir, file)))
  const scopeOf = (stack) =>
    onDisk.filter((file) => stack.source.some((glob) => matchesGlob(file, glob)) && !stack.tests.some((glob) => matchesGlob(file, glob)) && !ignores(file, ignore))
  return { ...branch, scopeOf }
}

function plan(stacks, branch, since, projectDir) {
  const { base, changed, scopeOf } = branch
  const lines = [`base ${base.slice(0, 7)}: ${count(changed.length, 'file')} changed on the branch`]
  if (since) lines.push(`only what changed since ${short(since)}`)
  for (const stack of stacks) {
    let scope = scopeOf(stack)
    let narrow = Boolean(since)
    if (!scope.length) {
      lines.push(`${label(stack)}: SKIP — none of the ${changed.length} files the branch changed is mutable source`)
      continue
    }
    if (since) {
      const { refused, scope: files } = narrowed(stack, branch, since, projectDir)
      if (files && !files.length) {
        lines.push(`${label(stack)}: SKIP — ${unchanged(since)}`)
        continue
      }
      if (refused) lines.push(`${label(stack)}: ${refused}. In full it is:`)
      narrow = !refused
      scope = files ?? scope
    }
    lines.push(`${label(stack)}: ${count(scope.length, 'file')}, ${stack.engine}`, ...scope.map((file) => `  ${file}`))
    lines.push(`  run: node ${SCRIPT} run ${stack.pack} ${stack.root || '.'}${narrow ? ` --since ${since}` : ''}`)
    if (stack.notes) lines.push(`  engine notes: ${stack.notes}`)
  }
  process.stdout.write(`${lines.join('\n')}\n`)
}

/** The stack [pack] names, under [root] when the pack has several. */
function stackOf(stacks, pack, root) {
  const matches = stacks.filter((stack) => stack.pack === pack && (root === undefined || stack.root === trimRoot(root)))
  if (matches.length === 1) return matches[0]
  const known = stacks.map(label).join(', ')
  if (!matches.length) throw new Stop(`there is no stack "${[pack, root].filter(Boolean).join(' ')}" with a mutation engine. Stacks: ${known}.`)
  throw new Stop(`${pack} has several roots; name one. Stacks: ${known}.`)
}

function sweep(stack, stacks, branch, since, projectDir) {
  const { base, git, scopeOf } = branch
  let scope = scopeOf(stack)
  if (!scope.length) throw new Stop(`${label(stack)}: the scope resolved to no files, so there is nothing to mutate. The plan says why.`)
  if (since) {
    const { refused, scope: files } = narrowed(stack, branch, since, projectDir)
    if (refused) throw new Stop(`${label(stack)}: ${refused}. Or sweep in full, without --since.`)
    if (!files.length) throw new Stop(`${label(stack)}: ${unchanged(since)}. The earlier sweeps' results stand, unless a fix removed or weakened a test: then sweep in full, without --since.`)
    scope = files
  }
  const rootDir = join(projectDir, stack.root)
  const files = scope.map((file) => relative(rootDir, join(projectDir, file)))
  const read = (file) => readFileSync(join(rootDir, file), 'utf8')
  const targets = stack.targets(files, read).join(',')
  const { argv, cap } = capped(stack.run.map((word) => word.replaceAll('{targets}', targets)), stack.memory)

  const out = outDir(branch)
  mkdirSync(out, { recursive: true })
  const full = nameOf(stack)
  const sweptPath = join(out, `${full}.swept.json`)
  const resweeps = resweepsOf(out, full, stacks)
  if (!since) for (const file of [sweptPath, ...resweeps.map(({ file }) => join(out, file))]) rmSync(file, { force: true })
  const name = since ? `${full}-${Math.max(1, ...resweeps.map(({ n }) => n)) + 1}` : full
  const swept = { head: git('rev-parse', 'HEAD'), dirty: changedSince(branch, projectDir, scope) }
  const logPath = join(out, `${name}.log`)
  const survivorsPath = join(out, `${name}.survivors.tsv`)
  const reportPath = join(rootDir, stack.report)
  const reportName = relative(projectDir, reportPath)
  rmSync(reportPath, { force: true })
  rmSync(survivorsPath, { force: true })

  const log = openSync(logPath, 'w')
  writeSync(
    log,
    [
      `${label(stack)} mutation sweep, ${new Date().toISOString()}`,
      `HEAD: ${swept.head}`,
      `base: ${base}`,
      ...(since ? [`since: ${since}`] : []),
      'git status:',
      git('status', '--short', '--branch'),
      `scope: ${scope.join(', ')}`,
      `memory: ${cap}`,
      `command (in ${stack.root || '.'}): ${argv.join(' ')}`,
      '',
      '',
    ].join('\n')
  )
  const run = spawnSync(argv[0], argv.slice(1), { cwd: rootDir, stdio: ['ignore', log, log] })
  const exit = run.error?.message ?? run.status ?? run.signal
  writeSync(log, `\nexit: ${exit}\n`)
  closeSync(log)

  if (!existsSync(reportPath)) throw new Stop(`${label(stack)}: the engine wrote no report at ${reportName} (exit: ${exit}). Its output is in ${logPath}.`)
  const report = readFileSync(reportPath, 'utf8')
  const total = stack.mutants(report)
  if (!total) throw new Stop(`${label(stack)}: the engine made no mutants over ${count(files.length, 'file')}, so nothing was measured. Its output is in ${logPath}.`)
  const survivors = stack.survivors(report, files, read).map((survivor) => ({
    ...survivor,
    file: existsSync(join(rootDir, survivor.file)) ? relative(projectDir, join(rootDir, survivor.file)) : survivor.file,
  }))
  writeFileSync(survivorsPath, survivors.map(({ file, line, mutator, replacement, status }) => `${file}:${line}\t${mutator} → ${replacement}\t${status}\n`).join(''))
  writeFileSync(sweptPath, JSON.stringify(swept))
  const lines = [
    `${label(stack)}: ${count(total, 'mutant')}, ${total - survivors.length} detected, ${survivors.length} undetected`,
    ...(since ? [`  only what changed since ${short(since)}: ${count(scope.length, 'file')} of the branch's ${scopeOf(stack).length}, beside the full sweep, not in place of it`] : []),
    `  survivors: ${survivorsPath}`,
    `  report: ${reportName}`,
    `  log: ${logPath}`,
  ]
  if (run.status !== 0) lines.push(`  the engine exited ${exit}; the report was read all the same`)
  if (cap.startsWith('unbounded')) lines.push(`  warning: ${cap}`)
  process.stdout.write(`${lines.join('\n')}\n`)
}

/**
 * [command] inside a memory-capped systemd scope of [memory], with a line saying so. Without the
 * cap, an engine that grows takes down the whole user slice — the terminal and the session in
 * it — rather than failing alone.
 */
function capped(command, memory) {
  if (process.env.SKRYMER_AI_MUTATION_CAP === 'off') return { argv: command, cap: 'unbounded (SKRYMER_AI_MUTATION_CAP=off)' }
  const scope = ['systemd-run', '--user', '--scope', '--quiet', '-p', `MemoryMax=${memory}`, '-p', 'MemorySwapMax=0', '--']
  if (process.platform === 'linux' && spawnSync(scope[0], [...scope.slice(1), 'true'], { stdio: 'ignore' }).status === 0) {
    return { argv: [...scope, ...command], cap: `capped at ${memory} in a systemd scope` }
  }
  return { argv: command, cap: 'unbounded: no systemd user manager here, so only the engine’s own config caps its memory' }
}

/** The numbered files re-sweeps left in [out] beside those named [full], as `{ n, file }`, none of them another stack's own. */
function resweepsOf(out, full, stacks) {
  const others = new Set(stacks.map(nameOf))
  return readdirSync(out).flatMap((file) => {
    const [name] = file.split(/\.(?:log|survivors\.tsv)$/)
    const n = name.startsWith(`${full}-`) ? name.slice(full.length + 1) : ''
    return /^\d+$/.test(n) && !others.has(name) ? [{ n: Number(n), file }] : []
  })
}

const short = (commit) => commit.slice(0, 7)
const label = (stack) => `${stack.pack} (${stack.root || '.'})`
const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`

if (process.argv[1] === SCRIPT) {
  main(process.argv.slice(2), process.cwd()).catch((error) => {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `mutation sweep failed: ${error.stack}\n`)
    process.exitCode = 1
  })
}
