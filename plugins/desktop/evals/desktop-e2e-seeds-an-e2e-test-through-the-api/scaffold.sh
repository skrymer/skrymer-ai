#!/usr/bin/env bash
# Initech's desktop app, as the desktop pack scaffolds it on SQLite: the Electron shell's e2e tests and
# launch in desktop/, its files as the pack writes them; a notes module in the Spring Boot backend in
# backend/, with its REST endpoint and migration; and the SPA in frontend/, its generated client types
# and the notes page the main window shows. Nothing is installed.
set -euo pipefail
mkdir -p desktop/e2e/support desktop/scripts desktop/src/main frontend/src/api/generated frontend/src/features/notes \
  backend/src/main/kotlin/com/initech/desk/notes/api backend/src/main/kotlin/com/initech/desk/notes/service \
  backend/src/main/kotlin/com/initech/desk/notes/domain backend/src/main/resources/db/migration
cat > desktop/package.json <<'SCAFFOLD_EOF'
{
  "name": "desk-desktop",
  "productName": "desk",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "out/main/index.js",
  "scripts": {
    "build": "electron-vite build",
    "typecheck": "tsc --noEmit",
    "lint": "eslint .",
    "test": "vitest run",
    "test:e2e": "node scripts/e2e.ts"
  }
}
SCAFFOLD_EOF
cat > desktop/e2e.config.ts <<'SCAFFOLD_EOF'
import { defineConfig } from "@playwright/test"

// The built app, driven through Electron (https://playwright.dev/docs/api/class-electron). Not named
// playwright.config.ts, so the web-e2e pack never takes desktop/ for a browser app.
export default defineConfig({
  testDir: "./e2e",
  // The backend starts on the JVM inside each test.
  timeout: 180_000,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["html", { open: "never" }], ["list"]] : "list",
  use: { trace: "retain-on-failure" },
})
SCAFFOLD_EOF
cat > desktop/e2e/support/app.ts <<'SCAFFOLD_EOF'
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
SCAFFOLD_EOF
cat > desktop/e2e/app.spec.ts <<'SCAFFOLD_EOF'
import type { ElectronApplication, Page } from "@playwright/test"
import { execFileSync, spawn, spawnSync } from "node:child_process"
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { request } from "node:http"
import { connect, createServer, type Socket } from "node:net"
import { join } from "node:path"
import { BACKEND_PORT } from "../src/main/port.ts"
import { SHUTDOWN_GRACE_MS } from "../src/main/backend.ts"
import { bootJarIn } from "../src/main/settings.ts"
import { mainWindowSize } from "../src/main/windows.ts"
import {
  command,
  dirsIn,
  expect,
  mainWindow,
  release,
  root,
  subject,
  test,
  windowAt,
} from "./support/app.ts"
import {
  generatedKey,
  INITIALIZE,
  MCP_URL,
  mcp,
  mcpHeaders,
  openedSession,
} from "./support/mcp.ts"

/**
 * The tests that need a loopback port something else holds: `heldPort`, a server's, listening for
 * the test and closed after it, passed or failed.
 */
const withHeldPort = test.extend<{ heldPort: number }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads a fixture's dependencies from its destructured first argument.
  heldPort: async ({}, use) => {
    // What a window sends it is read, so its connection ends with the app, and closing the server can't hang.
    const holder = createServer((socket) =>
      socket.on("error", () => {}).resume()
    )
    await new Promise<void>((resolve) => holder.listen(0, "127.0.0.1", resolve))
    await use((holder.address() as { port: number }).port)
    await new Promise((resolve) => holder.close(resolve))
  },
})

/**
 * The tests that need a loopback port an outgoing connection holds, with nothing listening on it:
 * `connection`, its port and how the other end ends it, ended after the test, passed or failed.
 */
const withConnection = test.extend<{
  connection: { port: number; end: () => void }
}>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads a fixture's dependencies from its destructured first argument.
  connection: async ({}, use) => {
    const server = createServer()
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const accepted = new Promise<Socket>((resolve) =>
      server.once("connection", resolve)
    )
    const { port } = server.address() as { port: number }
    const client = connect(port, "127.0.0.1")
    const peer = await accepted
    await use({ port: client.localPort!, end: () => peer.end() })
    peer.end()
    await new Promise((resolve) => server.close(resolve))
  },
})

/** A loopback port free a moment ago. */
async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as { port: number }
  await new Promise((resolve) => server.close(resolve))
  return port
}

/** The pid of the JVM running the backend on [dataDir], if any. */
function backendPid(dataDir: string): number | undefined {
  const line = execFileSync("ps", ["-ax", "-o", "pid=,command="], {
    encoding: "utf8",
  })
    .split("\n")
    .find(
      (row) => row.includes("java") && row.includes(`--app.data-dir=${dataDir}`)
    )
  return line ? Number(line.trim().split(/\s+/)[0]) : undefined
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const onlyPackaged = (why: string) =>
  test.skip(!subject.packaged || process.platform !== "linux", why)

/** The packaged app's resources, in a test only a packaged app runs. */
function resources(): string {
  if (!subject.packaged) throw new Error("the app under test isn't packaged")
  return subject.resources
}

/**
 * A copy of the backend's folder in [dir], to make go missing without touching the app: the
 * packaged app's extracted jar with its libraries, less the cache, which a named jar runs without;
 * or the boot jar, unpackaged.
 */
function backendCopy(dir: string): string {
  const copy = join(dir, "backend")
  if (subject.packaged)
    cpSync(join(subject.resources, "backend"), copy, {
      recursive: true,
      filter: (path) => !path.endsWith("app.aot"),
    })
  else {
    const libs = join(root, "..", "backend", "build", "libs")
    mkdirSync(copy)
    copyFileSync(
      join(libs, bootJarIn(readdirSync(libs))!),
      join(copy, "app.jar")
    )
  }
  return copy
}

/**
 * Every Content Security Policy violation any window of [app] reports from now on, as Chromium logs it
 * to the console: a <style> element or style attribute the shell's CSP blocks, say (skrymer-ai ADR 0041).
 */
function cspViolations(app: ElectronApplication): string[] {
  const seen: string[] = []
  const watch = (page: Page) =>
    page.on("console", (message) => {
      if (/Content Security Policy/i.test(message.text()))
        seen.push(`${page.url()}: ${message.text()}`)
    })
  app.windows().forEach(watch)
  app.on("window", watch)
  return seen
}

/**
 * What the SPA's page in [page] does with two injected style elements, as Radix and other libraries
 * inject one: the page's nonce, and whether the element carrying it applied and the bare one did.
 */
const injectedStyles = (page: Page) =>
  page.evaluate(() => {
    const nonce =
      document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')
        ?.nonce ?? ""
    const inject = (rule: string, withNonce: boolean) => {
      const style = document.createElement("style")
      if (withNonce) style.setAttribute("nonce", nonce)
      style.textContent = rule
      document.head.append(style)
    }
    inject("#root { --with-nonce: applied }", true)
    inject("#root { --bare: applied }", false)
    const root = getComputedStyle(document.getElementById("root")!)
    return {
      nonce,
      withNonce: root.getPropertyValue("--with-nonce").trim(),
      bare: root.getPropertyValue("--bare").trim(),
    }
  })

/** The failure window, once it shows. */
const failureWindow = (app: ElectronApplication) =>
  windowAt(app, "app://failure/")

/** Closes the window of [app] at [prefix], as its close button does, and waits for the app to exit. */
async function closeAndExit(app: ElectronApplication, prefix: string) {
  const electron = app.process()
  // The app may be gone before it answers: whether it exits is what counts.
  await app
    .evaluate(
      ({ BrowserWindow }, prefix) =>
        BrowserWindow.getAllWindows()
          .find((window) => window.webContents.getURL().startsWith(prefix))
          ?.close(),
      prefix
    )
    .catch(() => {})
  await expect
    .poll(() => electron.exitCode ?? electron.signalCode, {
      message: `the app to exit once its window at ${prefix} closed`,
      timeout: SHUTDOWN_GRACE_MS + 10_000,
    })
    .not.toBeNull()
}

/** Opens Settings ▸ API key… in [app], and answers its window. */
async function openApiKeyWindow(app: ElectronApplication): Promise<Page> {
  await app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()?.getMenuItemById("api-key")?.click()
  )
  return windowAt(app, "app://api-key/")
}

/** The backend's health, as the renderer of [page] gets it through /api. */
const health = (page: Page) =>
  page.evaluate(() =>
    fetch("/api/actuator/health").then((response) => response.json())
  )

