/**
 * What the verify scripts share: the project config's verify stacks, the directory in the
 * repo's git dir where a walk-through's state lives, and a way to stop with a reason.
 */

import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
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

/** `skrymer-ai/verify/[parts]` in the git dir of the repo [projectDir] is in, which keeps it out of commits and apart per worktree. */
export function verifyDir(projectDir, ...parts) {
  const top = git(projectDir, ['rev-parse', '--show-toplevel']).trim()
  return join(resolve(top, git(projectDir, ['rev-parse', '--git-path', 'skrymer-ai/verify']).trim()), ...parts)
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
 * Stops the process group led by [pid]: TERM, then KILL after [graceMs]. A group's ID is never
 * handed to a new process while the group lives, so the group is still the one started. It
 * waits without blocking, so a child this process started is reaped as it exits. With
 * [leaderFirst], the TERM goes to the leader alone, which stops the rest in its own order, as a
 * Spring backend stops its database; what is left once it is gone, or the grace is up, is killed.
 * It returns once the leader is gone.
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
  // A kill lands a moment later, on a stopped process too; it is waited for, so the caller sees it gone.
  for (const killed = Date.now() + 2_000; startTimeOf(pid, { args: false }) !== null && Date.now() < killed; ) await new Promise((resolve) => setTimeout(resolve, 20))
}

function ps(pid, field) {
  const run = spawnSync('ps', ['-o', `${field}=`, '-p', String(pid)], { encoding: 'utf8' })
  return run.status === 0 ? run.stdout.trim() : ''
}
