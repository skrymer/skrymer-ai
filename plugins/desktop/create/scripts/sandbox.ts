import { existsSync, readFileSync, statSync } from "node:fs"
import { dirname, join } from "node:path"

/**
 * What tells whether Chromium's sandbox can start on this machine: the [platform], whether [ci] is
 * set, whether AppArmor [restricted] unprivileged user namespaces (Ubuntu 23.10 on), and whether
 * Electron's chrome-sandbox [helper] is setuid root, the fallback when they are.
 */
export type Machine = {
  platform: NodeJS.Platform
  ci: boolean
  restricted: boolean
  helper: boolean
}

/**
 * The flag that turns Chromium's sandbox off where it can't start, else nothing. Only a Linux
 * machine with user namespaces restricted and no setuid helper gets it, never CI, whose workflow
 * lifts the restriction so the sandbox runs (https://github.com/electron/electron/issues/42510).
 * The renderer stays sandboxed in Electron's sense, its preload limited alike.
 */
export function sandboxArgs({
  platform,
  ci,
  restricted,
  helper,
}: Machine): string[] {
  return platform === "linux" && !ci && restricted && !helper
    ? ["--no-sandbox"]
    : []
}

/** This machine, with Electron at [electron], its executable's path. */
export function thisMachine(electron: string): Machine {
  const file = "/proc/sys/kernel/apparmor_restrict_unprivileged_userns"
  const helper = join(dirname(electron), "chrome-sandbox")
  const setuid =
    existsSync(helper) &&
    ((stat) => stat.uid === 0 && (stat.mode & 0o4000) !== 0)(statSync(helper))
  return {
    platform: process.platform,
    ci: Boolean(process.env.CI),
    restricted: existsSync(file) && readFileSync(file, "utf8").trim() === "1",
    helper: setuid,
  }
}