test("the app starts its backend behind a splash, talks to it through app://, and stops it on quit", async ({
  dirs,
  app,
}) => {
  // Given a data folder of its own, and the app launched
  const violations = cspViolations(app)

  // When the first window shows, and then the main one
  const splash = await app.firstWindow()
  const firstUrl = splash.url()
  const page = await mainWindow(app)

  // Then the splash came first, and the SPA renders from app:// into its root (what the screen shows is the app's own, which its features' specs cover)
  expect(firstUrl).toMatch(/^data:text\/html/)
  await expect(page.locator("#root")).not.toBeEmpty()
  // And nothing the windows did on the way violated the shell's Content Security Policy
  expect(violations).toEqual([])

  // When the renderer calls the backend's health check through /api, and reads window.desktop
  const answer = await health(page)
  const desktop = await page.evaluate(
    () => (window as unknown as { desktop?: { version: string } }).desktop
  )
  const userData = await app.evaluate(({ app }) => app.getPath("userData"))

  // Then the backend answers UP, the preload gave the version, Electron keeps its user data in the test's folder, the data is in the data folder, and the backend logs to its file
  expect(answer.status).toBe("UP")
  expect(desktop?.version).toMatch(/^\d+\.\d+\.\d+/)
  expect(userData).toBe(dirs.userDataDir)
  expect(existsSync(join(dirs.dataDir, "app.db"))).toBe(true)
  expect(readFileSync(join(dirs.logDir, "backend.log"), "utf8")).toMatch(
    /Started \w+ in/
  )
  const pid = backendPid(dirs.dataDir)
  expect(pid).toBeDefined()

  // When a style element carrying the page's nonce is injected, as Radix injects its own, and a bare one, then again after a reload
  const loaded = await injectedStyles(page)
  await page.reload()
  await expect(page.locator("#root")).not.toBeEmpty()
  const reloaded = await injectedStyles(page)

  // Then each load names a fresh nonce, the element carrying it applies, and the bare one is blocked by the page's style-src, one violation each
  expect(loaded.nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/)
  expect(reloaded.nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/)
  expect(reloaded.nonce).not.toBe(loaded.nonce)
  expect(
    [loaded, reloaded].map(({ withNonce, bare }) => [withNonce, bare])
  ).toEqual([
    ["applied", ""],
    ["applied", ""],
  ])
  await expect.poll(() => violations.length).toBeGreaterThanOrEqual(2)
  expect(violations).toHaveLength(2)
  for (const violation of violations)
    expect(violation).toMatch(/style-src 'self' 'nonce-/)

  // When the app is launched a second time, as the same user
  const again = await command(dirs)
  const second = spawn(again.executable, again.args, {
    env: { ...process.env, ...again.env },
    stdio: "ignore",
  })
  const code = await new Promise((resolve) => second.once("exit", resolve))

  // Then the second exits at once, the first focuses its window, and one backend still runs
  expect(code).toBe(0)
  await expect
    .poll(() => readFileSync(join(dirs.logDir, "desktop.log"), "utf8"))
    .toContain("A second launch focused the running window")
  expect(backendPid(dirs.dataDir)).toBe(pid)

  // When the app quits
  await app.close()

  // Then no Java process is left running
  await expect.poll(() => alive(pid!), { timeout: 20_000 }).toBe(false)
})

withHeldPort(
  "a port something else holds shows the failure window naming it, and Quit exits with no Java started",
  async ({ dirs, launch, heldPort: port }) => {
    // Given a server holding a loopback port, and the app set to that port
    const app = await launch({ env: { DESKTOP_BACKEND_PORT: String(port) } })

    // When the failure window shows
    const page = await failureWindow(app)

    // Then it names the port, and how to change it
    await expect(page.locator("#reason")).toContainText(
      `Port ${port} on 127.0.0.1 is taken`
    )
    await expect(page.locator("#hint")).toContainText("DESKTOP_BACKEND_PORT")

    // When Quit is clicked
    const closed = app.waitForEvent("close")
    await page.getByRole("button", { name: "Quit" }).click()
    await closed

    // Then the app has exited, and no backend was ever started
    expect(backendPid(dirs.dataDir)).toBeUndefined()
  }
)

for (const withKeys of [false, true])
  withHeldPort(
    `closing the failure window quits the app, with the API key window ${withKeys ? "open too" : "not open"}`,
    async ({ launch, heldPort: port }) => {
      // Given the failure window of an app whose port something else holds, and the API key window beside it or not
      const app = await launch({ env: { DESKTOP_BACKEND_PORT: String(port) } })
      await failureWindow(app)
      if (withKeys) await openApiKeyWindow(app)

      // When the user closes the failure window
      // Then the app exits
      await closeAndExit(app, "app://failure/")
    }
  )

withConnection(
  "a port an outgoing connection holds is waited for behind the splash, and the app starts once it ends",
  async ({ dirs, launch, connection: { port, end } }) => {
    // Given a connection holding a loopback port, and the app set to that port, waiting for it behind its splash
    const app = await launch({ env: { DESKTOP_BACKEND_PORT: String(port) } })
    const log = join(dirs.logDir, "desktop.log")
    await expect
      .poll(() => (existsSync(log) ? readFileSync(log, "utf8") : ""))
      .toContain(`Waiting for port ${port}`)
    await windowAt(app, "data:")

    // When the connection ends within the wait
    end()

    // Then the main window opens, its backend healthy
    await mainWindow(app)
  }
)

withConnection(
  "a port an outgoing connection keeps shows the failure window saying so, and Restart starts the app once it ends",
  async ({ launch, connection: { port, end } }) => {
    // Given a connection holding a loopback port, and the app set to that port
    const app = await launch({ env: { DESKTOP_BACKEND_PORT: String(port) } })

    // When the wait for it is over
    const page = await failureWindow(app)

    // Then it names the connection and the port, and no program to stop
    await expect(page.locator("#reason")).toContainText(
      `connection on this machine holds port ${port} on 127.0.0.1`
    )
    await expect(page.locator("#hint")).not.toContainText("Stop the program")

    // When the connection ends, and Restart is clicked
    end()
    await page.getByRole("button", { name: "Restart" }).click()

    // Then the main window opens
    await mainWindow(app)
  }
)

test("the main window opens at 1280 × 800, or what the screen has of it, and can't be made narrower than the layout supports", async ({
  app,
}) => {
  // Given the main window of a fresh app
  await mainWindow(app)

  // When its size is read as it opened, and again once it is made as small as it goes
  const { opened, narrowed, screen } = await app.evaluate(
    ({ BrowserWindow, screen }) => {
      const main = BrowserWindow.getAllWindows().find((window) =>
        window.webContents.getURL().startsWith("app://app/")
      )!
      const [width, height] = main.getSize() as [number, number]
      main.setSize(200, height)
      return {
        opened: { width, height },
        narrowed: main.getSize()[0]!,
        screen: screen.getPrimaryDisplay().workArea,
      }
    }
  )

  // Then each is what the screen allows, within the pixel a window manager rounds
  const size = mainWindowSize(screen)
  expect(Math.abs(opened.width - size.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(opened.height - size.height)).toBeLessThanOrEqual(1)
  expect(Math.abs(narrowed - size.minWidth)).toBeLessThanOrEqual(1)
})

test("seed answers what the API answers from the newest app the test launched, with environment of its own, and fails on a refusal", async ({
  dirs,
  launch,
  seed,
}) => {
  // Given the app launched by the test itself, its backend on a port the test chose
  const port = await freePort()
  await launch({ env: { DESKTOP_BACKEND_PORT: String(port) } })

  // When a call the UI token may make is sent through seed: the health check, which every app keeps
  const answer = await seed<{ status: string }>(
    "/api/actuator/health",
    undefined,
    "GET"
  )

  // Then the backend on that port answers it, with no credential in the test
  expect(answer.status).toBe("UP")
  const pid = String(backendPid(dirs.dataDir))
  expect(
    execFileSync("ps", ["-o", "args=", "-p", pid], { encoding: "utf8" })
  ).toContain(`--server.port=${port}`)
  // And a call the UI token may not make fails the seed, naming the status
  await expect(seed("/api/auth/api-key")).rejects.toThrow(
    /POST \/api\/auth\/api-key answered 403/
  )
})

test("a picked file reaches the backend, an empty one too, and one the shell can't read is answered 502 with why", async ({
  dirs,
  app,
}) => {
  // Given files a person picks, one empty and one deleted once picked, in an input beside the app's own page
  const page = await mainWindow(app)
  const input = await page.evaluateHandle(() => {
    const input = document.createElement("input")
    input.type = "file"
    document.body.append(input)
    return input
  })
  const upload = async (name: string, content: string, gone = false) => {
    const file = join(dirs.root, name)
    writeFileSync(file, content)
    await input.asElement()!.setInputFiles(file)
    if (gone) unlinkSync(file)
    return input.evaluate(async (input) => {
      const form = new FormData()
      form.append("file", input.files![0]!)
      const response = await fetch("/api/actuator/health", {
        method: "POST",
        body: form,
      })
      return { status: response.status, text: await response.text() }
    })
  }

  // When each is posted as a form to an endpoint every app keeps, which takes no POST
  const empty = await upload("empty.csv", "")
  const unreadable = await upload("gone.csv", "a,b", true)

  // Then the empty one gets the backend's own refusal
  expect(empty.status).toBe(405)
  // And the unreadable one gets the shell's 502 with the reason, never a failed fetch
  expect(unreadable.status).toBe(502)
  expect(JSON.parse(unreadable.text)).toMatchObject({
    status: 502,
    detail: expect.stringMatching(/couldn't pass the request.*: \S/),
  })
})

test("an app that crashes leaves no backend running once its folders are released, and they go", async ({
  dirs,
  launch,
}) => {
  // Given the app running on folders inside the test's own, its backend up
  const crashed = dirsIn(join(dirs.root, "crashed"))
  const app = await launch({ dirs: crashed })
  await mainWindow(app)
  const pid = backendPid(crashed.dataDir)!

  // When Electron's main process is killed, as a crash does
  const electron = app.process()
  const exited = new Promise((resolve) => electron.once("exit", resolve))
  electron.kill("SIGKILL")
  await exited

  // Then its backend still runs on the folders
  expect(alive(pid)).toBe(true)

  // When the folders are released, as the dirs fixture does after every test
  await release(crashed.root)

  // Then the backend is gone, and the folders with it
  await expect.poll(() => alive(pid), { timeout: 5_000 }).toBe(false)
  expect(existsSync(crashed.root)).toBe(false)
})

test("quitting while the backend starts stops it quietly, with no failure", async ({
  dirs,
  app,
}) => {
  // Given the app launched, its backend spawned but not yet healthy
  let pid: number | undefined
  await expect
    .poll(() => (pid = backendPid(dirs.dataDir)), {
      timeout: 30_000,
      intervals: [20],
    })
    .toBeDefined()

  // When the app quits
  await app.close()

  // Then the backend is stopped, and the shell logged no failure
  await expect.poll(() => alive(pid!), { timeout: 20_000 }).toBe(false)
  const said = join(dirs.logDir, "desktop.log")
  expect(existsSync(said) ? readFileSync(said, "utf8") : "").not.toContain(
    "Failed"
  )
})

test("closing the splash while the backend starts quits the app and stops the backend, with no failure", async ({
  dirs,
  app,
}) => {
  // Given the app launched, its backend spawned but not yet healthy, behind the splash
  let pid: number | undefined
  await expect
    .poll(() => (pid = backendPid(dirs.dataDir)), {
      timeout: 30_000,
      intervals: [20],
    })
    .toBeDefined()

  // When the user closes the splash
  await closeAndExit(app, "data:")

  // Then the backend is stopped, and the shell logged no failure
  await expect.poll(() => alive(pid!), { timeout: 20_000 }).toBe(false)
  const said = join(dirs.logDir, "desktop.log")
  expect(existsSync(said) ? readFileSync(said, "utf8") : "").not.toContain(
    "Failed"
  )
})

test("a backend that crashes shows the failure window with its log, and Restart brings it back", async ({
  dirs,
  launch,
}) => {
  // Given the app running on a copy of its backend, healthy
  const backend = backendCopy(dirs.root)
  const aside = join(dirs.root, "backend.aside")
  const app = await launch({
    env: { DESKTOP_BACKEND_JAR: join(backend, "app.jar") },
  })
  await mainWindow(app)
  const crashed = backendPid(dirs.dataDir)!

  // When the backend is killed
  process.kill(crashed, "SIGKILL")
  const page = await failureWindow(app)

  // Then the failure window says it stopped, with its last log lines and the log's path
  await expect(page.locator("#reason")).toContainText(
    "The backend stopped unexpectedly"
  )
  await expect(page.locator("pre")).toContainText("Started")
  await expect(page.locator("#log-path")).toHaveText(
    join(dirs.logDir, "backend.log")
  )

  // When the backend's folder goes missing, and Restart is clicked
  renameSync(backend, aside)
  const gone = page.waitForEvent("close")
  await page.getByRole("button", { name: "Restart" }).click()
  await gone
  const missing = await failureWindow(app)

  // Then the failure names the missing jar and the variable that named it, and shows none of the crashed launch's log lines
  await expect(missing.locator("#reason")).toContainText(
    /no backend jar at .*: DESKTOP_BACKEND_JAR names no file/i
  )
  await expect(missing.locator("main")).not.toContainText("Started")

  // When the backend is back, and Restart is clicked
  renameSync(aside, backend)
  await missing.getByRole("button", { name: "Restart" }).click()
  const again = await mainWindow(app)

  // Then a new backend answers UP through the main window
  expect((await health(again)).status).toBe("UP")
  const pid = backendPid(dirs.dataDir)
  expect(pid).not.toBe(crashed)

  // When the user closes the main window, no other open
  await closeAndExit(app, "app://app/")

  // Then the app has quit, and no Java process is left
  await expect.poll(() => alive(pid!), { timeout: 20_000 }).toBe(false)
})

/** The backend's health on its loopback port, as a script outside the app calls it. */
const HEALTH_URL = `http://127.0.0.1:${process.env.DESKTOP_BACKEND_PORT ?? BACKEND_PORT}/api/actuator/health`

/** The status a script gets asking health with [key], or with none. */
const scriptStatus = async (key?: string) =>
  (
    await fetch(HEALTH_URL, {
      headers: key ? { Authorization: `Bearer ${key}` } : {},
    })
  ).status

/**
 * The status health answers a request with [key] that names [host] as its Host, as a page whose
 * own name a DNS rebinding pointed at the loopback address sends it. fetch won't set Host, so it
 * goes through node:http.
 */
const statusForHost = (host: string, key: string) =>
  new Promise<number>((resolve, reject) =>
    request(
      HEALTH_URL,
      { headers: { Host: host, Authorization: `Bearer ${key}` } },
      (response) => {
        response.resume()
        resolve(response.statusCode ?? 0)
      }
    )
      .on("error", reject)
      .end()
  )

/** The status the API key's endpoint answers a GET with [token], as a process holding it would ask. */
const keyEndpointStatus = async (token: string) =>
  (
    await fetch(
      HEALTH_URL.replace("/api/actuator/health", "/api/auth/api-key"),
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    )
  ).status

/** The variable [name] in process [pid]'s environment, read from /proc, Linux's. */
const environOf = (pid: number, name: string) =>
  readFileSync(`/proc/${pid}/environ`, "utf8")
    .split("\0")
    .find((line) => line.startsWith(`${name}=`))
    ?.slice(name.length + 1)

test("Settings ▸ API key… shows a key once, scripts call the API with it alone, regenerating it after a warning retires the old one, and it closes with the app", async ({
  dirs,
  launch,
}) => {
  // Given the app running, healthy, with no API key yet, launched from a terminal whose environment has the dev profile active
  const app = await launch({ env: { SPRING_PROFILES_ACTIVE: "dev" } })
  const violations = cspViolations(app)
  const page = await mainWindow(app)
  expect((await health(page)).status).toBe("UP")
  const pid = backendPid(dirs.dataDir)!

  // When a script calls the API with no key, or with the dev profile's public UI token
  // Then it is refused
  expect(await scriptStatus()).toBe(401)
  expect(await scriptStatus("dev-ui-token-not-a-secret")).toBe(401)
  if (process.platform === "linux") {
    // And the backend got the launch's two tokens in its environment, never on its command line, and no SPRING_ variable
    const ui = environOf(pid, "APP_LOCALAPI_UITOKEN")
    const shell = environOf(pid, "APP_LOCALAPI_SHELLTOKEN")
    expect(ui).toMatch(/^[0-9a-f]{64}$/)
    expect(shell).toMatch(/^[0-9a-f]{64}$/)
    expect(shell).not.toBe(ui)
    const cmdline = readFileSync(`/proc/${pid}/cmdline`, "utf8")
    expect(cmdline).not.toContain(ui!)
    expect(cmdline).not.toContain(shell!)
    expect(environOf(pid, "SPRING_PROFILES_ACTIVE")).toBeUndefined()
    // And the UI's token, which the renderer's calls carry, can't reach the key's endpoints, while the shell's own can
    expect(await keyEndpointStatus(ui!)).toBe(403)
    expect(await keyEndpointStatus(shell!)).toBe(200)
  }

  // When Settings ▸ API key… is chosen, and Generate clicked once the window knows there's no key
  const keys = await openApiKeyWindow(app)
  await expect(keys.locator("#status")).toContainText("no API key")
  await keys.getByRole("button", { name: "Generate" }).click()
  await expect(keys.locator("#key")).toHaveText(/^api_[\w-]{43}$/)
  const key = (await keys.locator("#key").textContent())!

  // Then a script with the key is answered, one without it refused, and one naming a foreign Host refused as misdirected, key or not
  expect(await scriptStatus(key)).toBe(200)
  expect(await scriptStatus()).toBe(401)
  expect(await statusForHost("attacker.example", key)).toBe(421)
  // And Copy puts the key on the clipboard
  await keys.getByRole("button", { name: "Copy" }).click()
  await expect
    .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
    .toBe(key)
  // And the app's own renderer can't reach the key's endpoints
  const minted = await page.evaluate(() =>
    fetch("/api/auth/api-key", { method: "POST" }).then(
      (response) => response.status
    )
  )
  expect(minted).toBe(403)

  // When Regenerate is clicked
  await keys.getByRole("button", { name: "Regenerate" }).click()

  // Then it first warns that scripts using the key will stop working, and the key still works
  await expect(keys.locator("#warning")).toBeVisible()
  await expect(keys.locator("#warning")).toContainText("stop working")
  expect(await scriptStatus(key)).toBe(200)

  // When the regenerate is confirmed
  await keys.getByRole("button", { name: "Confirm regenerate" }).click()
  await expect(keys.locator("#key")).not.toHaveText(key)
  const regenerated = (await keys.locator("#key").textContent())!

  // Then the old key is refused, and the new one answered
  expect(await scriptStatus(key)).toBe(401)
  expect(await scriptStatus(regenerated)).toBe(200)
  // And neither window violated the shell's Content Security Policy on the way
  expect(violations).toEqual([])

  // When the main window is closed, the API key window still open
  // Then the API key window closes with it, and the app quits
  await closeAndExit(app, "app://app/")
  // And no Java process is left once the app quits
  await expect.poll(() => alive(pid), { timeout: 20_000 }).toBe(false)
})

test("an agent with the API key opens an MCP session and lists the app's tools, one without the key is refused, and its open stream doesn't hold up quitting", async ({
  dirs,
  app,
}) => {
  // Given the app running, healthy, and an API key generated in Settings ▸ API key…
  const page = await mainWindow(app)
  expect((await health(page)).status).toBe("UP")
  const pid = backendPid(dirs.dataDir)
  const key = await generatedKey(app)

  // When an agent connects to /mcp with the key, as `claude mcp add --transport http` sets it up, and lists the tools in its session
  const session = await openedSession(key)
  const listed = await mcp({ id: 2, method: "tools/list" }, key, session)

  // Then the session opened at a revision the server names, and the tools are listed (which tools is the app's own, which its features' specs cover)
  expect(listed.status).toBe(200)
  expect(Array.isArray(listed.answer.result.tools)).toBe(true)

  // And an agent without the key is refused
  expect((await mcp(INITIALIZE)).status).toBe(401)

  // When the agent holds its stream for the server's messages open, as Claude Code does, and the app quits
  const stream = fetch(MCP_URL, {
    headers: { Accept: "text/event-stream", ...mcpHeaders(key, session) },
  }).then(async (response) => {
    await response.text()
    return response.status
  })
  // A round trip after it, so the stream is open on the server before the quit.
  expect((await mcp({ id: 4, method: "ping" }, key, session)).status).toBe(200)
  const quitting = Date.now()
  await app.close()

  // Then the app quits in seconds, not the backend's 20s shutdown phase, the server having ended the stream
  expect(Date.now() - quitting).toBeLessThan(10_000)
  expect(await stream).toBe(200)
  // And no Java process is left once the app quits
  await expect.poll(() => alive(pid!), { timeout: 20_000 }).toBe(false)
})

/** What a backup of the app's database is: its file's extension, and the bytes the file starts with. */
const BACKUP = { extension: "db", magic: "SQLite format 3\0" }

/**
 * Stubs the native dialogs in [app]'s main process: the save and open dialogs answer [file], each
 * message box [response] (0 being Restore on the confirmation), and the boxes' options are recorded
 * in the main process's `boxes`, where [boxes] reads them.
 */
const stubDialogs = (
  app: ElectronApplication,
  file: string,
  response: number
) =>
  app.evaluate(
    ({ dialog }, { file, response }) => {
      const record = globalThis as {
        boxes?: { message: string; detail?: string }[]
      }
      record.boxes ??= []
      Object.assign(dialog, {
        showSaveDialog: async () => ({ canceled: false, filePath: file }),
        showOpenDialog: async () => ({ canceled: false, filePaths: [file] }),
        showMessageBox: async (...args: unknown[]) => {
          record.boxes!.push(
            args.at(-1) as { message: string; detail?: string }
          )
          return { response, checkboxChecked: false }
        },
      })
    },
    { file, response }
  )

/** The messages of the boxes [app] has shown since its dialogs were stubbed. */
const boxes = (app: ElectronApplication) =>
  app.evaluate(() =>
    ((globalThis as { boxes?: { message: string }[] }).boxes ?? []).map(
      ({ message }) => message
    )
  )

/** The detail of the box [app] showed last since its dialogs were stubbed. */
const lastDetail = (app: ElectronApplication) =>
  app.evaluate(
    () =>
      (globalThis as { boxes?: { detail?: string }[] }).boxes?.at(-1)?.detail
  )

/** Clicks the File menu's item [id] in [app]. */
const choose = (app: ElectronApplication, id: string) =>
  app.evaluate(
    ({ Menu }, id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.click(),
    id
  )

test("File ▸ Back up… saves the data, and File ▸ Restore… brings it back on a fresh data folder once confirmed, the old key with it, keeping a safety copy", async ({
  dirs,
  launch,
}) => {
  // Given the app running on a data folder of its own, with an API key generated
  const backup = join(dirs.root, `backup.${BACKUP.extension}`)
  const first = await launch()
  await mainWindow(first)
  await choose(first, "api-key")
  const keys = await windowAt(first, "app://api-key/")
  await expect(keys.locator("#status")).toContainText("no API key")
  await keys.getByRole("button", { name: "Generate" }).click()
  await expect(keys.locator("#key")).toHaveText(/^api_[\w-]{43}$/)
  const key = (await keys.locator("#key").textContent())!

  // When File ▸ Back up… is chosen, the save dialog answering a name without an extension, as GTK's leaves it
  await stubDialogs(first, join(dirs.root, "backup"), 0)
  await choose(first, "back-up")

  // Then the backup is saved there with the database's extension, a backup of its kind, and the app says so
  await expect
    .poll(() => boxes(first), { timeout: 30_000 })
    .toEqual(["Backed up"])
  expect(
    readFileSync(backup).subarray(0, BACKUP.magic.length).toString("latin1")
  ).toBe(BACKUP.magic)
  await first.close()

  // Given the app relaunched on a fresh data folder, where the old key is refused
  const second = dirsIn(join(dirs.root, "second"))
  const app = await launch({ dirs: second })
  const page = await mainWindow(app)
  expect(await scriptStatus(key)).toBe(401)
  // And the renderer can't reach backup, restore or the restore's limit itself
  const reached = await page.evaluate(() =>
    Promise.all(
      [
        ["GET", "/api/backup"],
        ["PUT", "/api/backup"],
        ["GET", "/api/backup/limits"],
      ].map(([method, path]) =>
        fetch(path!, { method }).then((response) => response.status)
      )
    )
  )
  expect(reached).toEqual([403, 403, 403])

  // When File ▸ Restore… is chosen on the backup, and the confirmation cancelled
  await stubDialogs(app, backup, 1)
  await choose(app, "restore")

  // Then it asked, and nothing was restored
  await expect
    .poll(() => boxes(app))
    .toEqual(["Replace all of the app's data with this backup?"])
  expect(await scriptStatus(key)).toBe(401)
  expect(existsSync(join(second.dataDir, "backups"))).toBe(false)

  // When it is chosen again, and confirmed
  await stubDialogs(app, backup, 0)
  const reloaded = page.waitForEvent("load", { timeout: 60_000 })
  await choose(app, "restore")

  // Then the app reloads on the restored data, healthy, says it restored, and the old key works again
  await reloaded
  await expect
    .poll(() => boxes(app), { timeout: 60_000 })
    .toEqual([
      "Replace all of the app's data with this backup?",
      "Replace all of the app's data with this backup?",
      "Restored",
    ])
  expect((await health(page)).status).toBe("UP")
  expect(await scriptStatus(key)).toBe(200)
  // And the fresh folder's data from before the restore was saved first, where the app says
  const [copy] = readdirSync(join(second.dataDir, "backups"))
  expect(copy).toMatch(/^before-restore-[\d-]+\.db$/)
  expect(await lastDetail(app)).toContain(
    `saved as ${join(second.dataDir, "backups", copy!)}.`
  )
})

/** What Electron needs of the environment to show a window, the backend's port where a run sets one, and nothing else. */
const DISPLAY_ENV = [
  "DISPLAY",
  "XAUTHORITY",
  "WAYLAND_DISPLAY",
  "XDG_RUNTIME_DIR",
  "HOME",
  "DESKTOP_BACKEND_PORT",
]

test("the packaged app runs its backend on the runtime it bundles, with the AOT cache, never on a Java of the machine's", async ({
  dirs,
  launch,
}) => {
  onlyPackaged("the app is packaged for Linux only, and /proc is Linux's")
  // Given a PATH holding only a decoy java, which fails and leaves a mark, and JAVA_HOME naming no folder
  const bin = join(dirs.root, "bin")
  const mark = join(dirs.root, "decoy-ran")
  mkdirSync(bin)
  writeFileSync(join(bin, "java"), `#!/bin/sh\ntouch '${mark}'\nexit 1\n`)
  chmodSync(join(bin, "java"), 0o755)
  const bare = Object.fromEntries(
    DISPLAY_ENV.flatMap((key) =>
      process.env[key] ? [[key, process.env[key]!]] : []
    )
  )
  const app = await launch({
    env: { PATH: bin, JAVA_HOME: join(dirs.root, "no-jdk") },
    base: bare,
  })

  // When the main window shows
  const page = await mainWindow(app)
  const pid = backendPid(dirs.dataDir)

  // Then the backend answers UP, its JVM is the bundled runtime's, it has mapped the AOT cache, and the decoy never ran
  expect((await health(page)).status).toBe("UP")
  expect(pid).toBeDefined()
  expect(readlinkSync(`/proc/${pid}/exe`)).toBe(
    realpathSync(join(resources(), "runtime", "bin", "java"))
  )
  expect(readFileSync(`/proc/${pid}/maps`, "utf8")).toContain(
    realpathSync(join(resources(), "backend", "app.aot"))
  )
  expect(existsSync(mark)).toBe(false)

  // When the app quits
  await app.close()

  // Then no Java process is left
  await expect.poll(() => alive(pid!), { timeout: 20_000 }).toBe(false)
})

test("the bundled runtime formats in the user's language, with the locale data jdeps can't see", () => {
  onlyPackaged("the app is packaged for Linux only")
  // Given the bundled runtime, and a Danish user
  const java = join(resources(), "runtime", "bin", "java")

  // When it reports its locale settings for Danish
  const { stdout, stderr } = spawnSync(
    java,
    [
      "-Duser.language=da",
      "-Duser.country=DK",
      "-XshowSettings:locale",
      "-version",
    ],
    { encoding: "utf8" }
  )
  const settings = stdout + stderr

  // Then it names the locale in Danish, and has Danish among its locales
  expect(settings).toMatch(/default format locale = dansk \(Danmark\)/)
  expect(settings).toMatch(/available locales = [^]*\bda_DK\b/)
})
SCAFFOLD_EOF
cat > desktop/scripts/launch.ts <<'SCAFFOLD_EOF'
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
SCAFFOLD_EOF
cat > desktop/scripts/packaged.ts <<'SCAFFOLD_EOF'
import { spawn } from "node:child_process"
import { once } from "node:events"
import { readFileSync, realpathSync } from "node:fs"
import { setTimeout as sleep } from "node:timers/promises"
import { dirname, join, resolve } from "node:path"

/** Why the app runs unpackaged off Linux, said wherever the packaged app would run. */
export const UNPACKAGED_NOTE =
  "The app is packaged for Linux only: off Linux this runs the unpackaged built app instead, spawning the backend's jar on the JDK in JAVA_HOME or on the PATH, with no bundled runtime or AOT cache."

/** The name in the package.json in [root], which electron-builder names the app's executable for. */
export const packageName = (root = "."): string =>
  (
    JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
      name: string
    }
  ).name

/**
 * Electron's resourcesPath in a packed app in [appOutDir] for [platform]: beside the executable
 * on Linux and Windows, inside the .app named [productFilename] on a Mac
 * (https://www.electron.build/contents#extraresources).
 */
export const resourcesIn = (
  appOutDir: string,
  platform: string,
  productFilename: string
) =>
  platform === "darwin"
    ? join(appOutDir, `${productFilename}.app`, "Contents", "Resources")
    : join(appOutDir, "resources")

/** The resources of the packed app whose executable is [executable]: Contents/Resources from Contents/MacOS on a Mac. */
const resourcesBeside = (executable: string, platform: string) =>
  platform === "darwin"
    ? join(dirname(executable), "..", "Resources")
    : join(dirname(executable), "resources")

/**
 * The app electron-builder's --dir packs for the package [name] on [platform]: its executable,
 * named for the package in lower case (electron-builder's Linux default), and its resources.
 * None off Linux, where the app isn't packaged: it ships for Linux only.
 */
export function packagedApp(name: string, platform: NodeJS.Platform) {
  if (platform !== "linux") return null
  const dir = join("dist", "linux-unpacked")
  return {
    executable: join(dir, name.toLowerCase()),
    resources: resourcesIn(dir, platform, name),
  }
}

/** The app the end-to-end tests drive: a packaged one, or off Linux the unpackaged built app. */
export type AppUnderTest =
  | { packaged: true; executable: string; resources: string }
  | { packaged: false; note: string }

/**
 * The app in [root], the package [name], the end-to-end tests drive on [platform]: DESKTOP_E2E_EXECUTABLE's in [env],
 * such as an installed app's, else the one `pnpm test:e2e` packs into dist/. The executable's
 * links are followed, so its resources are found beside the real file. Off Linux, with none named,
 * it is the unpackaged built app.
 */
export function appUnderTest({
  root,
  name,
  platform,
  env,
  realpath = realpathSync,
}: {
  root: string
  name: string
  platform: NodeJS.Platform
  env: Record<string, string | undefined>
  realpath?: (path: string) => string
}): AppUnderTest {
  const named = env.DESKTOP_E2E_EXECUTABLE
  const app = packagedApp(name, platform)
  if (!named && !app) return { packaged: false, note: UNPACKAGED_NOTE }
  const executable = realpath(resolve(root, named ?? app!.executable))
  return {
    packaged: true,
    executable,
    resources: resourcesBeside(executable, platform),
  }
}

/**
 * The script, with its arguments, that builds the app the end-to-end tests drive: none for
 * DESKTOP_E2E_EXECUTABLE's in [env], already built; packaging on Linux; every part built elsewhere.
 */
export function buildFor(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform
): string[] | null {
  if (env.DESKTOP_E2E_EXECUTABLE) return null
  return platform === "linux"
    ? ["scripts/package.ts", "--dir"]
    : ["scripts/build-all.ts"]
}

/** electron-builder's Arch, by its number, as Node names the architecture (https://www.electron.build/app-builder-lib.Interface.AfterPackContext). */
const ARCHES = ["ia32", "x64", "arm", "arm64", "universal"]

/**
 * Refuses a pack for another platform or architecture than [here]'s: the AOT cache is trained by
 * running the runtime the app ships, so the app is packed where it runs.
 */
export function packedHere(
  pack: { platform: string; arch: number },
  here: { platform: string; arch: string }
) {
  if (pack.platform !== here.platform)
    throw new Error(
      `the AOT cache is trained on the bundled runtime, so a ${pack.platform} app is packaged on ${pack.platform}, not ${here.platform}`
    )
  const arch = ARCHES[pack.arch] ?? String(pack.arch)
  if (arch !== here.arch)
    throw new Error(
      `the AOT cache is trained on the bundled runtime, so ${/^[aeiou]/.test(arch) ? "an" : "a"} ${arch} app is packaged on ${arch}, not ${here.arch}`
    )
}

/** How long a run's process group may take to be gone once it is killed, and how often that is checked. */
const GROUP_GONE_MS = 10_000
const GROUP_POLL_MS = 20

/** What a run in a group of its own ended with. */
export type GroupRun = {
  status: number | null
  signal: NodeJS.Signals | null
  output: string
  timedOut: boolean
}

/**
 * Runs [command] with [args] as the leader of a process group of its own, its output and errors
 * together, and resolves once it has exited and nothing is left in its group: after [timeoutMs] the
 * whole group is killed, and once it has exited, whatever it left in the group is too, so a server it
 * started never outlives it, nor runs on while its data folder is deleted.
 */
export async function runInGroup(
  command: string,
  args: string[],
  timeoutMs: number
): Promise<GroupRun> {
  const child = spawn(command, args, {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  })
  let output = ""
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk: Buffer) => (output += chunk.toString()))
  const closed = once(child, "close")
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    killGroup(child.pid!)
  }, timeoutMs)
  const [status, signal] = (await once(child, "exit")) as [
    number | null,
    NodeJS.Signals | null,
  ]
  clearTimeout(timer)
  killGroup(child.pid!)
  await groupGone(child.pid!)
  await closed
  return { status, signal, output, timedOut }
}

