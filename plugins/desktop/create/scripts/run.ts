import { spawnSync, type SpawnSyncOptions } from "node:child_process"

/** Runs [command] with [args], output passed on, and exits with its status when it fails. */
export function run(
  command: string,
  args: string[],
  options: SpawnSyncOptions = {}
) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
