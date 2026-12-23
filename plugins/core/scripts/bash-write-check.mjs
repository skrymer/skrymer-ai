#!/usr/bin/env node
/**
 * Bash hook pair that catches a shell command that changed a TDD-gated file by any means. The
 * gated-write guard refuses the common write idioms before they run; this catches the rest
 * (`dd of=`, `git apply`, `patch`, a script file) after.
 *
 * PreToolUse records HEAD and the gated files that differ from it or are untracked: each one's
 * bytes as a blob, the blob git would store for them, its index entry, and whether a stopped merge
 * left it unmerged, under the tool call's id. A file left out matched HEAD in the index and the
 * work tree. PostToolUse, or PostToolUseFailure when the command exited non-zero, compares the
 * gated files again and puts back each one the command changed, in the work tree and the index,
 * keeping the command's version as a blob it names. A change committed on top of HEAD meanwhile
 * can't be put back without rewriting history, and may be another agent's or the user's, so it is
 * named with the reset that undoes it for a command that made it. From there on the file is judged
 * against that commit: what the command did to it after is put back as committed.
 * Claude is told to redo the change with Edit/Write, which Probity judges.
 *
 * What a command may change: a file to its bytes at a HEAD it checked out (a switch, a reset, a
 * checkout), a file a stopped merge, rebase or cherry-pick left unmerged, a gated source file it
 * removes, and the index and commits, with the bytes the work tree already held. Removing a gated
 * test is put back, since a red test removed is a gate skipped. A file whose bytes an approved
 * Edit or Write left stands too, so an Edit that lands while the command runs isn't rolled back:
 * the formatter hook records them in a ledger before and after it formats. So do the bytes setup's
 * `apply` wrote, the release's own, which it records there itself. A commit stands where it holds bytes approved
 * for that very file since the command began. So does a file a pack's
 * formatter covers, when every command run is that formatter.
 *
 * Writes by a command left running in the background land after the check and aren't seen. Fails
 * open on any error, with a system message once the check has started.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, matchesGlob, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isTddGated, loadConfigFor, withReportHint } from './config.mjs'
import { commandsOf } from './shell.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const PLUGIN_ROOT = join(dirname(SCRIPT), '..')
/** How long a snapshot or a ledger entry is kept: a snapshot whose call never ended, a write long done. */
const STALE_MS = 24 * 60 * 60 * 1000
/** The words that run a tool rather than name it: `pnpm exec`, `npm exec --no --`, `npx -y`. */
const RUNNERS = new Set(['pnpm', 'npm', 'npx', 'yarn', 'bun', 'bunx', 'exec', 'run', 'dlx', '--'])
const STOPPED = ['MERGE_HEAD', 'REBASE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']

