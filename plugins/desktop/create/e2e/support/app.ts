import {
  _electron as electron,
  test as base,
  expect,
  type ElectronApplication,
  type Page,
} from "@playwright/test"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { launchSpec } from "../../scripts/launch.ts"
import { appUnderTest, packageName } from "../../scripts/packaged.ts"
import { thisMachine } from "../../scripts/sandbox.ts"
import { SHUTDOWN_GRACE_MS } from "../../src/main/backend.ts"

/**
 * The app under test: the packaged app `pnpm test:e2e` packs into dist/, or DESKTOP_E2E_EXECUTABLE's,
 * with its resources, where the bundled runtime, the backend and the SPA are; or, off Linux, where
 * the app isn't packaged (it ships for Linux only), the unpackaged built app. The tests never change
 * the app's files, so they also run against an installed, read-only one.
 */
export const root = join(import.meta.dirname, "..", "..")
export const subject = appUnderTest({
  root,
  name: packageName(root),
  platform: process.platform,
  env: process.env,
})

/** The app's data folder, log folder and Electron's user data, all in [root]. */
export type Dirs = {
  root: string
  dataDir: string
  logDir: string
  userDataDir: string
}

/** A fresh app's folders in [root], which the app makes as it needs them. */
export const dirsIn = (root: string): Dirs => ({
  root,
  dataDir: join(root, "data"),
  logDir: join(root, "logs"),
  userDataDir: join(root, "user-data"),
})

/** Electron's executable, as Playwright launches it, for the unpackaged app. */
async function electronPath(): Promise<string> {
  return (await import("electron")).default as unknown as string
}

/**
 * The executable, its arguments, and the environment it needs beside the caller's to run the app
 * under test on [dirs], as the verify engine starts it: `launchSpec`'s, with the data and log
 * folders, and Electron's user data (its single-instance lock, and the session's cookies and
 * localStorage, https://www.electronjs.org/docs/latest/api/app#appgetpathname) in [dirs] too,
 * through Chromium's --user-data-dir switch, which moves both userData and sessionData
 * (https://chromium.googlesource.com/chromium/src/+/main/docs/user_data_dir.md), so nothing
 * carries over from another test or from the user's own copy of the app.
 */
export async function command(dirs: Dirs): Promise<{
  executable: string
  args: string[]
  env: Record<string, string>
}> {
  const launch = launchSpec({
    root,
    packaged: subject.packaged,
    platform: process.platform,
    env: process.env,
    electron: subject.packaged ? "" : await electronPath(),
    machine: thisMachine,
  })
  return {
    executable: launch.executablePath,
    args: [`--user-data-dir=${dirs.userDataDir}`, ...launch.args],
    env: {
      ...launch.env,
      DESKTOP_DATA_DIR: dirs.dataDir,
      DESKTOP_LOG_DIR: dirs.logDir,
    },
  }
}

/** The first window whose URL starts with [prefix], once it shows. */
export async function windowAt(
  app: ElectronApplication,
  prefix: string
): Promise<Page> {
  const find = () => app.windows().find((page) => page.url().startsWith(prefix))
  await expect.poll(find, { timeout: 150_000 }).toBeTruthy()
  return find()!
}

/**
 * The window the app:// page renders in, once the splash has made way for it: once it shows, when
 * the shell has closed every other window, so a window a test opens next isn't closed with them.
 */
export async function mainWindow(app: ElectronApplication): Promise<Page> {
  const page = await windowAt(app, "app://app/")
  await expect
    .poll(
      () =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().some(
            (window) =>
              window.isVisible() &&
              window.webContents.getURL().startsWith("app://app/")
          )
        ),
      { timeout: 150_000 }
    )
    .toBe(true)
  return page
}

/** A running process: its pid and the process group it is in. */
type Running = { pid: number; group: number }

/** Every process but this one whose command line names a path in [root]. */
function processesIn(root: string): Running[] {
  return execFileSync("ps", ["-ax", "-o", "pid=,pgid=,args="], {
    encoding: "utf8",
  })
    .split("\n")
    .map((row) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(row))
    .filter((row) => row !== null && row[3]!.includes(`${root}/`))
    .map((row) => ({ pid: Number(row![1]), group: Number(row![2]) }))
    .filter(({ pid }) => pid !== process.pid)
}

/** The process group the test runner is in, which a kill must spare. */
const ownGroup = () =>
  Number(
    execFileSync("ps", ["-o", "pgid=", "-p", String(process.pid)], {
      encoding: "utf8",
    }).trim()
  )

/**
 * Removes [root] once nothing runs on it: kills every process whose command line names a path in
 * it, with the group it leads (the app on its user data; a backend on its data folder, which leads
 * a group of its own with the processes it starts), waits until they are gone, and only then removes
 * the folder, retrying a file a dying process still held. A process outliving the kill fails the
 * test and keeps the folder, rather than having it vanish from under it: the verify engine removes
 * a walk's data folder the same way, once every process its holder noted is gone.
 */
