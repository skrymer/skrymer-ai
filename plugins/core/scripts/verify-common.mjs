/**
 * What the verify scripts share: the project config's verify stacks, the directory in the
 * repo's git dir where a walk-through's state lives, and a way to stop with a reason.
 */

import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, closeSync, fchmodSync, lstatSync, mkdtempSync, openSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig } from './config.mjs'
import { logEvent } from './events.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** A reason to stop that the person running the script can act on, printed without a stack trace. */
export class Stop extends Error {}

/**
 * The merged project config of [projectDir], with at least one stack that verifies. Given the
 * [pack] whose walk this is, also `stacks`, that pack's verify stacks, and `targets`, theirs by
 * name, the first stack's winning; a project none of whose stacks that pack verifies stops,
 * naming the verify that walks it.
 */
export async function verifyConfig(projectDir, pack) {
  const { config, errors } = await loadConfig(projectDir, PLUGIN_ROOT)
  if (errors) throw new Stop(`the project config has errors:\n${errors.map((error) => `  ${error}`).join('\n')}`)
  if (!config) throw new Stop('the project has no skrymer-ai config. /core:setup writes one.')
  if (!config.verify.length) throw new Stop('no stack in the project config verifies. The web-e2e and desktop packs do.')
  if (!pack) return config
  const stacks = config.verify.filter((stack) => stack.pack === pack)
  if (!stacks.length) {
    const others = [...new Set(config.verify.map((stack) => `/${stack.pack}:verify`))]
    throw new Stop(`no ${pack} stack in the project config verifies. It verifies through ${others.join(' and ')}.`)
  }
  return { ...config, stacks, targets: Object.assign({}, ...stacks.toReversed().map((stack) => stack.targets)) }
}

/** `git [args]` run in [cwd], or a Stop carrying git's own last word. */
export function git(cwd, args, env) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: env && { ...process.env, ...env }, maxBuffer: 256 * 1024 * 1024 })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Stop(`git ${args[0]}: ${result.stderr.trim().split('\n').at(-1)}`)
  return result.stdout
}

/**
 * What [fn] gives, called with a `git` run in the repo's [top] that sees everything in the working tree staged, untracked
 * files included, through a scratch index, so the real one is left alone. It is read from HEAD's tree rather than copied
 * from the real one: a copy carries the real index's cached file stats under a newer mtime, which defeats git's
 * racy-clean check, so an edit that keeps a file's size within the same timestamp went unseen.
 */