/** Runs git in [dir], returning its stdout, or throwing with its stderr. */
function git(dir, args, input) {
  const run = spawnSync('git', ['--no-optional-locks', ...args], { cwd: dir, encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 })
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${(run.stderr || run.error?.message || '').trim()}`)
  return run.stdout
}

/** Whether git with [args] succeeds in [dir]. */
const succeeds = (dir, args) => spawnSync('git', ['--no-optional-locks', ...args], { cwd: dir, stdio: 'ignore' }).status === 0

/** The paths, relative to [top], that differ from HEAD in the index or the work tree, or are untracked. */
function dirtyPaths(top) {
  const entries = git(top, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).split('\0')
  const paths = []
  for (let i = 0; i < entries.length; i++) {
    if (!entries[i]) continue
    paths.push(entries[i].slice(3))
    // A rename or copy is followed by its source path.
    if (/^[RC]/.test(entries[i])) paths.push(entries[++i])
  }
  return paths
}

/**
 * Each of [paths] hashed, or null for a file that is gone: with [raw], the blob of its bytes,
 * written to the object store; else the blob git would store for it, its clean filters applied.
 */
function hashes(top, paths, raw) {
  const present = paths.filter((path) => existsSync(join(top, path)))
  const args = raw ? ['hash-object', '-w', '--no-filters', '--stdin-paths'] : ['hash-object', '--stdin-paths']
  const out = present.length ? git(top, args, `${present.join('\n')}\n`).trim().split('\n') : []
  const byPath = new Map(present.map((path, i) => [path, out[i]]))
  return Object.fromEntries(paths.map((path) => [path, byPath.get(path) ?? null]))
}

/** Each of [paths]' index entries as `<mode> <blob> <stage>` lines, or null for one not in the index. */
function indexEntries(top, paths) {
  const entries = Object.fromEntries(paths.map((path) => [path, null]))
  if (!paths.length) return entries
  for (const line of git(top, ['ls-files', '-s', '-z', '--', ...paths]).split('\0').filter(Boolean)) {
    const [info, path] = line.split('\t')
    if (path in entries) entries[path] = entries[path] ? `${entries[path]}\n${info}` : info
  }
  return entries
}

/** The blobs an index entry holds. */
const blobsOf = (entry) => (entry ?? '').split('\n').filter(Boolean).map((line) => line.split(' ')[1])

/** The paths a stopped merge, rebase or cherry-pick left unmerged. */
const unmergedPaths = (top) => new Set(git(top, ['diff', '--name-only', '-z', '--diff-filter=U']).split('\0').filter(Boolean))

const headOf = (top) => (succeeds(top, ['rev-parse', '-q', '--verify', 'HEAD']) ? git(top, ['rev-parse', 'HEAD']).trim() : null)

/** The blob at [path] in [commit], or null. */
const blobAt = (top, commit, path) => (commit && succeeds(top, ['cat-file', '-e', `${commit}:${path}`]) ? git(top, ['rev-parse', `${commit}:${path}`]).trim() : null)

/** Removes the files in [dir] older than STALE_MS. */
function prune(dir) {
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir)) {
    const file = join(dir, name)
    if (Date.now() - statSync(file).mtimeMs > STALE_MS) rmSync(file, { recursive: true, force: true })
  }
}

/** This check's own directory in [top]'s git dir, which git names from [top], or absolutely in a worktree. */
const stateDir = (top) => resolve(top, git(top, ['rev-parse', '--git-path', 'skrymer-ai/bash-write-check']).trim())

/**
 * Records the bytes an approved Edit or Write, or setup's `apply`, left in [filePath], so a Bash call under way at the
 * time doesn't take them for its own. Each version is a file of its own, named by its blob, so two
 * writes at once can't lose one another. It is recorded once more for its path, with the time, as
 * its bytes and as git would commit them. Best-effort: outside a git repo, or on any error, it
 * records nothing.
 */
export function recordWrite(projectDir, filePath) {
  try {
    const top = git(projectDir, ['rev-parse', '--show-toplevel']).trim()
    if (!existsSync(filePath)) return
    // Git names the checkout by its real path, whatever symlink the project was opened through.
    const path = relative(top, join(realpathSync(dirname(filePath)), basename(filePath)))
    if (path.startsWith('..')) return
    const ledger = join(stateDir(top), 'written')
    mkdirSync(ledger, { recursive: true })
    prune(ledger)
    const blob = hashes(top, [path], true)[path]
    writeFileSync(join(ledger, blob), '')
    const entry = JSON.stringify({ at: Date.now(), blob })
    for (const name of [blob, hashes(top, [path], false)[path]]) writeFileSync(join(ledger, `${name}${forPath(path)}`), entry)
  } catch {
    // Best-effort: a write the ledger misses is only put back if a Bash call overlaps it.
  }
}

/** What the ledger's entries for [path] end in, after the blob. */
const forPath = (path) => `-${createHash('sha256').update(path).digest('hex').slice(0, 16)}`

/** The ledger entry [name] as `{ at, blob }`, or null for one that is gone or that another session is writing this moment. */
function readEntry(ledger, name) {
  try {
    return JSON.parse(readFileSync(join(ledger, name), 'utf8'))
  } catch {
    return null
  }
}

/** The blob of the latest write approved for [path] since [at], or null. */
function latestApproved(ledger, path, at) {
  if (!existsSync(ledger)) return null
  const entries = readdirSync(ledger).filter((name) => name.endsWith(forPath(path))).map((name) => readEntry(ledger, name))
  return entries.filter((entry) => entry?.at >= at).sort((a, b) => b.at - a.at)[0]?.blob ?? null
}

/** The paths a commit on top of [from] changed, as a Map to the blobs they had and have, null for none. */
function committedBlobs(top, from, to) {
  const fields = git(top, ['diff', '--raw', '--no-abbrev', '--no-renames', '-z', from, to]).split('\0')
  const blobs = new Map()
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [, , had, has] = fields[i].split(' ')
    blobs.set(fields[i + 1], { had: /^0+$/.test(had) ? null : had, has: /^0+$/.test(has) ? null : has })
  }
  return blobs
}

/** The tool a command's [words] run: the first that isn't a runner, a flag or a variable, `prettier` in `pnpm exec prettier --write`. */
const toolOf = (words) => words.find((word) => word && !RUNNERS.has(word) && !word.startsWith('-') && !/^\w+=/.test(word))

/** The format groups, each `{ root, files }`, of a Bash [command] whose every command is a pack's formatter. */
function formatsRun(config, command) {
  const tools = commandsOf(command).map(({ code }) => toolOf(code.trim().split(/\s+/)))
  const groups = config.format.flatMap(({ root, groups }) => groups.map(({ files, run }) => ({ root, files, tools: run.map(toolOf) })))
  if (!tools.length || !tools.every((tool) => groups.some((group) => group.tools.includes(tool)))) return []
  return groups.filter((group) => group.tools.some((tool) => tools.includes(tool)))
}

/** Writes the bytes of [blob] to [file]. */
function writeBlob(top, blob, file) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, spawnSync('git', ['cat-file', 'blob', blob], { cwd: top, maxBuffer: 64 * 1024 * 1024 }).stdout)
}

/**
 * Puts [path] back in the work tree and the index as [before] recorded it, or as it was at the
 * recorded HEAD when [before] left it out.
 */
function restore(top, path, before) {
  if (!(path in before.bytes)) {
    if (blobAt(top, before.head, path)) git(top, ['checkout', before.head, '--', path])
    else {
      rmSync(join(top, path), { force: true })
      git(top, ['update-index', '--force-remove', '--', path])
    }
    return
  }
  const file = join(top, path)
  if (before.bytes[path] === null) rmSync(file, { force: true })
  else writeBlob(top, before.bytes[path], file)
  if (indexEntries(top, [path])[path] === before.index[path]) return
  git(top, ['update-index', '--force-remove', '--', path])
  for (const line of before.index[path]?.split('\n') ?? []) {
    const [mode, blob, stage] = line.split(' ')
    git(top, ['update-index', '--index-info'], `${mode} ${blob} ${stage}\t${path}\n`)
  }
}

/** Writes to [file] the snapshot of the gated files in [top], the checkout of [checkout]. */
function snapshot(top, gated, file, checkout) {
  const at = Date.now()
  mkdirSync(dirname(file), { recursive: true })
  prune(dirname(file))
  const paths = dirtyPaths(top).filter(gated)
  const unmerged = unmergedPaths(top)
  writeFileSync(
    file,
    JSON.stringify({ at, dir: checkout, head: headOf(top), bytes: hashes(top, paths, true), clean: hashes(top, paths, false), index: indexEntries(top, paths), unmerged: paths.filter((path) => unmerged.has(path)) })
  )
}

/**
 * The gated files the command changed that it may not have, as `{ changed, committed, inCommit, rewritten, now, after }`:
 * `changed` are to be put back, those of `inCommit`, which a commit on top of the recorded HEAD
 * changed, as it holds them, and in the index alone unless `rewritten` has them. `committed` are
 * those it holds with no approved write behind them.
 */
function check(top, projectDir, config, gated, before, command) {
  const now = headOf(top)
  const parents = now && now !== before.head ? git(top, ['rev-list', '--parents', '-n1', now]).trim().split(' ').slice(1) : []
  // A commit made while the command ran, not one it checked out: HEAD's reflog says so.
  const onTop = before.head !== null && parents.length === 1 && parents[0] === before.head && git(top, ['reflog', '-n1', '--format=%gs', 'HEAD']).startsWith('commit')
  const blobs = onTop ? committedBlobs(top, before.head, now) : new Map()
  const madeHere = [...blobs.keys()].filter(gated)
  const dirty = dirtyPaths(top).filter(gated)
  const candidates = [...new Set([...Object.keys(before.bytes), ...dirty, ...madeHere])]
  const after = hashes(top, candidates, true)
  const index = indexEntries(top, candidates)
  // What the work tree held before, as git stores it: HEAD's blob for a file the snapshot left out.
  const held = (path) => {
    if (path in before.bytes) return before.clean[path]
    return blobs.has(path) ? blobs.get(path).had : blobAt(top, before.head, path)
  }
  const ledger = join(stateDir(top), 'written')
  const tests = config.duplication.flatMap((stack) => stack.tests)
  const isTest = (path) => tests.some((glob) => matchesGlob(relative(projectDir, join(top, path)), glob))
  const inCommit = madeHere.filter((path) => blobs.get(path).has !== held(path))
  const committed = inCommit.filter((path) => !(readEntry(ledger, `${blobs.get(path).has}${forPath(path)}`)?.at >= before.at))
  // Work in progress the commit left out differs from it too, and isn't the command's.
  const left = inCommit.filter((path) => dirty.includes(path))
  const clean = hashes(top, left, false)
  const rewritten = left.filter((path) => (path in before.bytes ? before.bytes[path] !== after[path] : clean[path] !== held(path)))
  // A test the next commit would remove, though its file is still there.
  const unindexed = left.filter((path) => isTest(path) && index[path] === null && blobs.get(path).has !== null)
  const changed = candidates.filter((path) => {
    if (inCommit.includes(path)) {
      if (rewritten.includes(path) || unindexed.includes(path)) return true
      return blobsOf(index[path]).some((blob) => blob !== blobs.get(path).has && blob !== held(path) && !blobsOf(before.index[path]).includes(blob))
    }
    if (path in before.bytes ? before.bytes[path] !== after[path] : !madeHere.includes(path)) return true
    // Staged bytes the work tree never held.
    return blobsOf(index[path]).some((blob) => !blobsOf(before.index[path]).includes(blob) && blob !== held(path))
  })
  if (!changed.length) return { changed, committed, inCommit, rewritten, now, after }
  const formats = formatsRun(config, command)
  const unmerged = STOPPED.some((ref) => succeeds(top, ['rev-parse', '-q', '--verify', ref])) ? unmergedPaths(top) : new Set()
  const allowed = (path) => {
    if (unindexed.includes(path)) return false
    if (after[path] === null) return !isTest(path)
    if (existsSync(join(ledger, after[path]))) return true
    if (formats.some(({ root, files }) => files.some((glob) => matchesGlob(relative(join(projectDir, root), join(top, path)), glob)))) return true
    if (unmerged.has(path) || before.unmerged.includes(path)) return true
    return blobAt(top, now, path) !== null && succeeds(top, ['diff', '--quiet', 'HEAD', '--', path])
  }
  return { changed: changed.filter((path) => !allowed(path)), committed, inCommit, rewritten, now, after }
}

async function main() {
  const payload = JSON.parse(readFileSync(0, 'utf8'))
  const id = payload?.tool_use_id?.replace(/[^\w-]/g, '_')
  const projectDir = process.env.CLAUDE_PROJECT_DIR
  if (!id || !projectDir) return
  // Snapshots live in the project's own git dir, so the check finds one whatever directory the command left the shell in.
  const snapshots = join(stateDir(git(projectDir, ['rev-parse', '--show-toplevel']).trim()), 'snapshots')
  const file = join(snapshots, `${id}.json`)
  const pre = payload.hook_event_name === 'PreToolUse'
  if (!pre && !existsSync(file)) return
  const before = pre ? null : JSON.parse(readFileSync(file, 'utf8'))
  if (!pre) rmSync(file)
  // The checkout the command runs in: the project, or a worktree of it.
  const { dir: checkout, config } = await loadConfigFor(projectDir, join(pre ? (payload.cwd ?? projectDir) : before.dir, '_'), PLUGIN_ROOT)
  if (!config) return
  // By its real path, as git names the checkout's top.
  const dir = realpathSync(checkout)
  const top = git(dir, ['rev-parse', '--show-toplevel']).trim()
  const gated = (path) => isTddGated(dir, join(top, path), config.tdd.files, config.tdd.ignore)
  if (pre) return snapshot(top, gated, file, dir)
  try {
    const { changed, committed, inCommit, rewritten, now, after } = check(top, dir, config, gated, before, payload.tool_input?.command ?? '')
    if (!changed.length && !committed.length) return
    const stuck = new Map()
    for (const path of changed) {
      try {
        if (!inCommit.includes(path)) restore(top, path, before)
        else if (rewritten.includes(path)) restore(top, path, { head: now, bytes: {} })
        else git(top, ['reset', '-q', now, '--', path])
      } catch (error) {
        // Another agent's git may hold the index; the file is still named.
        stuck.set(path, String(error?.message ?? error).split('\n')[0])
      }
    }
    const back = changed.filter((path) => !stuck.has(path))
    // What it held that the file isn't put back to: only its author knows which version still counts.
    const ledger = join(stateDir(top), 'written')
    const kept = changed.map((path) => {
      const others = { "the command's version": after[path], 'approved while it ran': latestApproved(ledger, path, before.at), 'before the command': inCommit.includes(path) ? before.bytes[path] : null }
      const named = Object.entries(others).filter(([, blob], i) => i === 0 || (blob && blob !== after[path]))
      return `${path} (${named.map(([name, blob]) => `${name}: ${blob ? `git cat-file -p ${blob}` : 'deleted'}`).join(', ')})`
    })
    const reasons = []
    if (changed.length) reasons.push(`The command changed ${changed.join(', ')}, which is TDD-gated, and Probity judges only Edit and Write.`)
    if (back.length) reasons.push(`${back.join(', ')} ${back.length === 1 ? 'is' : 'are'} put back as before the command, or as committed since.`)
    for (const [path, why] of stuck) reasons.push(`${path} could not be put back (${why}): put it back yourself.`)
    if (changed.length) reasons.push(`Redo the change with Edit/Write. Kept: ${kept.join('; ')}.`)
    if (committed.length) {
      reasons.push(
        `${committed.join(', ')} ${committed.length === 1 ? 'was' : 'were'} committed in ${now.slice(0, 12)} while the command ran, TDD-gated and with no approved Edit or Write behind ${committed.length === 1 ? 'it' : 'them'}. If the command made that commit, undo it with \`git reset --soft ${before.head.slice(0, 12)}\`, put the files back, and redo the change with Edit/Write. If it didn't, another agent or the user did: leave the commit as it is, and tell the user.`
      )
    }
    process.stdout.write(JSON.stringify({ decision: 'block', reason: withReportHint(`skrymer-ai: ${reasons.join(' ')}`, 'bash-write-check') }))
  } catch (error) {
    const why = String(error?.message ?? error).split('\n')[0]
    process.stdout.write(JSON.stringify({ systemMessage: `skrymer-ai: the check for TDD-gated files the command changed did not finish (${why}). Some files may be partly put back; check \`git status\`.` }))
  }
}

// Run as the hook, the path it was started by real-pathed as Node real-paths the module's own.
if (existsSync(process.argv[1] ?? '') && realpathSync(process.argv[1]) === SCRIPT) {
  try {
    await main()
  } catch {
    // Fail open: a check that cannot read its input or the repo must not block.
  }
}
