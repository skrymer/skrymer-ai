import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test"
import { execFileSync, spawn, spawnSync } from "node:child_process"
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createServer, type Server } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { appUnderTest, packageName } from "../scripts/packaged.ts"
import { sandboxArgs, thisMachine } from "../scripts/sandbox.ts"
import { bootJarIn } from "../src/main/settings.ts"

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

/**
 * The app under test: the packaged app `pnpm test:e2e` packs into dist/, or DESKTOP_E2E_EXECUTABLE's,
 * with its resources, where the bundled runtime, the backend and the SPA are; or, off Linux, where
 * the app isn't packaged yet (#259), the unpackaged built app. The tests never change the app's
 * files, so they also run against an installed, read-only one.
 */
const root = join(import.meta.dirname, "..")
const subject = appUnderTest({
  root,
  name: packageName(root),
  platform: process.platform,
  env: process.env,
})
const onlyPackaged = (why: string) =>
  test.skip(!subject.packaged || process.platform !== "linux", why)

/** The packaged app's resources, in a test only a packaged app runs. */
function resources(): string {
  if (!subject.packaged) throw new Error("the app under test isn't packaged")
  return subject.resources
}

/** Electron's executable, as Playwright launches it, for the unpackaged app. */
async function electronPath(): Promise<string> {
  return (await import("electron")).default as unknown as string
}

/** The executable, its arguments, and the environment it needs to run the app under test. */
async function command(): Promise<{
  executable: string
  args: string[]
  env: Record<string, string>
}> {
  if (subject.packaged)
    return {
      executable: subject.executable,
      args: sandboxArgs(thisMachine(subject.executable)),
      env: {},
    }
  const executable = await electronPath()
  return {
    executable,
    args: [...sandboxArgs(thisMachine(executable)), root],
    env: { DESKTOP_BACKEND: "spawn" },
  }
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

/** The app, spawning its backend, on its own [dataDir] and [logDir], in [base] with [env] besides. */
async function launch(
  { dataDir, logDir }: { dataDir: string; logDir: string },
  env: Record<string, string> = {},
  base: NodeJS.ProcessEnv = process.env
): Promise<ElectronApplication> {
  const { executable, args, env: needs } = await command()
  return electron.launch({
    executablePath: executable,
    args,
    env: {
      ...base,
      ...needs,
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

test("the app starts its backend behind a splash, talks to it through app://, and stops it on quit", async () => {
  // Given a data folder of its own, and the app launched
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
    const again = await command()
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
  } finally {
    await app.close().catch(() => {})
    dirs.remove()
  }
})

test("a backend that crashes shows the failure window with its log, and Restart brings it back", async () => {
  // Given the app running on a copy of its backend, healthy
  const dirs = folders()
  const backend = backendCopy(dirs.root)
  const aside = join(dirs.root, "backend.aside")
  const app = await launch(dirs, {
    DESKTOP_BACKEND_JAR: join(backend, "app.jar"),
  })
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
    pid = backendPid(dirs.dataDir)
    expect(pid).not.toBe(crashed)
  } finally {
    await app.close()
    dirs.remove()
  }

  // And no Java process is left once the app quits
  await expect.poll(() => alive(pid!), { timeout: 20_000 }).toBe(false)
})

/** What Electron needs of the environment to show a window, and nothing else. */
const DISPLAY_ENV = [
  "DISPLAY",
  "XAUTHORITY",
  "WAYLAND_DISPLAY",
  "XDG_RUNTIME_DIR",
  "HOME",
]

test("the packaged app runs its backend on the runtime it bundles, with the AOT cache, never on a Java of the machine's", async () => {
  onlyPackaged(
    "the app is packaged on Linux only for now (#259), and /proc is Linux's"
  )
  // Given a PATH holding only a decoy java, which fails and leaves a mark, and JAVA_HOME naming no folder
  const dirs = folders()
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
  const app = await launch(
    dirs,
    { PATH: bin, JAVA_HOME: join(dirs.root, "no-jdk") },
    bare
  )
  let pid: number | undefined
  try {
    // When the main window shows
    const page = await mainWindow(app)
    pid = backendPid(dirs.dataDir)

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
  } finally {
    await app.close()
    dirs.remove()
  }

  // And no Java process is left once the app quits
  await expect.poll(() => alive(pid!), { timeout: 20_000 }).toBe(false)
})

test("the bundled runtime formats in the user's language, with the locale data jdeps can't see", () => {
  onlyPackaged("the app is packaged on Linux only for now (#259)")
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
