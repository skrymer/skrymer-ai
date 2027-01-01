#!/usr/bin/env node
/**
 * The mutation sweep, scripted so that no step of it is a prose recipe a session retypes. A
 * mis-quoted shell variable once gave a silent zero-scope run, and survivors were copied into
 * the log by hand.
 *
 *   node mutation.mjs                    the plan: each enabled stack's scope, or why it is skipped
 *   node mutation.mjs run <pack> [root]  one stack's sweep
 *   … --re-sweep                         either one, over only what changed since the last sweep
 *
 * The scope is every file the branch changed since its merge base with origin's default branch,
 * committed or not, that the pack's mutation `source` globs match and its test globs don't. A
 * branch with no change, or no base to measure from, stops the plan; a stack with nothing in
 * scope is skipped with a note, and a sweep asked to run over nothing fails.
 *
 * A sweep runs the pack's engine in the stack root, under a systemd memory cap where there is
 * one, with HEAD and `git status` stamped into its log. The survivors file holds the mutants to
 * judge: of those no test detected, one for each line the branch changed (ADR 0060), as
 * `file:line<TAB>mutator → replacement<TAB>status`, no header, so its line count is the count to
 * judge. The output says how many were held back, and the engine's report has them all. Both files sit in the repo's git dir, under
 * `skrymer-ai/mutation/`, named for the stack. `<name>.mutated.json` beside them holds the code each survivor
 * replaces, in the survivors file's order, for the known survivors file to key a verdict by (known-survivors.mjs).
 *
 * `--re-sweep` narrows a stack's scope, after a fix, to the files whose content no sweep on this
 * branch has covered, and its survivors to the lines changed since. Each finished sweep records what it covered in `<stack>.swept.json`, by
 * content rather than by commit, so a revert, uncommitted work or a config that widens the scope
 * can't leave a file out unseen. A sweep whose engine was killed, or measured nothing, covers no
 * file. A file where no mutant ran is named with the reason and stays due, until a re-sweep finds the
 * same of it unchanged; one whose mutants crashed stays due whatever finds it. On one branch each sweep's log and survivors file have a name of
 * their own (`react-web`, then `react-web-2`), because the sign-off counts each against its triage;
 * the first sweep on another branch clears them.
 *
 * The copies of the source a stopped run left are removed before the engine runs, since the root's lint and
 * tests would read them: the engine's own folders, in the one its pack's `scratch` names, and nothing else there.
 *
 * `SKRYMER_AI_MUTATION_CAP=off` runs the engine without the memory cap.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmdirSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, matchesGlob, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { changedOnBranch } from './branch.mjs'
import { ignores, loadConfig, trimRoot } from './config.mjs'
import { logEvent } from './events.mjs'
import { mutatedText } from './mutated-text.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const PLUGIN_ROOT = join(dirname(SCRIPT), '..')

class Stop extends Error {}

async function main(args, projectDir) {
  const { command, pack, root, again } = parsed(args)
  const { config, errors } = await loadConfig(projectDir, PLUGIN_ROOT)
  if (errors) throw new Stop(`the project config has errors:\n${errors.map((error) => `  ${error}`).join('\n')}`)
  if (!config) throw new Stop('the project has no skrymer-ai config. /core:setup writes one.')
  if (!config.mutation.length) throw new Stop('no stack in the project config has a mutation engine.')
  const branch = measure(projectDir, config.tdd.ignore)
  if (command === undefined) return plan(config.mutation, branch, again, projectDir)
  if (command === 'run') return sweep(stackOf(config.mutation, pack, root), config.mutation, branch, again, projectDir)
  throw new Stop(`unknown command "${command}". ${USAGE}`)
}

const USAGE = 'Usage: mutation.mjs [run <pack> [root]] [--re-sweep]'

/** The command line's words, and whether it has `--re-sweep`. */
function parsed(args) {
  try {
    const { values, positionals } = parseArgs({ args, options: { 're-sweep': { type: 'boolean', default: false } }, allowPositionals: true })
    const [command, pack, root] = positionals
    return { command, pack, root, again: values['re-sweep'] }
  } catch (error) {
    throw new Stop(`${error.message}. ${USAGE}`)
  }
}