/** SIGKILLs the process group [pid] leads, if anything is left in it. */
function killGroup(pid: number) {
  try {
    process.kill(-pid, "SIGKILL")
  } catch {
    // The group is empty.
  }
}

/** Resolves once nothing is left in the process group [pid] leads, failing if something is after [GROUP_GONE_MS]. */
async function groupGone(pid: number) {
  const deadline = Date.now() + GROUP_GONE_MS
  for (;;) {
    try {
      process.kill(-pid, 0)
    } catch {
      return
    }
    if (Date.now() > deadline)
      throw new Error(
        `process group ${pid} was still running ${GROUP_GONE_MS / 1000}s after it was killed`
      )
    await sleep(GROUP_POLL_MS)
  }
}
SCAFFOLD_EOF
cat > desktop/scripts/sandbox.ts <<'SCAFFOLD_EOF'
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
SCAFFOLD_EOF
cat > desktop/scripts/e2e.ts <<'SCAFFOLD_EOF'
import { spawnSync } from "node:child_process"
import { onDisplay, virtualDisplay } from "./display.ts"
import { buildFor, UNPACKAGED_NOTE } from "./packaged.ts"
import { run } from "./run.ts"

// Chosen first, so a machine with no display to run on stops before anything is built.
const { virtual, note } = onDisplay({
  platform: process.platform,
  env: process.env,
  xvfb: spawnSync("Xvfb", ["-help"]).error === undefined,
})
// The end-to-end tests drive the packaged app, unpacked into dist/ and packed first; or the app
// DESKTOP_E2E_EXECUTABLE names, already built, such as an installed one; or, off Linux, where the
// app isn't packaged yet, the unpackaged built app.
const build = buildFor(process.env, process.platform)
if (!build)
  console.log(
    `Driving ${process.env.DESKTOP_E2E_EXECUTABLE}, as it is: nothing is built`
  )
