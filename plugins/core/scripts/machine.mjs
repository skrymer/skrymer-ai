/**
 * The commands the project runs that the machine must have: the language servers the packs'
 * code-intelligence plugins run, and mise, which installs the tools mise.toml pins. Each plugin only
 * names its server's command, so a machine without it on the PATH gets a plugin that does nothing.
 * Setup and the wizard name each missing one with its install; neither installs it, and neither
 * fails on it, since the machine's PATH is no drift of the project.
 */

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, statfsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MISE_CONFIGS } from './dev-loop.mjs'

/** The line setup's plan and check name the missing commands under, after the check's drift: what follows it is no drift. */
export const MACHINE_HEADING = 'This machine lacks what the project runs:'

/** mise, which installs the tools a mise config pins (https://mise.jdx.dev/installing-mise.html). */
export const MISE = (config) => ({ command: 'mise', why: `${config}'s tools aren't installed`, install: 'curl https://mise.run | sh (https://mise.jdx.dev/installing-mise.html)' })

/**
 * What the machine needs for the packs whose [fragments] are enabled, as `missingCommands` takes it:
 * each pack's language servers, each once, and mise where [projectDir] has a mise config, named by
 * the first config found, or by [mise] where setup plans one. Setup and the session's preflight
 * both name these.
 */
export function machineNeeds(fragments, projectDir, { mise = MISE_CONFIGS.find((name) => existsSync(join(projectDir, name))) } = {}) {
  const servers = fragments.flatMap((fragment) => fragment.lsp ?? [])
  const unique = servers.filter((each, i) => servers.findIndex(({ command }) => command === each.command) === i)
  return [...unique, ...(mise ? [MISE(mise)] : [])]
}

/**
 * The project's own plugin a pack's `lsp` entry may name (`projectPlugin`), which stands in for its
 * official one: the `path` of its manifest in a project and its `id` in the settings. Claude Code loads
 * a plugin folder in a project's `.claude/skills/` with no marketplace and no install
 * (https://code.claude.com/docs/en/plugins/loading#plugins-shared-through-a-repository).
 */
export const projectPluginAt = (name) => ({ path: join('.claude', 'skills', name, '.claude-plugin', 'plugin.json'), id: `${name}@skills-dir` })

/** The type Linux gives a tmpfs, `TMPFS_MAGIC` in statfs(2). */
const TMPFS = 0x01021994

/**
 * The plan's suggestion to move Claude Code's temp folder, where agents put copies of their own, when it is held in
 * memory: none where `CLAUDE_CODE_TMPDIR` is set. On Linux it is the system's temp folder by default, and Claude Code
 * reads the variable from the user's settings, never a project's (https://code.claude.com/docs/en/env-vars).
 */
export function tempInMemory() {
  if (process.env.CLAUDE_CODE_TMPDIR) return []
  try {
    if (statfsSync(tmpdir()).type !== TMPFS) return []
  } catch {
    return []
  }
  return [{ path: '~/.claude/settings.json', todo: `Claude Code's temp folder is in ${tmpdir()}, which this machine holds in memory, so the copies agents make there use it up. Add "env": { "CLAUDE_CODE_TMPDIR": "/var/tmp" } to have them on disk. The file is your own, so setup leaves it to you.` }]
}

/** Whether [command] is on the PATH. */
export const onPath = (command) => spawnSync('sh', ['-c', 'command -v "$1"', 'sh', command], { stdio: 'ignore' }).status === 0

/**
 * Whether [command] with [args] is ready: resolves `ready` when it exits 0 within [timeout] ms, else
 * `failed` or `timed out`. Run in [cwd] in a process group of its own, its output discarded, so a
 * timeout kills everything it started, such as the npm or node a `sh -c` or `pnpm exec` runs.
 */
