/**
 * The commands the project runs that the machine must have: the language servers the packs'
 * code-intelligence plugins run, and mise, which installs the tools mise.toml pins. Each plugin only
 * names its server's command, so a machine without it on the PATH gets a plugin that does nothing.
 * Setup and the wizard name each missing one with its install; neither installs it, and neither
 * fails on it, since the machine's PATH is no drift of the project.
 */

import { spawnSync } from 'node:child_process'

/** The line setup's plan and check name the missing commands under, after the check's drift: what follows it is no drift. */
export const MACHINE_HEADING = 'This machine lacks what the project runs:'

/** mise, which installs the tools a mise config pins (https://mise.jdx.dev/installing-mise.html). */
export const MISE = (config) => ({ command: 'mise', why: `${config}'s tools aren't installed`, install: 'curl https://mise.run | sh (https://mise.jdx.dev/installing-mise.html)' })

/** Whether [command] is on the PATH. */
export const onPath = (command) => spawnSync('sh', ['-c', 'command -v "$1"', 'sh', command], { stdio: 'ignore' }).status === 0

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