else {
  if (process.platform !== "linux") console.log(UNPACKAGED_NOTE)
  run(process.execPath, build)
}
if (note) console.log(note)
run(
  "pnpm",
  [
    "exec",
    "playwright",
    "test",
    "--config",
    "e2e.config.ts",
    ...process.argv.slice(2),
  ],
  { env: virtual ? await virtualDisplay(process.env) : process.env }
)
SCAFFOLD_EOF
cat > desktop/src/main/port.ts <<'SCAFFOLD_EOF'
// The backend's loopback port, as the wizard was answered; DESKTOP_BACKEND_PORT overrides it.
export const BACKEND_PORT = 47321

// The SPA's dev server's port, the same as in frontend/dev-port.ts; DESKTOP_DEV_URL overrides the URL.
export const DEV_PORT = 24321
SCAFFOLD_EOF
cat > desktop/src/main/settings.ts <<'SCAFFOLD_EOF'
import { join } from "node:path"
import { BACKEND_PORT, DEV_PORT } from "./port.ts"

/**
 * How the shell runs the backend. `spawn`, the default and the only mode of a built app, starts the
 * backend's jar as a child process and stops it on quit. `attach`, which `pnpm dev` sets, connects
 * to a backend something else runs, such as `just up`'s bootRun, and leaves it running.
 */
