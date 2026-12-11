import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test"
import { execFileSync, spawn } from "node:child_process"
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs"
import { createServer, type Server } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { sandboxArgs, thisMachine } from "../scripts/sandbox.ts"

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

/** Electron's executable, as Playwright launches it. */
async function electronPath(): Promise<string> {
  return (await import("electron")).default as unknown as string
}

/** The boot jar ./gradlew bootJar wrote, which the built app runs unpackaged. */
function bootJar(): string {
  const libs = join(import.meta.dirname, "..", "..", "backend", "build", "libs")
  const jar = readdirSync(libs).find(
    (name) => name.endsWith(".jar") && !name.endsWith("-plain.jar")
  )
  return join(libs, jar!)
}

/** A data folder and a log folder of the test's own, removed after it. */
function folders() {
  const root = mkdtempSync(join(tmpdir(), "desktop-e2e-"))
  return {
    root,
    dataDir: join(root, "data"),
    logDir: join(root, "logs"),
    remove: () => rmSync(root, { recursive: true, force: true }),
  }
}

/** The built app, spawning its backend, on its own [dataDir] and [logDir], with [env] besides. */
async function launch(
  { dataDir, logDir }: { dataDir: string; logDir: string },
  env: Record<string, string> = {}
): Promise<ElectronApplication> {
  return electron.launch({
    args: [...sandboxArgs(thisMachine(await electronPath())), "."],
    env: {
      ...process.env,
      DESKTOP_BACKEND: "spawn",
      DESKTOP_DATA_DIR: dataDir,
      DESKTOP_LOG_DIR: logDir,
      ...env,
    },
  })
}

/** The first window whose URL starts with [prefix], once it shows. */
async function windowAt(
  app: ElectronApplication,
  prefix: string
): Promise<Page> {
  const find = () => app.windows().find((page) => page.url().startsWith(prefix))
  await expect.poll(find, { timeout: 150_000 }).toBeTruthy()
  return find()!
}

/** The window the app:// page renders in, once the splash has made way for it. */
const mainWindow = (app: ElectronApplication) => windowAt(app, "app://app/")

/** The failure window, once it shows. */
const failureWindow = (app: ElectronApplication) =>
  windowAt(app, "app://failure/")

/** The backend's health, as the renderer of [page] gets it through /api. */
const health = (page: Page) =>
  page.evaluate(() =>
    fetch("/api/actuator/health").then((response) => response.json())
  )

test("the built app starts its backend behind a splash, talks to it through app://, and stops it on quit", async () => {
  // Given a data folder of its own, and the built app launched in spawn mode
  const dirs = folders()
  const app = await launch(dirs)
  let pid: number | undefined
  try {
    // When the first window shows, and then the main one
    const splash = await app.firstWindow()
    const firstUrl = splash.url()
    const page = await mainWindow(app)

    // Then the splash came first, and the SPA renders from app://
    expect(firstUrl).toMatch(/^data:text\/html/)
    await expect(
      page.getByRole("heading", { name: "Project ready!" })
    ).toBeVisible()

    // When the renderer calls the backend's health check through /api, and reads window.desktop
    const answer = await health(page)
    const desktop = await page.evaluate(
      () => (window as unknown as { desktop?: { version: string } }).desktop
    )

    // Then the backend answers UP, the preload gave the version, the SQLite file is in the data folder, and the backend logs to its file
    expect(answer.status).toBe("UP")
    expect(desktop?.version).toMatch(/^\d+\.\d+\.\d+/)
    expect(existsSync(join(dirs.dataDir, "app.db"))).toBe(true)
    expect(readFileSync(join(dirs.logDir, "backend.log"), "utf8")).toMatch(
      /Started \w+ in/
    )
    pid = backendPid(dirs.dataDir)
    expect(pid).toBeDefined()

    // When the app is launched a second time
    const second = spawn(
      await electronPath(),
      [...sandboxArgs(thisMachine(await electronPath())), "."],
      { env: { ...process.env, DESKTOP_BACKEND: "spawn" }, stdio: "ignore" }
    )
    const code = await new Promise((resolve) => second.once("exit", resolve))

    // Then the second exits at once, the first focuses its window, and one backend still runs
    expect(code).toBe(0)
    await expect
      .poll(() => readFileSync(join(dirs.logDir, "desktop.log"), "utf8"))
      .toContain("A second launch focused the running window")
    expect(backendPid(dirs.dataDir)).toBe(pid)
  } finally {
    // When the app quits
    await app.close()
    dirs.remove()
  }

  // Then no Java process is left running
  await expect.poll(() => alive(pid!), { timeout: 20_000 }).toBe(false)
})

test("a port something else holds shows the failure window naming it, and Quit exits with no Java started", async () => {
  // Given a server holding a loopback port, and the app set to that port
  const dirs = folders()
  const holder: Server = createServer()
  await new Promise<void>((resolve) => holder.listen(0, "127.0.0.1", resolve))
  const { port } = holder.address() as { port: number }
  const app = await launch(dirs, { DESKTOP_BACKEND_PORT: String(port) })
  try {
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
  } finally {
    await app.close().catch(() => {})
    await new Promise((resolve) => holder.close(resolve))
    dirs.remove()
  }
})

test("quitting while the backend starts stops it quietly, with no failure", async () => {
  // Given the app launched, its backend spawned but not yet healthy
  const dirs = folders()
  const app = await launch(dirs)
  let pid: number | undefined
  try {
    await expect
      .poll(() => (pid = backendPid(dirs.dataDir)), { timeout: 30_000 })
      .toBeDefined()

    // When the app quits
    await app.close()

    // Then the backend is stopped, and the shell logged no failure
    await expect.poll(() => alive(pid!), { timeout: 20_000 }).toBe(false)
    const said = join(dirs.logDir, "desktop.log")
    expect(existsSync(said) ? readFileSync(said, "utf8") : "").not.toContain(
      "Failed"
    )
  } finally {
    await app.close().catch(() => {})
    dirs.remove()
  }
})

test("a backend that crashes shows the failure window with its log, and Restart brings it back", async () => {
  // Given the app running on a jar of its own, its backend healthy
  const dirs = folders()
  const jar = join(dirs.root, "app.jar")
  copyFileSync(bootJar(), jar)
  const app = await launch(dirs, { DESKTOP_BACKEND_JAR: jar })
  let pid: number | undefined
  try {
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

    // When the jar goes missing, and Restart is clicked
    rmSync(jar)
    const gone = page.waitForEvent("close")
    await page.getByRole("button", { name: "Restart" }).click()
    await gone
    const missing = await failureWindow(app)

    // Then the failure names the missing jar, and shows none of the crashed launch's log lines
    await expect(missing.locator("#reason")).toContainText(/no backend jar/i)
    await expect(missing.locator("main")).not.toContainText("Started")

    // When the jar is back, and Restart is clicked
    copyFileSync(bootJar(), jar)
    await missing.getByRole("button", { name: "Restart" }).click()
    const again = await mainWindow(app)

    // Then a new backend answers UP through the main window
    expect((await health(again)).status).toBe("UP")
    pid = backendPid(dirs.dataDir)
    expect(pid).not.toBe(crashed)
  } finally {
    await app.close()
    dirs.remove()
  }

  // And no Java process is left once the app quits
  await expect.poll(() => alive(pid!), { timeout: 20_000 }).toBe(false)
})