export async function release(root: string): Promise<void> {
  const own = ownGroup()
  for (const { pid, group } of processesIn(root))
    try {
      process.kill(group === own ? pid : -group, "SIGKILL")
    } catch {
      // Gone already, as a group's other members are once its leader's group is killed.
    }
  await expect
    .poll(() => processesIn(root), {
      message: `processes still running on ${root}`,
      timeout: 10_000,
    })
    .toEqual([])
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

/**
 * Quits [app] as a user does, given the shell's time to stop its backend and ten seconds more; an
 * app whose close fails, or that hasn't quit by then, is killed with its process group, which
 * Playwright starts it in, with Chromium's helper processes. Whatever it left running on the
 * test's folders goes when `dirs` releases them.
 */
async function quit(app: ElectronApplication): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  try {
    await Promise.race([
      app.close(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("the app didn't quit")),
          SHUTDOWN_GRACE_MS + 10_000
        )
      }),
    ])
  } catch {
    killGroup(app.process().pid)
  } finally {
    clearTimeout(timer)
  }
}

/** Kills the process group [pid] leads, if it still runs. */
function killGroup(pid: number | undefined): void {
  try {
    if (pid) process.kill(-pid, "SIGKILL")
  } catch {
    // Gone already.
  }
}

/**
 * Launches the app, spawning its backend, on [dirs] (the test's own unless given), in [base]
 * (the test runner's environment unless given) with [env] besides.
 */
export type Launch = (options?: {
  dirs?: Dirs
  env?: Record<string, string>
  base?: NodeJS.ProcessEnv
}) => Promise<ElectronApplication>

/**
 * Sends [body] as JSON to the backend's [path] (`/api/...`) with [method] (POST unless given) from
 * the main window of the newest app still running (`app`, or the app `launch` answered last), as
 * the SPA's own calls go: through the app:// handler, which adds the UI token, so the test holds no
 * credential and passes the same Host, Origin and token checks a user's click does (skrymer-ai
 * ADR 0034). Type the body with the frontend's generated client types. It answers
 * the response's JSON, if any, and fails the test on any status but 2xx.
 */
export type Seed = <T = unknown>(
  path: string,
  body?: unknown,
  method?: string
) => Promise<T>

/**
 * The end-to-end tests' fixtures (https://playwright.dev/docs/test-fixtures), each set up only for
 * a test that asks for it, and torn down after the test, passed or failed, dependents first:
 * - `dirs`, a fresh data folder, log folder and user data in a temp folder of the test's own,
 *   released: removed with everything in it, once nothing runs on it;
 * - `running`, the apps `launch` launched that still run, oldest first;
 * - `launch`, which launches the app through `launchSpec` on them, and quits every app it launched
 *   that still runs, newest first;
 * - `app`, the app launched once, as most tests want it;
 * - `seed`, which creates the data a test needs through the app's own REST API from the main
 *   window: never a test-only IPC channel, the API key or a prepared data file (skrymer-ai ADR 0045).
 */
export const test = base.extend<{
  dirs: Dirs
  running: Set<ElectronApplication>
  launch: Launch
  app: ElectronApplication
  seed: Seed
}>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads a fixture's dependencies from its destructured first argument.
  dirs: async ({}, use) => {
    const root = mkdtempSync(join(tmpdir(), "desktop-e2e-"))
    await use(dirsIn(root))
    await release(root)
  },
  // eslint-disable-next-line no-empty-pattern -- as above
  running: async ({}, use) => {
    await use(new Set())
  },
  launch: async ({ dirs, running }, use) => {
    await use(
      async ({ dirs: own = dirs, env = {}, base = process.env } = {}) => {
        const { executable, args, env: needs } = await command(own)
        const app = await electron.launch({
          executablePath: executable,
          args,
          env: Object.fromEntries(
            Object.entries({ ...base, ...needs, ...env }).filter(
              (entry): entry is [string, string] => entry[1] !== undefined
            )
          ),
        })
        running.add(app)
        // A crashed app is gone once its process exits, though the helpers it leaves keep its
        // connection, so "close" may never come.
        app.once("close", () => running.delete(app))
        app.process().once("exit", () => running.delete(app))
        return app
      }
    )
    for (const app of [...running].reverse()) await quit(app)
  },
  app: async ({ launch }, use) => {
    await use(await launch())
  },
  seed: async ({ running }, use) => {
    await use(async (path, body, method = "POST") => {
      const app = [...running].at(-1)
      if (!app)
        throw new Error(
          "seed needs a running app: ask for `app` beside it, or `launch` one first"
        )
      return (await mainWindow(app)).evaluate(
        async ({ path, body, method }) => {
          const response = await fetch(path, {
            method,
            headers:
              body === undefined ? {} : { "Content-Type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
          })
          const text = await response.text()
          if (!response.ok)
            throw new Error(
              `${method} ${path} answered ${response.status}: ${text}`
            )
          return text ? JSON.parse(text) : undefined
        },
        { path, body, method }
      )
    })
  },
})

export { expect }