export type BackendMode = "attach" | "spawn"

export type Settings = {
  mode: BackendMode
  port: number
  /** The renderer's URL in dev, else null: the built SPA is served through app://. */
  devUrl: string | null
  dataDir: string
  jar: string
  frontendDir: string
  java: string
  /** The JVM AOT cache trained on the jar, for a packaged app, else null. */
  aotCache: string | null
  /** Whether Java is the runtime the packaged app bundles, never one on the machine. */
  bundled: boolean
  /** Whether DESKTOP_BACKEND_JAR named the jar, rather than the app's own place for it. */
  jarNamed: boolean
  /** Where backend.log and desktop.log go. */
  logDir: string
}

/**
 * Where the app's own files are: Electron's userData, its logs folder (~/Library/Logs/<app> on
 * macOS, under userData on Linux: https://www.electronjs.org/docs/latest/api/app#appsetapplogspathpath),
 * its resources, and the desktop/ folder unpackaged.
 */
export type Places = {
  userData: string
  logs: string
  resourcesPath: string
  appPath: string
  isPackaged: boolean
}

/** Where backend.log and desktop.log go: DESKTOP_LOG_DIR in [env], else Electron's [logs] folder. */
export const logDirFrom = (
  env: Record<string, string | undefined>,
  logs: string
): string => env.DESKTOP_LOG_DIR ?? logs