/** Where the sweeps' files sit, and the name [stack]'s start with. */
const outDir = ({ top, git }) => resolve(top, git('rev-parse', '--git-path', 'skrymer-ai/mutation'))
const nameOf = (stack) => [stack.pack, stack.root.replaceAll('/', '-')].filter(Boolean).join('-')

/** The ref of the branch checked out, or null on a detached HEAD. */
function branchRef(git) {
  try {
    return git('symbolic-ref', '-q', 'HEAD')
  } catch {
    return null
  }
}
const contentOf = (projectDir, file) => createHash('sha256').update(readFileSync(join(projectDir, file))).digest('hex')

/** What the finished sweeps of [stack] on this branch covered, each file with its content's hash, or null for none. */
function sweptOf(branch, stack) {
  const file = join(outDir(branch), `${nameOf(stack)}.swept.json`)
  let swept
  try {
    swept = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    // None yet, or one cut short as it was written: the stack is due in full.
    return null
  }
  return isThisBranch(branch.git, swept) ? swept.files : null
}

/** Whether a sweep at [head] on [ref] was on the branch checked out now, not a detached HEAD or an earlier branch of that name: its reflog, which goes with it, holds the commit. */
function isThisBranch(git, { branch: ref, head }) {
  if (!ref || ref !== branchRef(git)) return false
  return git('reflog', 'show', '--format=%H', ref, '--').split('\n').includes(head)
}

/** The files of [scope] whose content no sweep covered. */
const unswept = (scope, swept, projectDir) => scope.filter((file) => swept[file] !== contentOf(projectDir, file))

const UNCHANGED =
  'every file in scope is as the last sweep covered it, so there is nothing to sweep again. The earlier results stand, unless a fix removed or weakened a test: then sweep in full, without --re-sweep'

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

