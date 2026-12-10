/**
 * The language servers the packs' code-intelligence plugins run. Each plugin only names its
 * server's command, so a machine without it on the PATH gets a plugin that does nothing. Setup and
 * the wizard name each missing one with its install; neither installs it, and neither fails on it.
 */

import { spawnSync } from 'node:child_process'

/** The line setup's check names the missing servers under, after its drift: what follows it is no drift. */
export const SERVERS_HEADING = 'This machine lacks a language server:'

/** Whether [command] is on the PATH. */
export const onPath = (command) => spawnSync('sh', ['-c', 'command -v "$1"', 'sh', command], { stdio: 'ignore' }).status === 0

/** For each of [servers] (a pack's `lsp` entries, `{ plugin, command, install }`) not on the PATH, once each as first named, the line naming it and its install. */
export function missingServers(servers, has = onPath) {
  const unique = servers.filter((server, i) => servers.findIndex(({ command }) => command === server.command) === i)
  return unique.filter(({ command }) => !has(command)).map(({ plugin, command, install }) => `${command} is not on the PATH, so the ${plugin.split('@')[0]} plugin does nothing: ${install}.`)
}