/**
 * The shell's settings from [env], each override documented in desktop/README.md, else from where
 * the app is, its [places]: the backend jar and the built SPA beside a packaged app's resources, or
 * in ../backend and ../frontend unpackaged, and the data under userData. A packaged app runs the
 * jar on the runtime in its resources, with the AOT cache trained on both (skrymer-ai ADR 0032),
 * and never on a Java of the machine's, JAVA_HOME and the PATH ignored; unpackaged, Java is
 * JAVA_HOME's or the PATH's.
 */
export function settingsFrom(
  env: Record<string, string | undefined>,
  places: Places
): Settings {
  const mode = env.DESKTOP_BACKEND ?? "spawn"
  if (mode !== "attach" && mode !== "spawn")
    throw new Error(`DESKTOP_BACKEND must be attach or spawn, not ${mode}`)
  if (places.isPackaged && mode === "attach")
    throw new Error("a built app always spawns its backend")
  const port = Number(env.DESKTOP_BACKEND_PORT ?? BACKEND_PORT)
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error(
      `DESKTOP_BACKEND_PORT must be a port, not ${env.DESKTOP_BACKEND_PORT}`
    )
  const project = join(places.appPath, "..")
  return {
    mode,
    port,
    devUrl:
      mode === "attach"
        ? (env.DESKTOP_DEV_URL ?? `http://localhost:${DEV_PORT}`)
        : null,
    dataDir: env.DESKTOP_DATA_DIR ?? join(places.userData, "data"),
    jar:
      env.DESKTOP_BACKEND_JAR ??
      (places.isPackaged
        ? join(places.resourcesPath, "backend", "app.jar")
        : join(project, "backend", "build", "libs")),
    frontendDir:
      env.DESKTOP_FRONTEND_DIR ??
      (places.isPackaged
        ? join(places.resourcesPath, "frontend")
        : join(project, "frontend", "dist")),
    java: places.isPackaged
      ? join(places.resourcesPath, "runtime", "bin", "java")
      : env.JAVA_HOME
        ? join(env.JAVA_HOME, "bin", "java")
        : "java",
    // The cache was trained on the app's own jar, so another one named runs without it.
    aotCache:
      places.isPackaged && !env.DESKTOP_BACKEND_JAR
        ? join(places.resourcesPath, "backend", "app.aot")
        : null,
    bundled: places.isPackaged,
    jarNamed: env.DESKTOP_BACKEND_JAR !== undefined,
    logDir: logDirFrom(env, places.logs),
  }
}

/**
 * The jar Spring Boot's bootJar writes among [files], a folder's listing: never the `-plain` one
 * jar builds beside it. More than one is refused, since which build is meant can't be told.
 */
export function bootJarIn(files: string[]): string | undefined {
  const jars = files
    .filter((file) => file.endsWith(".jar") && !file.endsWith("-plain.jar"))
    .sort()
  if (jars.length > 1)
    throw new Error(
      `more than one boot jar: ${jars.join(", ")}; run ./gradlew clean bootJar in backend/`
    )
  return jars[0]
}

/** What resolveJar and resolveAotCache read of the disk. */
export type Disk = {
  exists: (path: string) => boolean
  isDirectory: (path: string) => boolean
  list: (path: string) => string[]
}

/** What to do about a missing jar: fix the variable that named it, reinstall the app, or build it. */
const remedy = ({ jarNamed, bundled }: Settings, what: string) =>
  jarNamed
    ? `DESKTOP_BACKEND_JAR names ${what}`
    : bundled
      ? "reinstall the app"
      : "run ./gradlew bootJar in backend/"

/**
 * [settings] with the jar to spawn found, when it names a folder, in spawn mode only: attach mode
 * runs no jar. A jar that isn't there is refused before Java is started on it.
 */
export function resolveJar(settings: Settings, disk: Disk): Settings {
  if (settings.mode !== "spawn") return settings
  if (!disk.isDirectory(settings.jar)) {
    if (!disk.exists(settings.jar))
      throw new Error(
        `no backend jar at ${settings.jar}: ${remedy(settings, "no file")}`
      )
    return settings
  }
  const jar = bootJarIn(disk.list(settings.jar))
  if (!jar)
    throw new Error(
      `no backend jar in ${settings.jar}: ${remedy(settings, "a folder with no boot jar")}`
    )
  return { ...settings, jar: join(settings.jar, jar) }
}

/**
 * [settings] with the AOT cache dropped when it isn't there, so the backend starts without it,
 * only slower, rather than not at all.
 */