export function readiness(command, args, { cwd, timeout } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, stdio: 'ignore', detached: true })
    let timedOut = false
    if (child.pid) hold(child.pid)
    const timer = timeout
      ? setTimeout(() => {
          timedOut = true
          killGroup(child.pid)
        }, timeout)
      : null
    const end = (result) => {
      clearTimeout(timer)
      release(child.pid)
      resolve(result)
    }
    child.once('error', () => end('failed'))
    child.once('exit', (code) => end(timedOut ? 'timed out' : code === 0 ? 'ready' : 'failed'))
  })
}

/** The process groups of the probes still running, which die with this process, however it ends. */
const live = new Set()

/** The signals this process is ended by, each with the exit code a shell gives it. */
const ENDINGS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 }

const killGroup = (pid) => {
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {}
}

const killLive = () => live.forEach(killGroup)

/** Ends this process as [signal] asks, its probes' groups killed first. */
const endBy = (signal) => {
  killLive()
  process.exit(ENDINGS[signal])
}

/** Holds [pid]'s group as live, arming the exit and signal handlers with the first one. */
function hold(pid) {
  if (!live.size) {
    process.once('exit', killLive)
    for (const signal of Object.keys(ENDINGS)) process.once(signal, endBy)
  }
  live.add(pid)
}

/** Lets [pid]'s group go, disarming the handlers once none is live, so this process ends as it would without them. */
function release(pid) {
  if (!live.delete(pid) || live.size) return
  process.removeListener('exit', killLive)
  for (const signal of Object.keys(ENDINGS)) process.removeListener(signal, endBy)
}

/** How long a wizard need's `ready` check may run, so a daemon that never answers can't hang the wizard. */
export const IS_READY_TIMEOUT_MS = 20_000

/** Whether [command] with [args] exits 0 within [timeout] ms: a wizard need's `ready` check, through `readiness`. */
export const isReady = async (command, args, { timeout = IS_READY_TIMEOUT_MS } = {}) => (await readiness(command, args, { timeout })) === 'ready'

/** The jscpd the duplication gate runs through npx (ADR 0008), which the preflight looks for in npx's cache. */
export const JSCPD = 'jscpd@5.4.0'

/** What [command] prints for its version with [args], on either stream. */
const versionOf = (command, args) => {
  const { stdout = '', stderr = '' } = spawnSync(command, args, { encoding: 'utf8' })
  return `${stdout}${stderr}`
}

/** Whether the version parts [found] are older than [minimum], such as '1.42', part by part. */
function olderThan(found, minimum) {
  for (const [index, least] of minimum.split('.').map(Number).entries()) {
    const part = found[index] ?? 0
    if (part !== least) return part < least
  }
  return false
}

/**
 * For each of [needed] not on the PATH, once each as first named, the line naming it and its
 * install: a pack's `lsp` entry, `{ plugin, command, install }`, does nothing without it, and a
 * tool, `{ command, why, install }`, says why it is needed. A tool mise installs at a version
 * the machine may have older, `{ command, why, install, version }`, its `version` the `args` that
 * print it, the `pattern` capturing its parts and the `minimum` it takes, is named only when the
 * one on the PATH ([readVersion] reading it) is older; one it can't read a version from is left be.
 */
export function missingCommands(needed, has = onPath, readVersion = versionOf) {
  const unique = needed.filter((each, i) => needed.findIndex(({ command }) => command === each.command) === i)
  return unique.flatMap(({ plugin, command, why, install, version }) => {
    if (version) {
      if (!has(command)) return []
      const found = version.pattern.exec(readVersion(command, version.args))?.slice(1).map(Number) ?? []
      return found.length && olderThan(found, version.minimum) ? [`${command} ${found.join('.')} is older than ${version.minimum}, so ${why}: ${install}.`] : []
    }
    return has(command) ? [] : [`${command} is not on the PATH, so ${plugin ? `the ${plugin.split('@')[0]} plugin does nothing` : why}: ${install}.`]
  })
}