function plan(stacks, branch, again, projectDir) {
  const { base, changed, scopeOf } = branch
  const lines = [`base ${base.slice(0, 7)}: ${count(changed.length, 'file')} changed on the branch`]
  for (const stack of stacks) {
    let scope = scopeOf(stack)
    const swept = again ? sweptOf(branch, stack) : null
    if (!scope.length) {
      lines.push(`${label(stack)}: SKIP — none of the ${changed.length} files the branch changed is mutable source`)
      continue
    }
    if (again && !swept) lines.push(`${label(stack)}: no sweep of this stack finished on this branch, so it is due in full.`)
    if (swept) {
      scope = unswept(scope, swept, projectDir)
      if (!scope.length) {
        lines.push(`${label(stack)}: SKIP — ${UNCHANGED}.`)
        continue
      }
    }
    lines.push(`${label(stack)}: ${count(scope.length, 'file')}, ${stack.engine}`, ...scope.map((file) => `  ${file}`))
    lines.push(`  run: node ${SCRIPT} run ${stack.pack} ${stack.root || '.'}${swept ? ' --re-sweep' : ''}`)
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

function sweep(stack, stacks, branch, again, projectDir) {
  const { base, git, scopeOf } = branch
  let scope = scopeOf(stack)
  if (!scope.length) throw new Stop(`${label(stack)}: the scope resolved to no files, so there is nothing to mutate. The plan says why.`)
  const inFull = scope.length
  const swept = sweptOf(branch, stack)
  if (again) {
    if (!swept) throw new Stop(`${label(stack)}: no sweep of this stack finished on this branch, so there is nothing to build on. Sweep in full, without --re-sweep.`)
    scope = unswept(scope, swept, projectDir)
    if (!scope.length) throw new Stop(`${label(stack)}: ${UNCHANGED}.`)
  }
  const head = git('rev-parse', 'HEAD')
  const covered = Object.fromEntries(scope.map((file) => [file, contentOf(projectDir, file)]))
  const texts = Object.fromEntries(scope.map((file) => [file, readFileSync(join(projectDir, file), 'utf8')]))
  const changedLines = linesChanged(branch, projectDir, scope, again ? earlierTexts(branch, stack) : {})
  const rootDir = join(projectDir, stack.root)
  const files = scope.map((file) => relative(rootDir, join(projectDir, file)))
  const read = (file) => readFileSync(join(rootDir, file), 'utf8')
  const targets = stack.targets(files, read).join(',')
  const { argv, cap } = capped(stack.run.map((word) => word.replaceAll('{targets}', targets)), stack.memory)

  const out = outDir(branch)
  mkdirSync(out, { recursive: true })
  const name = nextName(out, stack, stacks, swept !== null)
  const logPath = join(out, `${name}.log`)
  const survivorsPath = join(out, `${name}.survivors.tsv`)
  const reportPath = join(rootDir, stack.report)
  const reportName = relative(projectDir, reportPath)
  rmSync(reportPath, { force: true })
  rmSync(survivorsPath, { force: true })
  clearScratch(stack, rootDir, git)

  const log = openSync(logPath, 'w')
  writeSync(
    log,
    [
      `${label(stack)} mutation sweep, ${new Date().toISOString()}`,
      `HEAD: ${head}`,
      `base: ${base}`,
      `kind: ${again ? `re-sweep of ${count(scope.length, 'file')} out of ${inFull}` : 'full'}`,
      'git status:',
      git('status', '--short', '--branch'),
      `scope: ${scope.join(', ')}`,
      `memory: ${cap}`,
      `command (in ${stack.root || '.'}): ${argv.join(' ')}`,
      '',
      '',
    ].join('\n')
  )
  const began = performance.now()
  const run = spawnSync(argv[0], argv.slice(1), { cwd: rootDir, stdio: ['ignore', log, log] })
  const exit = run.error?.message ?? run.status ?? run.signal
  writeSync(log, `\nexit: ${exit}\n`)
  closeSync(log)
  logEvent('mutation', { stack: label(stack), kind: again ? 're-sweep' : 'full', exit, ms: Math.round(performance.now() - began) }, { by: 'mutation', cwd: projectDir })

  const ended = `(exit: ${exit}). Its output is in ${logPath}.`
  if (run.error || run.signal || run.status > 128) throw new Stop(`${label(stack)}: the engine was stopped before it finished ${ended} Nothing it covered counts; sweep again.`)
  // Only a re-sweep may find nothing: the full sweep showed that the engine does make mutants here.
  // One of files a sweep already found nothing in has no test that loads them to ask for.
  const wasEmpty = emptyOf(branch, stack)
  const foundEmpty = (file) => wasEmpty[file]?.hash === covered[file]
  const saysEmpty = [stack.nothingToMutate, ...(scope.every(foundEmpty) ? [stack.noTestRan] : [])]
  const isEmpty = again && !existsSync(reportPath) && saysEmpty.some((text) => text?.test(readFileSync(logPath, 'utf8')))
  if (!isEmpty && !existsSync(reportPath) && stack.noTestRan?.test(readFileSync(logPath, 'utf8'))) throw new Stop(`${label(stack)}: the engine found no unit test that loads ${scope.join(', ')}, so nothing was measured ${ended} If tests of these files exist, the test setup is broken: fix it and sweep again. If none do, as for an app's entry file, test each changed behaviour by hand: change the line, see a test that runs the app fail, put it back, and say so in the report.`)
  if (!existsSync(reportPath) && !isEmpty) throw new Stop(`${label(stack)}: the engine wrote no report at ${reportName} ${ended}`)
  const report = isEmpty ? null : readFileSync(reportPath, 'utf8')
  let made
  try {
    made = isEmpty ? [] : stack.mutants(report, files, read)
  } catch (error) {
    throw new Stop(`${label(stack)}: the report at ${reportName} can't be read, as when the engine was stopped before it finished: ${error.message} ${ended}`)
  }
  const total = made.filter(({ lost }) => !lost).length
  if (!total && made.length && (!again || made.some(crashed))) throw new Stop(`${label(stack)}: none of the ${count(made.length, 'mutant')} the engine made ran against the tests (${whyNone(made)}), so nothing was measured ${ended}`)
  if (!total && !again) throw new Stop(`${label(stack)}: the engine made no mutants over ${count(files.length, 'file')}, so nothing was measured ${ended}`)
  const undetected = (isEmpty ? [] : stack.survivors(report, files, read)).map((survivor) => ({
    ...survivor,
    file: existsSync(join(rootDir, survivor.file)) ? relative(projectDir, join(rootDir, survivor.file)) : survivor.file,
  }))
  const onChanged = undetected.filter(({ file, line, end = line }) => !changedLines[file] || [...changedLines[file]].some((changed) => changed >= line && changed <= end))
  const survivors = toJudge(onChanged, changedLines)
  writeFileSync(survivorsPath, survivors.map(({ file, line, mutator, replacement, status }) => `${file}:${line}\t${mutator} → ${replacement}\t${status}\n`).join(''))
  writeFileSync(join(out, `${name}.mutated.json`), JSON.stringify(survivors.map(({ file, line, end }) => (texts[file] === undefined ? null : mutatedText(texts[file], line, end)))))
  const unmeasured = scope
    .map((file, at) => ({ file, made: made.filter((mutant) => mutant.file === files[at]) }))
    .filter((each) => each.made.every(({ lost }) => lost))
    .map((each) => ({ ...each, why: isEmpty && foundEmpty(each.file) ? wasEmpty[each.file].why : whyNone(each.made) }))
  // A re-sweep that finds what an earlier sweep did settles that a file holds nothing to measure; a crash settles nothing.
  const due = new Set(unmeasured.filter((each) => !again || each.made.some(crashed) || !foundEmpty(each.file)).map(({ file }) => file))
  const settled = (of) => Object.fromEntries(Object.entries({ ...of }).filter(([file]) => !due.has(file)))
  const empty = Object.fromEntries(unmeasured.filter((each) => !each.made.some(crashed)).map(({ file, why }) => [file, { hash: covered[file], why }]))
  writeFileSync(
    join(out, `${nameOf(stack)}.swept.json`),
    JSON.stringify({ branch: branchRef(git), head, files: settled({ ...swept, ...covered }), texts: settled({ ...earlierTexts(branch, stack), ...texts }), empty })
  )
  const lines = [
    `${label(stack)}: ${count(total, 'mutant')}, ${total - undetected.length} detected, ${undetected.length} undetected`,
    `  to judge: ${survivors.length}, one per changed line; held back: ${undetected.length - onChanged.length} on lines ${again ? 'not changed since the last sweep' : "the branch didn't change"}, ${onChanged.length - survivors.length} on a line that already has one`,
    ...(again ? [`  a re-sweep of ${count(scope.length, 'file')} out of ${inFull}, beside the earlier sweeps and not in place of them`] : []),
    ...(unmeasured.length ? [`  NOT MEASURED: no mutant ran in ${unmeasured.map((each) => `${each.file} (${each.why})`).join(', ')}. Read each: if it holds logic, the engine missed it, so test it by hand. This is not a pass.`] : []),
    `  survivors: ${survivorsPath}`,
    ...(isEmpty ? [] : [`  report: ${reportName}`]),
    `  log: ${logPath}`,
  ]
  if (run.status !== 0) lines.push(`  the engine exited ${exit}; the report was read all the same`)
  if (cap.startsWith('unbounded')) lines.push(`  warning: ${cap}`)
  process.stdout.write(`${lines.join('\n')}\n`)
}

/**
 * Clears what a stopped run of the engine left before the next: in the folder the pack's `scratch` names,
 * `{ dir, entries }`, the engine's own folders, whose names match `entries`, and then the folder when that
 * leaves it empty. A project's config names the folder, so nothing else in it is touched, since it may be
 * the user's: not when it resolves to the root or outside it, or is node_modules or .git, whose folders have
 * names of their own; not a link, and not a folder git tracks files in.
 */
function clearScratch(stack, rootDir, git) {
  const scratch = stack.scratch?.((file) => (existsSync(join(rootDir, file)) ? readFileSync(join(rootDir, file), 'utf8') : null), stack.run)
  const named = scratch && join(rootDir, scratch.dir)
  if (!named || !statSync(named, { throwIfNoEntry: false })?.isDirectory()) return
  const dir = realpathSync(named)
  if (!dir.startsWith(`${realpathSync(rootDir)}${sep}`) || ['node_modules', '.git'].includes(basename(dir))) return
  // A Dirent is a link's own, not what it points at, so a linked folder is none.
  const left = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && scratch.entries.test(entry.name)).map(({ name }) => join(dir, name))
  const own = left.filter((path) => !git('-C', rootDir, 'ls-files', '--', path))
  for (const path of own) rmSync(path, { recursive: true, force: true })
  if (own.length && !readdirSync(dir).length) rmdirSync(dir)
}

const crashed = ({ lost }) => lost === 'crashed'

/** What became of the mutants [made], none of which ran against the tests. */
function whyNone(made) {
  if (!made.length) return 'the engine made none'
  const fates = [...new Set(made.map(({ lost }) => lost))].sort()
  return fates.length === 1 ? `all ${made.length} ${fates[0]}` : fates.map((fate) => `${made.filter(({ lost }) => lost === fate).length} ${fate}`).join(', ')
}

/**
 * Those of the undetected mutants [onChanged] to judge: one for each changed line one starts on, and then each
 * that covers a changed line none of these does, as a line in a template string has none of its own: a whole body or literal last, the shortest first.
 */
function toJudge(onChanged, changedLines) {
  const kept = onePerLine(onChanged.filter(({ file, line }) => !changedLines[file] || changedLines[file].has(line)))
  const covers = ({ line, end = line }, at) => at >= line && at <= end
  const span = ({ line, end = line }) => end - line
  for (const wide of onChanged.filter((each) => changedLines[each.file] && !kept.includes(each)).sort((a, b) => Boolean(a.whole) - Boolean(b.whole) || span(a) - span(b))) {
    const beside = kept.filter(({ file }) => file === wide.file)
    if ([...changedLines[wide.file]].some((at) => covers(wide, at) && !beside.some((each) => covers(each, at)))) kept.push(wide)
  }
  return kept
}

/** A mutant that only blanks a literal, which says less about a line than one that changes what it does. */
const LITERAL = /String|ObjectLiteral|ArrayDeclaration/

/** One of [survivors] for each line, in their order: one that changes logic before one that blanks a literal, then by name, so the same report gives the same ones. */
function onePerLine(survivors) {
  const rank = ({ mutator, replacement }) => `${LITERAL.test(mutator) ? 1 : 0}${mutator}\t${replacement}`
  const first = new Map()
  for (const survivor of survivors) {
    const at = `${survivor.file}:${survivor.line}`
    if (!first.has(at) || rank(survivor) < rank(first.get(at))) first.set(at, survivor)
  }
  return [...first.values()]
}

/** The files a sweep of [stack] on this branch found nothing to mutate in, each with its content's hash and why. */
function emptyOf(branch, stack) {
  if (!sweptOf(branch, stack)) return {}
  return JSON.parse(readFileSync(join(outDir(branch), `${nameOf(stack)}.swept.json`), 'utf8')).empty ?? {}
}

/** The text each file had when a sweep of [stack] on this branch last covered it. */
function earlierTexts(branch, stack) {
  if (!sweptOf(branch, stack)) return {}
  return JSON.parse(readFileSync(join(outDir(branch), `${nameOf(stack)}.swept.json`), 'utf8')).texts ?? {}
}

/**
 * The lines of each file in [scope] that the branch changed, as sets by file, or changed since its
 * [earlier] text where it has one. A line beside a deletion counts as changed, since what was
 * removed there has no line of its own. A file git doesn't track is changed whole, and has no set;
 * one only moved is not changed at all.
 */
function linesChanged({ top, base, git, untracked }, projectDir, scope, earlier) {
  const fresh = new Set(untracked().map((file) => relative(projectDir, join(top, file))))
  const onBranch = hunks(git('-c', 'core.quotePath=false', 'diff', '-U0', '-M', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', base))
  return Object.fromEntries(
    scope.map((file) => {
      // One git gives no hunks for, such as a path it quotes, counts whole: a survivor is never dropped for want of a line.
      const lines = fresh.has(file) ? undefined : onBranch.get(relative(top, join(projectDir, file)))
      if (earlier[file] === undefined) return [file, lines]
      const dir = mkdtempSync(join(tmpdir(), 'skrymer-ai-swept-'))
      try {
        writeFileSync(join(dir, 'before'), earlier[file])
        const { stdout, status } = spawnSync('git', ['diff', '--no-index', '-U0', '--no-color', '--no-ext-diff', join(dir, 'before'), join(projectDir, file)], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
        // Its one file is known, so its header, which git quotes for some paths, isn't read. A diff with no hunk, as of a binary file, narrows nothing.
        const at = stdout?.search(/^@@ /m) ?? -1
        if (status !== 0 && at < 0) return [file, lines]
        const since = at < 0 ? new Set() : hunks(`+++ b/file\n${stdout.slice(at)}`).get('file')
        return [file, lines ? new Set([...lines].filter((line) => since.has(line))) : since]
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  )
}

/** The lines each file of a `-U0` [diff] adds or changes, and those on both sides of a deletion, as sets by path. */
function hunks(diff) {
  const lines = new Map()
  let current
  let body = 0
  for (const line of diff.split('\n')) {
    if (body > 0 && /^[-+]/.test(line)) {
      body--
      continue
    }
    const file = /^(?:\+\+\+ b\/|rename to )(.*?)\t?$/.exec(line)?.[1]
    if (file !== undefined) lines.set(file, (current = new Set()))
    const [, old = '1', start, length = '1'] = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line) ?? []
    if (start === undefined) continue
    const [from, size] = [Number(start), Number(length)]
    body = Number(old) + size
    for (let at = from; at < from + (size || 2); at++) current?.add(at)
  }
  return lines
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

/**
 * The name of [stack]'s next log and survivors file in [out]: its own, then numbered past every
 * survivors file it has. A stack not yet swept on this branch, so not [going], clears what
 * another branch left and starts over. No name is one another of the [stacks] uses.
 */
function nextName(out, stack, stacks, going) {
  const first = nameOf(stack)
  const others = new Set(stacks.map(nameOf).filter((name) => name !== first))
  const numberOf = (name) => (name === first ? 1 : name.startsWith(`${first}-`) && !others.has(name) && /^\d+$/.test(name.slice(first.length + 1)) ? Number(name.slice(first.length + 1)) : 0)
  const own = readdirSync(out).filter((file) => /\.(?:log|(?:survivors|low)\.tsv|mutated\.json)$/.test(file) && numberOf(file.replace(/\.(?:log|(?:survivors|low)\.tsv|mutated\.json)$/, '')))
  if (!going) {
    // The record goes with the results it stands for.
    for (const file of [...own, `${first}.swept.json`]) rmSync(join(out, file), { force: true })
    return first
  }
  let next = Math.max(0, ...own.filter((file) => file.endsWith('.survivors.tsv')).map((file) => numberOf(file.replace('.survivors.tsv', '')))) + 1
  while (others.has(`${first}-${next}`)) next++
  return next === 1 ? first : `${first}-${next}`
}

const label = (stack) => `${stack.pack} (${stack.root || '.'})`
const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`

if (process.argv[1] === SCRIPT) {
  main(process.argv.slice(2), process.cwd()).catch((error) => {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `mutation sweep failed: ${error.stack}\n`)
    process.exitCode = 1
  })
}