export function resolveAotCache(
  settings: Settings,
  disk: Pick<Disk, "exists">
): Settings {
  return settings.aotCache && !disk.exists(settings.aotCache)
    ? { ...settings, aotCache: null }
    : settings
}
SCAFFOLD_EOF
cat > desktop/src/main/backend.ts <<'SCAFFOLD_EOF'
import { spawn, type ChildProcess } from "node:child_process"
import { connect, createServer } from "node:net"
import type { Failure } from "./failure.ts"
import type { Running } from "./lifecycle.ts"
import type { BackendMode } from "./settings.ts"
import { SHELL_TOKEN_ENV, UI_TOKEN_ENV, type Tokens } from "./token.ts"

/** The loopback address the backend binds, and nothing else: the shell is its only client. */
export const LOOPBACK = "127.0.0.1"

/** The backend's health check, under /api so the renderer reaches it through app:// and Vite's proxy alike. */
export const healthUrl = (port: number) =>
  `http://${LOOPBACK}:${port}/api/actuator/health`

/**
 * The arguments that run the Spring Boot [jar] on [port], bound to the loopback address, keeping
 * its data in [dataDir], on the JVM AOT cache [aotCache] when there is one, with any further [jvm]
 * options.
 * Native access is granted for sqlite-jdbc's native library, which JDK 24 on warns of otherwise
 * (JEP 472, https://openjdk.org/jeps/472).
 * The cache's training run builds its arguments here too, so it runs with the app's own options
 * (scripts/aot.ts).
 */
export function javaArgs({
  jar,
  port,
  dataDir,
  aotCache = null,
  jvm = [],
}: {
  jar: string
  port: number
  dataDir: string
  aotCache?: string | null
  jvm?: string[]
}): string[] {
  return [
    "--enable-native-access=ALL-UNNAMED",
    ...(aotCache ? [`-XX:AOTCache=${aotCache}`] : []),
    ...jvm,
    "-jar",
    jar,
    `--server.port=${port}`,
    `--server.address=${LOOPBACK}`,
    `--app.data-dir=${dataDir}`,
  ]
}

/** What holds a port: a program listening on it, or a connection that only has it as its own end. */
export type PortHolder = "listener" | "connection"

/** How long a program listening on the port has to take a connection: one too busy to is there still. */
const CONNECT_MS = 1_000

/** Whether a program listens on the loopback [port]: only a refused connection says that none does. */
function listenedOn(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: LOOPBACK, timeout: CONNECT_MS })
    const answer = (listened: boolean) => {
      socket.destroy()
      resolve(listened)
    }
    socket.once("connect", () => answer(true))
    socket.once("timeout", () => answer(true))
    socket.once("error", (error: NodeJS.ErrnoException) =>
      answer(error.code !== "ECONNREFUSED")
    )
  })
}

/**
 * What keeps the backend from binding the loopback [port], or null when nothing does. A connection
 * from this machine to itself holds the port the system gave it as a listener would (skrymer-ai ADR
 * 0031). A port that can't be bound for another reason, such as one the user may not bind, reads as a
 * listener's: waiting frees neither.
 */
export async function portHolder(port: number): Promise<PortHolder | null> {
  const refused = await new Promise<string | undefined>((resolve) => {
    const server = createServer()
    server.once("error", (error: NodeJS.ErrnoException) =>
      resolve(error.code ?? "")
    )
    server.listen(port, LOOPBACK, () => server.close(() => resolve(undefined)))
  })
  if (refused === undefined) return null
  if (refused !== "EADDRINUSE") return "listener"
  return (await listenedOn(port)) ? "listener" : "connection"
}

/**
 * What holds [port] once a connection on it has had [timeoutMs] to end, or null when the port is
 * free: [onWait] is told once if there is a wait. A listener is named at once, since it stays.
 * Rejects once [signal] aborts, the app quitting.
 */
export async function portWait(
  port: number,
  {
    timeoutMs = 5_000,
    everyMs = 250,
    signal,
    onWait = () => {},
    holder = portHolder,
  }: {
    timeoutMs?: number
    everyMs?: number
    signal?: AbortSignal
    onWait?: () => void
    holder?: typeof portHolder
  } = {}
): Promise<PortHolder | null> {
  const started = Date.now()
  let held = await holder(port)
  if (held === "connection") onWait()
  while (held === "connection" && Date.now() - started < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, everyMs))
    signal?.throwIfAborted()
    held = await holder(port)
  }
  return held
}

/** How long a single health request may take before it is dropped and polled again. */
const REQUEST_MS = 2_000

/**
 * The wait for health in [mode]: two minutes for a backend the shell spawned, and no deadline for
 * one it attaches to, which `just up` may still be building with a cold Gradle.
 */
export const healthWaitFor = (mode: BackendMode) => ({
  timeoutMs: mode === "attach" ? Number.POSITIVE_INFINITY : 120_000,
})

/** What the backend is busy with, such as upgrading its data, as the shell last heard. */
export type Busy = {
  /** What it is busy with now, else null. */
  doing: string | null
  /**
   * When it was last heard busy, by Date.now's clock, else null: business begun and ended between
   * two looks still counts.
   */
  lastAt: number | null
}

const IDLE: Busy = { doing: null, lastAt: null }

type HealthWait = {
  timeoutMs?: number
  everyMs?: number
  requestMs?: number
  progressMs?: number
  progress?: (elapsedMs: number) => void
  failed?: () => string | null
  busy?: () => Busy
  /**
   * Told each time the backend turns busy with something new, and with null once it no longer is,
   * while the wait lasts: a wait that ends, healthy or not, tells nothing more.
   */
  onBusy?: (what: string | null) => void
  fetch?: typeof globalThis.fetch
  /** The request's headers: the shell's token's, since health is behind a token as every /api path is. */
  headers?: Record<string, string>
}

/**
 * Resolves once [url] answers UP, asked with [headers], polling every [everyMs], each request dropped after
 * [requestMs]; says it is still waiting through [progress] every [progressMs]; rejects after
 * [timeoutMs], or as soon as [failed] names why it never will, such as the backend having exited.
 * While [busy] says the backend is doing something, such as upgrading its data, which takes as
 * long as the data is large, the deadline waits: it counts from when the backend was last busy, and
 * [onBusy] is told each new thing it does, and when it is done. [failed] and [busy] are heard again
 * after each request, before the deadline is judged, so an exit or business during it counts.
 */
export async function waitForHealth(
  url: string,
  {
    timeoutMs = 120_000,
    everyMs = 250,
    requestMs = REQUEST_MS,
    progressMs = 10_000,
    progress = () => {},
    failed = () => null,
    busy = () => IDLE,
    onBusy = () => {},
    fetch = globalThis.fetch,
    headers = {},
  }: HealthWait = {}
): Promise<void> {
  const started = Date.now()
  let deadlineFrom = started
  let said = started
  let doing: string | null = null
  /** Rejects if the backend never will be healthy, else moves the deadline by its business; gives the time it heard. */
  const hear = () => {
    const why = failed()
    if (why) throw new Error(why)
    const { doing: task, lastAt } = busy()
    const now = Date.now()
    if (task !== null) deadlineFrom = now
    if (lastAt !== null) deadlineFrom = Math.max(deadlineFrom, lastAt)
    if (task !== doing) onBusy(task)
    doing = task
    return now
  }
  for (;;) {
    hear()
    try {
      const response = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(requestMs),
      })
      if (response.ok && (await response.json()).status === "UP") return
    } catch {
      // Not listening yet, or not answering in time.
    }
    const now = hear()
    if (now - deadlineFrom > timeoutMs)
      throw new Error(
        `the backend gave no healthy answer at ${url} within ${timeoutMs / 1000}s${deadlineFrom > started ? " of its last being busy" : ""}`
      )
    if (now - said >= progressMs) {
      said = now
      progress(now - started)
    }
    await new Promise((resolve) => setTimeout(resolve, everyMs))
  }
}

/**
 * The backend's environment: the shell's own [env] less every SPRING_ variable, so a profile, a
 * config location or JSON settings inherited from a terminal that ran just up can't change how the
 * packaged backend runs, and with the launch's [tokens] (skrymer-ai ADR 0034).
 */
export function backendEnv(
  env: NodeJS.ProcessEnv,
  tokens: Tokens
): NodeJS.ProcessEnv {
  const kept = Object.fromEntries(
    Object.entries(env).filter(([name]) => !name.startsWith("SPRING_"))
  )
  return { ...kept, [UI_TOKEN_ENV]: tokens.ui, [SHELL_TOKEN_ENV]: tokens.shell }
}

/**
 * Starts [java] with [args] as the leader of a process group of its own, so stopping it stops
 * anything it started too, its output piped to the shell, which logs it. The launch's [tokens] go
 * in its environment, which only the user's own processes can read (/proc/<pid>/environ), and
 * never on its command line, which `ps` shows every user (skrymer-ai ADR 0034).
 */