export function withAllStaged(top, fn) {
  const scratch = mkdtempSync(join(tmpdir(), 'verify-index-'))
  const staged = (...args) => git(top, args, { GIT_INDEX_FILE: join(scratch, 'index') })
  try {
    staged('read-tree', 'HEAD')
    staged('add', '-A')
    return fn(staged)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/** `skrymer-ai/verify/[parts]` in the git dir of the repo [projectDir] is in, which keeps it out of commits and apart per worktree. */
export function verifyDir(projectDir, ...parts) {
  // Git prints the path from where it runs, so it resolves from there, not from the repo's top.
  return join(resolve(projectDir, git(projectDir, ['rev-parse', '--git-path', 'skrymer-ai/verify']).trim()), ...parts)
}

/** [n] emails no earlier run has used, `verify-<run>-<i>@example.invalid`, so each mint is a fresh user. */
export function freshEmails(n) {
  const run = `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`
  return Array.from({ length: n }, (_, i) => `verify-${run}-${i + 1}@example.invalid`)
}

/**
 * The token [stack]'s `user.mint` prints for [email], its last line of output, run in the stack
 * root of [projectDir] with [env] over this process's; its output is appended to [log].
 */
export function mint(stack, projectDir, email, { env = {}, log } = {}) {
  const [command, ...args] = stack.user.mint.map((word) => word.replaceAll('{email}', email))
  const run = spawnSync(command, args, { cwd: join(projectDir, stack.root), encoding: 'utf8', env: { ...process.env, ...env } })
  if (log) appendFileSync(log, `$ ${[command, ...args].join(' ')}\n${run.stdout ?? ''}${run.stderr ?? ''}`)
  if (run.error || run.status !== 0) {
    throw new Stop(`minting a user failed (${run.error?.message ?? `exit ${run.status}`}): ${(run.stderr || run.stdout || '').trim().split('\n').at(-1)}`)
  }
  const token = run.stdout.trim().split('\n').at(-1)?.trim()
  if (!token) throw new Stop(`minting a user printed no token: \`${stack.user.mint.join(' ')}\` has to print it on its last line.`)
  return token
}

/**
 * Runs [main] with the arguments of this process if [script] is the one Node was started on, and
 * logs the command and how it ended (ok; failed, by the exit code it set or a crash; or a stop),
 * with its exit code, to the issue's event log: never its arguments, which can
 * carry a token, a password or a request body, and a stop's own reason only, never a crash's.
 */
export function runAsScript(script, name, main) {
  if (process.argv[1] !== script) return
  const [command] = process.argv.slice(2)
  const started = performance.now()
  const logged = (outcome, why) =>
    logEvent('verify', { command, outcome, exit: Number(process.exitCode ?? 0), ...(why && { why: why.split('\n')[0].slice(0, WHY_CHARS) }), ms: Math.round(performance.now() - started) }, { by: name })
  main(process.argv.slice(2), process.cwd()).then(
    // A check that finds the work incomplete fails through the exit code it sets, not by throwing.
    () => logged(Number(process.exitCode ?? 0) === 0 ? 'ok' : 'failed'),
    (error) => {
      process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `${name} failed: ${error.stack}\n`)
      process.exitCode = 1
      if (error instanceof Stop) logged('stop', error.message)
      else logged('failed')
    }
  )
}

/** How much of a stop's reason a verify event keeps. */
const WHY_CHARS = 300

/**
 * When [pid] started, or null when there is no such process or it has exited: in clock ticks
 * since boot on Linux, else as `ps` reports it, to the second. With [args], the command line
 * too, so that a PID reused within that second by another program still doesn't match; leave
 * them out for a process whose command line changes after it starts, as an exec does.
 */
export function startTimeOf(pid, { args = true } = {}) {
  if (process.platform === 'linux') {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
      const [state, ...fields] = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
      if (state === 'Z') return null
      const ticks = fields[18]
      return args ? `${ticks} ${readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim()}` : ticks
    } catch {
      return null
    }
  }
  const state = ps(pid, 'stat')
  if (!state || state.startsWith('Z')) return null
  const started = ps(pid, 'lstart')
  return args ? `${started} ${ps(pid, 'args')}` : started
}

