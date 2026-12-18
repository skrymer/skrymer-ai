import { realpathSync } from "node:fs"
import { join, resolve } from "node:path"
import { SHUTDOWN_GRACE_MS } from "../src/main/backend.ts"
import { appUnderTest, buildFor, packageName } from "./packaged.ts"
import { sandboxArgs, thisMachine, type Machine } from "./sandbox.ts"

/** The URL the main window shows once the splash has made way for it. */
export const MAIN_URL = "app://app/"

/** The URL the failure window shows when the backend doesn't start or stops. */
export const FAILURE_URL = "app://failure/"

/**
 * How to start the app for Playwright's Electron launch (https://playwright.dev/docs/api/class-electron):
 * the commands that build it, run in this root first, then the executable, its arguments and the
 * environment it needs beside the caller's, the URL its main window shows when it is ready, and the
 * one its failure window shows when it can't be.
 */
export type Launch = {
  build: string[][]
  executablePath: string
  args: string[]
  env: Record<string, string>
  mainUrl: string
  failureUrl: string
  shutdownMs: number
}

/** How long the app may take to quit: its backend's grace to stop, then Electron's own exit. */
const SHUTDOWN_MS = SHUTDOWN_GRACE_MS + 20_000

/**
 * The app in [root] as the verify engine and the end-to-end tests start it. Unpackaged, it is the
 * built app on Electron at [electron], spawning the backend's jar, every part built first. Packaged,
 * it is the app `pnpm package --dir` packs into dist/, packed first, or DESKTOP_E2E_EXECUTABLE's in
 * [env], as it is; on Linux alone, where the app is packaged. [machine] says whether Chromium's sandbox can start.
 * It names no data folder: the caller owns the data folder, and brings a fresh one of its own, as
 * the e2e fixtures in e2e/support/app.ts and the verify engine's `app open` do.
 */
export function launchSpec({
  root,
  packaged,
  platform,
  env,
  electron,
  machine,
  realpath = realpathSync,
}: {
  root: string
  packaged: boolean
  platform: NodeJS.Platform
  env: Record<string, string | undefined>
  electron: string
  machine: (executable: string) => Machine
  realpath?: (path: string) => string
}): Launch {
  if (!packaged)
    return {
      build: [["node", "scripts/build-all.ts"]],
      executablePath: electron,
      args: [...sandboxArgs(machine(electron)), resolve(root)],
      env: { DESKTOP_BACKEND: "spawn" },
      mainUrl: MAIN_URL,
      failureUrl: FAILURE_URL,
      shutdownMs: SHUTDOWN_MS,
    }
  const subject = appUnderTest({
    root,
    name: packageName(root),
    platform,
    env,
    realpath: (path) => {
      try {
        return realpath(path)
      } catch {
        // Not packed yet: the build packs it there.
        return path
      }
    },
  })
  if (!subject.packaged)
    throw new Error(
      "the app is packaged for Linux only: drive the unpackaged built app here, without --packaged"
    )
  const build = buildFor(env, platform)
  return {
    build: build ? [["node", ...build]] : [],
    executablePath: subject.executable,
    args: sandboxArgs(machine(subject.executable)),
    env: {},
    mainUrl: MAIN_URL,
    failureUrl: FAILURE_URL,
    shutdownMs: SHUTDOWN_MS,
  }
}

// `node scripts/launch.ts [--packaged]` prints this app's launch as JSON, for the verify engine. Node
// resolves symlinks in the main module's path but not in argv, so both are compared resolved.
const invoked = process.argv[1]
if (invoked !== undefined && import.meta.filename === realpathSync(invoked)) {
  const root = join(import.meta.dirname, "..")
  const electron = (await import("electron")).default as unknown as string
  const spec = launchSpec({
    root,
    packaged: process.argv.includes("--packaged"),
    platform: process.platform,
    env: process.env,
    electron,
    machine: thisMachine,
  })
  process.stdout.write(`${JSON.stringify(spec)}\n`)
}