export function spawnBackend(
  java: string,
  args: string[],
  tokens: Tokens,
  start: typeof spawn = spawn
): ChildProcess {
  return start(java, args, {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: backendEnv(process.env, tokens),
  })
}

/** Signals [child]'s whole process group, and the child alone when the group is gone. */
export function signalGroup(child: ChildProcess, signal: NodeJS.Signals) {
  if (
    child.pid === undefined ||
    child.exitCode !== null ||
    child.signalCode !== null
  )
    return
  try {
    process.kill(-child.pid, signal)
  } catch {
    child.kill(signal)
  }
}

/**
 * How long the backend has to stop before its process group is killed: well over the 20s Spring's
 * graceful shutdown phase may take (spring.lifecycle.timeout-per-shutdown-phase in the backend's
 * defaults), with room for what the backend stops after it.
 */
export const SHUTDOWN_GRACE_MS = 50_000

/**
 * Stops [child]: SIGTERM to Java alone, which Spring answers with a graceful shutdown that stops
 * whatever the backend started in its own order, such as a database after the connections to it;
 * then SIGKILL to the whole group after [graceMs]. What Java leaves in its group is swept by the
 * handler start() puts on its exit, which runs however it ends (sweepGroup).
 */
export function stopBackend(
  child: ChildProcess,
  graceMs = SHUTDOWN_GRACE_MS
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null)
    return Promise.resolve()
  return new Promise((resolve) => {
    const kill = setTimeout(() => signalGroup(child, "SIGKILL"), graceMs)
    child.once("exit", () => {
      clearTimeout(kill)
      resolve()
    })
    child.kill("SIGTERM")
  })
}

/**
 * Sends SIGTERM to what is left of [child]'s process group once [child] has exited, such as a
 * database a crashed backend started; nothing, when the group is gone.
 */
export function sweepGroup(child: ChildProcess) {
  if (child.pid === undefined) return
  try {
    process.kill(-child.pid, "SIGTERM")
  } catch {
    // The group is empty: everything in it has exited.
  }
}

/**
 * The failure of a [java] that wouldn't start, with the spawn's [error]: a broken install when
 * it is the runtime a packaged app [bundled], else a JDK to install.
 */
export const javaFailure = (
  java: string,
  error: NodeJS.ErrnoException,
  bundled = false
): Failure =>
  bundled
    ? bundledFailure(java, error)
    : {
        reason: `Java could not be started (${java}): ${error.message}.`,
        hint: "Install JDK 25, for example with mise install java@temurin-25, or set JAVA_HOME to one.",
      }

const REINSTALL =
  "Reinstall the app: it runs on the Java runtime it ships with, never on one of this machine's."

/**
 * Why the bundled [java] wouldn't start, by the spawn [error]'s code: missing (ENOENT), there but
 * not runnable (EACCES, ENOEXEC), or else the code itself.
 */
function bundledFailure(java: string, error: NodeJS.ErrnoException): Failure {
  switch (error.code) {
    case "ENOENT":
      return {
        reason: `The bundled runtime is missing at ${java} (${error.message}).`,
        hint: REINSTALL,
      }
    case "EACCES":
    case "ENOEXEC":
      return {
        reason: `The bundled runtime at ${java} can't be run (${error.message}).`,
        hint: `Reinstall the app, or check that ${java} is executable and built for this machine.`,
      }
    default:
      return {
        reason: `The bundled runtime at ${java} could not be started (${error.code ?? "no code"}: ${error.message}).`,
        hint: REINSTALL,
      }
  }
}

const exitWhy = (code: number | null, signal: string | null) =>
  `The backend stopped unexpectedly (${signal ?? `exit code ${code}`}).`

/**
 * Resolves with why [child] stopped once it exited and its output pipes drained, so its last lines
 * are logged by then: Node's 'close', not 'exit', after which output may still come
 * (https://nodejs.org/api/child_process.html#event-close). Watch from the spawn, so no close is missed.
 */
export const closed = (child: ChildProcess): Promise<string> =>
  new Promise((resolve) =>
    child.once("close", (code: number | null, signal: string | null) =>
      resolve(exitWhy(code, signal))
    )
  )

/** [child], seen healthy, as the app's life runs it: [stop] stops it, and its end, [ended], is told once. */
export function running(
  child: ChildProcess,
  stop: (child: ChildProcess) => Promise<void>,
  ended: Promise<string>
): Running {
  return {
    stop: () => stop(child),
    onExit: (listener) => void ended.then(listener),
  }
}
SCAFFOLD_EOF
cat > frontend/src/api/generated/types.gen.ts <<'SCAFFOLD_EOF'
// This file is auto-generated by @hey-api/openapi-ts

export type ClientOptions = {
    baseUrl: `${string}://${string}` | (string & {});
};

export type Note = {
    id: string;
    title: string;
    body: string;
    createdAt: string;
};

export type NewNote = {
    title: string;
    body?: string;
};

export type ListNotesData = {
    body?: never;
    path?: never;
    query?: never;
    url: '/api/notes';
};

export type ListNotesResponses = {
    /**
     * OK
     */
    200: Array<Note>;
};

export type ListNotesResponse = ListNotesResponses[keyof ListNotesResponses];

export type CreateNoteData = {
    body: NewNote;
    path?: never;
    query?: never;
    url: '/api/notes';
};

export type CreateNoteResponses = {
    /**
     * Created
     */
    201: Note;
};

export type CreateNoteResponse = CreateNoteResponses[keyof CreateNoteResponses];
SCAFFOLD_EOF
cat > frontend/src/features/notes/NotesPage.tsx <<'SCAFFOLD_EOF'
import { useQuery } from "@tanstack/react-query"
import { listNotesOptions } from "@/api/generated/@tanstack/react-query.gen"

/** The user's notes, newest first, as the backend lists them. */
export function NotesPage() {
  const notes = useQuery(listNotesOptions())
  return (
    <section aria-labelledby="notes-heading">
      <h1 id="notes-heading">Notes</h1>
      {notes.isPending && <p>Loading your notes</p>}
      {notes.isError && <p role="alert">Couldn't load your notes</p>}
      {notes.data?.length === 0 && <p>No notes yet</p>}
      <ul aria-label="Your notes">
        {notes.data?.map((note) => (
          <li key={note.id}>
            <h2>{note.title}</h2>
            <p>{note.body}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}
SCAFFOLD_EOF
cat > frontend/src/App.tsx <<'SCAFFOLD_EOF'
import { NotesPage } from "@/features/notes/NotesPage"

/** The main window's page: the notes. */
export default function App() {
  return (
    <main>
      <NotesPage />
    </main>
  )
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/notes/api/NoteController.kt <<'SCAFFOLD_EOF'
package com.initech.desk.notes.api

import com.initech.desk.notes.domain.Note
import com.initech.desk.notes.service.Notes
import org.springframework.http.HttpStatus
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.ResponseStatus
import org.springframework.web.bind.annotation.RestController

data class NewNote(val title: String, val body: String = "")

@RestController
@RequestMapping("/api/notes")
class NoteController(private val notes: Notes) {
    /** The user's notes, newest first. */
    @GetMapping
    fun listNotes(): List<Note> = notes.newestFirst()

    /** Saves a note, as the page's form does. */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    fun createNote(@RequestBody note: NewNote): Note = notes.save(note.title, note.body)
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/notes/service/Notes.kt <<'SCAFFOLD_EOF'
package com.initech.desk.notes.service

import com.initech.desk.notes.domain.Note
import com.initech.desk.notes.domain.NoteRepository
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Clock
import java.util.UUID

@Service
class Notes(private val repository: NoteRepository, private val clock: Clock) {
    fun newestFirst(): List<Note> = repository.findAll().sortedByDescending { it.createdAt }

    @Transactional
    fun save(title: String, body: String): Note {
        require(title.isNotBlank()) { "A note needs a title" }
        return repository.save(Note(UUID.randomUUID(), title.trim(), body, clock.instant()))
    }
}
SCAFFOLD_EOF
cat > backend/src/main/kotlin/com/initech/desk/notes/domain/Note.kt <<'SCAFFOLD_EOF'
package com.initech.desk.notes.domain

import java.time.Instant
import java.util.UUID

data class Note(val id: UUID, val title: String, val body: String, val createdAt: Instant)

interface NoteRepository {
    fun save(note: Note): Note
    fun findAll(): List<Note>
}
SCAFFOLD_EOF
cat > backend/src/main/resources/db/migration/V2__note.sql <<'SCAFFOLD_EOF'
CREATE TABLE note (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    body       TEXT NOT NULL,
    created_at TEXT NOT NULL
);
SCAFFOLD_EOF