/** Whether a process group led by [pid] still has a member. */
export function groupAlive(pid) {
  try {
    process.kill(-pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/**
 * Whether the group [pgid] holds a process that isn't a zombie. A process killed while its parent
 * can't reap it, such as a backend whose app was killed while stopped, is gone but stays in its
 * group until its new parent reaps it. Where `ps` is missing or fails, a zombie can't be told apart, so
 * the group counts as living: a stop then waits, and never reports a process gone that may run.
 */
export function groupLives(pgid) {
  if (!groupAlive(pgid)) return false
  const ps = spawnSync('ps', ['-A', '-o', 'pgid=,stat='], { encoding: 'utf8' })
  if (ps.error || ps.status !== 0) return true
  return ps.stdout
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .some(([group, stat]) => Number(group) === pgid && stat && !stat.startsWith('Z'))
}

/**
 * Stops the process group led by [pid]: TERM, then KILL after [graceMs]. A group's ID is never
 * handed to a new process while the group lives, so the group is still the one started. It
 * waits without blocking, so a child this process started is reaped as it exits. With
 * [leaderFirst], the TERM goes to the leader alone, which stops the rest in its own order, as a
 * Spring backend stops its database; what is left once it is gone, or the grace is up, is killed.
 * It returns once no process of the group runs, a zombie aside, or 2 seconds after the KILL.
 */
export async function stopGroup(pid, graceMs = 10_000, { leaderFirst = false } = {}) {
  const signal = (name, target = -pid) => {
    try {
      process.kill(target, name)
    } catch {}
  }
  signal('SIGTERM', leaderFirst ? pid : -pid)
  const deadline = Date.now() + graceMs
  const running = leaderFirst ? () => startTimeOf(pid, { args: false }) !== null : () => groupAlive(pid)
  while (running() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50))
  if (!groupAlive(pid)) return
  signal('SIGKILL')
  // A kill lands once its process is next scheduled, a while later on a busy machine; it is waited for in the whole group, so the caller sees it gone.
  for (const killed = Date.now() + 2_000; groupLives(pid) && Date.now() < killed; ) await new Promise((resolve) => setTimeout(resolve, 20))
}

/**
 * Writes [data] to [path] so that a process reading it at the same moment sees the old contents or
 * the new, never a partial file: a write in place truncates first. It writes a temporary file
 * beside [path], on the same filesystem, then renames it over [path]; rename(2) replaces the
 * target atomically, so another process opening [path] finds the old file or the new one
 * (https://pubs.opengroup.org/onlinepubs/9799919799/functions/rename.html,
 * https://nodejs.org/api/fs.html#fsrenamesyncoldpath-newpath). It doesn't fsync: that guards
 * against a crash of the machine, and these states don't outlive a reboot. As a write in place
 * would, it follows a symlink, a dangling one too, creating the file it names, and keeps the mode
 * of the file it replaces. For a state file one process writes while another reads it, as the
 * desktop holder's pids file; a writer killed mid-write leaves a temporary file, which
 * removeAtomicTemps clears. Two writers each write whole, the last one winning: a
 * read-modify-write by two processes needs withLock as well.
 */
export function writeFileAtomic(path, data) {
  const target = followLinks(path)
  let mode = null
  try {
    mode = statSync(target).mode & 0o7777
  } catch {}
  const temp = join(dirname(target), `.${basename(target)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`)
  let created = false
  try {
    const fd = openSync(temp, 'wx')
    created = true
    try {
      writeFileSync(fd, data)
      if (mode !== null) fchmodSync(fd, mode)
    } finally {
      closeSync(fd)
    }
    renameSync(temp, target)
  } catch (error) {
    if (created) rmSync(temp, { force: true })
    throw error
  }
}

/**
 * Removes the temporary files writeFileAtomic left beside [path] when a writer was killed before
 * its rename. One whose writer, the pid in its name, still runs is being written, and stays.
 */
export function removeAtomicTemps(path) {
  const target = followLinks(path)
  const temp = new RegExp(`^\\.${basename(target).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.(\\d+)\\.[0-9a-f]{8}\\.tmp$`)
  let entries = []
  try {
    entries = readdirSync(dirname(target))
  } catch {}
  for (const entry of entries) {
    const writer = temp.exec(entry)?.[1]
    if (writer && !alive(Number(writer))) rmSync(join(dirname(target), entry), { force: true })
  }
}

/**
 * Runs [fn] holding the lock on [path], a `<path>.lock` created exclusively (O_EXCL) and naming
 * its holder's pid, so a read-modify-write of [path] by two processes loses neither's change. A
 * lock whose holder has died is taken over; one held past [timeoutMs] stops with a reason.
 */
export function withLock(path, fn, { timeoutMs = 30_000 } = {}) {
  const lock = `${path}.lock`
  for (const deadline = Date.now() + timeoutMs; ; ) {
    try {
      writeFileSync(lock, `${process.pid}\n`, { flag: 'wx' })
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    let holder = ''
    try {
      holder = readFileSync(lock, 'utf8')
    } catch {
      continue
    }
    // A lock just created may not name its holder yet; one naming a dead holder is stale.
    if (holder && !alive(Number(holder))) {
      // Read again, so a lock another process took over meanwhile isn't removed.
      try {
        if (readFileSync(lock, 'utf8') === holder) rmSync(lock, { force: true })
      } catch {}
      continue
    }
    if (Date.now() > deadline) throw new Stop(`${lock} has been held by pid ${holder.trim() || '?'} for ${timeoutMs / 1000}s. If no verify is running, remove it.`)
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)
  }
  try {
    return fn()
  } finally {
    rmSync(lock, { force: true })
  }
}

/** Whether a process [pid] runs. */
function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/** [path] with each symlink at its end followed, a dangling one's too, relative to the link's folder. */
function followLinks(path) {
  let target = path
  for (let hops = 0; hops < 40; hops++) {
    try {
      if (!lstatSync(target).isSymbolicLink()) return target
    } catch {
      return target
    }
    target = resolve(dirname(target), readlinkSync(target))
  }
  throw new Error(`${path}: too many levels of symbolic links`)
}

function ps(pid, field) {
  const run = spawnSync('ps', ['-o', `${field}=`, '-p', String(pid)], { encoding: 'utf8' })
  return run.status === 0 ? run.stdout.trim() : ''
}
