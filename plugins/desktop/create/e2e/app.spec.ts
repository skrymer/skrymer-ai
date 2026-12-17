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
import { request } from "node:http"
import { createServer, type Server } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { appUnderTest, packageName } from "../scripts/packaged.ts"
import { launchSpec } from "../scripts/launch.ts"
import { thisMachine } from "../scripts/sandbox.ts"
import { BACKEND_PORT } from "../src/main/port.ts"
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
 * the app isn't packaged (it ships for Linux only), the unpackaged built app. The tests never change
 * the app's files, so they also run against an installed, read-only one.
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
// <postgres>
const onlyLinux = (why: string) => test.skip(process.platform !== "linux", why)
// </postgres>

/** The packaged app's resources, in a test only a packaged app runs. */
function resources(): string {
  if (!subject.packaged) throw new Error("the app under test isn't packaged")
  return subject.resources
}

/** Electron's executable, as Playwright launches it, for the unpackaged app. */
async function electronPath(): Promise<string> {
  return (await import("electron")).default as unknown as string
}

/** The executable, its arguments, and the environment it needs to run the app under test, as the verify engine starts it. */
async function command(): Promise<{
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
    args: launch.args,
    env: launch.env,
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

/**
 * The window the app:// page renders in, once the splash has made way for it: once it shows, when
 * the shell has closed every other window, so a window a test opens next isn't closed with them.
 */
async function mainWindow(app: ElectronApplication): Promise<Page> {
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
  const violations = cspViolations(app)
  let pid: number | undefined
  try {
    // When the first window shows, and then the main one
    const splash = await app.firstWindow()
    const firstUrl = splash.url()
    const page = await mainWindow(app)

    // Then the splash came first, and the SPA renders from app://, its starter screen showing the greeting the backend answers through the generated client
    expect(firstUrl).toMatch(/^data:text\/html/)
    await expect(
      page.getByRole("heading", { name: "Project ready!" })
    ).toBeVisible()
    await expect(
      page.getByRole("status").filter({ hasText: "Hello, world!" })
    ).toBeVisible()
    // And nothing the windows did on the way violated the shell's Content Security Policy
    expect(violations).toEqual([])

    // When the renderer calls the backend's health check through /api, and reads window.desktop
    const answer = await health(page)
    const desktop = await page.evaluate(
      () => (window as unknown as { desktop?: { version: string } }).desktop
    )

    // Then the backend answers UP, the preload gave the version, the data is in the data folder, and the backend logs to its file
    expect(answer.status).toBe("UP")
    expect(desktop?.version).toMatch(/^\d+\.\d+\.\d+/)
    // <sqlite>
    expect(existsSync(join(dirs.dataDir, "app.db"))).toBe(true)
    // </sqlite>
    // <postgres>
    expect(
      existsSync(join(dirs.dataDir, "postgres", "data", "PG_VERSION"))
    ).toBe(true)
    // </postgres>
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
    // <postgres>
    const database = postgresPid(dirs.dataDir)!
    // </postgres>

    // When the backend is killed
    process.kill(crashed, "SIGKILL")
    const page = await failureWindow(app)
    // <postgres>

    // Then the PostgreSQL it started doesn't outlive it
    await expect.poll(() => alive(database), { timeout: 20_000 }).toBe(false)
    // </postgres>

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

test("Settings ▸ API key… shows a key once, scripts call the API with it alone, regenerating it after a warning retires the old one, and it closes with the app", async () => {
  // Given the app running, healthy, with no API key yet, launched from a terminal whose environment has the dev profile active
  const dirs = folders()
  const app = await launch(dirs, { SPRING_PROFILES_ACTIVE: "dev" })
  const violations = cspViolations(app)
  let pid: number | undefined
  let quit = false
  try {
    const page = await mainWindow(app)
    expect((await health(page)).status).toBe("UP")
    pid = backendPid(dirs.dataDir)!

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
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("api-key")?.click()
    )
    const keys = await windowAt(app, "app://api-key/")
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
    const exited = new Promise((resolve) => app.process().once("exit", resolve))
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((each) => each.webContents.getURL().startsWith("app://app/"))
        ?.close()
    )

    // Then the API key window closes with it, and the app quits
    await exited
    quit = true
  } finally {
    if (!quit) await app.close()
    dirs.remove()
  }

  // And no Java process is left once the app quits
  await expect.poll(() => alive(pid!), { timeout: 20_000 }).toBe(false)
})

// <mcp>
/** The MCP endpoint, beside REST on the backend's loopback port, as an agent such as Claude Code calls it. */
const MCP_URL = HEALTH_URL.replace("/api/actuator/health", "/mcp")

/** An MCP session: its id, and the revision initialize agreed on, which each later request names. */
type McpSession = { id: string; version: string }

/** The headers of a request with [key] in [session], if any. */
const mcpHeaders = (key?: string, session?: McpSession) => ({
  ...(key ? { Authorization: `Bearer ${key}` } : {}),
  ...(session
    ? { "Mcp-Session-Id": session.id, "MCP-Protocol-Version": session.version }
    : {}),
})

/**
 * Sends the JSON-RPC [message] to the MCP endpoint over streamable HTTP, with [key] and the
 * [session] initialize opened, if any: the status, the session id the answer opens, and the
 * JSON-RPC answer, which comes as an event stream's data or as JSON.
 */
async function mcp(message: object, key?: string, session?: McpSession) {
  const response = await fetch(MCP_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...mcpHeaders(key, session),
    },
    body: JSON.stringify({ jsonrpc: "2.0", ...message }),
  })
  const text = await response.text()
  // An event's data may span several data: lines; the answer is the last event that has any.
  const data = response.headers.get("content-type")?.includes("event-stream")
    ? text
        .split(/\r?\n\r?\n/)
        .map((event) =>
          event
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice("data:".length).replace(/^ /, ""))
            .join("\n")
        )
        .filter(Boolean)
        .at(-1)
    : text
  return {
    status: response.status,
    session: response.headers.get("mcp-session-id") ?? undefined,
    answer: data ? JSON.parse(data) : undefined,
  }
}

/** MCP's opening request, as an agent sends it, asking for the 2025-11-25 revision, streamable HTTP's (skrymer-ai ADR 0036). */
const INITIALIZE = {
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "e2e", version: "1" },
  },
}

test("an agent with the API key lists the app's MCP tools and calls one, getting what the REST endpoint answers, one without the key is refused, and its open stream doesn't hold up quitting", async () => {
  // Given the app running, healthy, and an API key generated in Settings ▸ API key…
  const dirs = folders()
  const app = await launch(dirs)
  let pid: number | undefined
  let quit = false
  try {
    const page = await mainWindow(app)
    expect((await health(page)).status).toBe("UP")
    pid = backendPid(dirs.dataDir)
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("api-key")?.click()
    )
    const keys = await windowAt(app, "app://api-key/")
    await keys.getByRole("button", { name: "Generate" }).click()
    await expect(keys.locator("#key")).toHaveText(/^api_[\w-]{43}$/)
    const key = (await keys.locator("#key").textContent())!

    // When an agent connects to /mcp with the key, as `claude mcp add --transport http` sets it up
    const opened = await mcp(INITIALIZE, key)

    // Then the handshake opens a session, at a revision the server names
    expect(opened.status).toBe(200)
    expect(opened.session).toBeTruthy()
    expect(opened.answer.result.protocolVersion).toBeTruthy()
    const session: McpSession = {
      id: opened.session!,
      version: opened.answer.result.protocolVersion,
    }

    // When it acknowledges the handshake, lists the tools and calls greet, in the session at its revision
    const initialized = await mcp(
      { method: "notifications/initialized" },
      key,
      session
    )
    const listed = await mcp({ id: 2, method: "tools/list" }, key, session)
    const called = await mcp(
      {
        id: 3,
        method: "tools/call",
        params: { name: "greet", arguments: { name: "Ada" } },
      },
      key,
      session
    )

    // Then the acknowledgement is accepted, greet is listed, and its answer is the REST endpoint's for the same name
    expect(initialized.status).toBe(202)
    expect(
      listed.answer.result.tools.map(({ name }: { name: string }) => name)
    ).toContain("greet")
    expect(called.answer.result.isError).toBeFalsy()
    const rest = await fetch(
      HEALTH_URL.replace("/api/actuator/health", "/api/greetings?name=Ada"),
      { headers: { Authorization: `Bearer ${key}` } }
    )
    expect(JSON.parse(called.answer.result.content[0].text)).toEqual(
      await rest.json()
    )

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
    expect((await mcp({ id: 4, method: "ping" }, key, session)).status).toBe(
      200
    )
    const quitting = Date.now()
    await app.close()
    quit = true

    // Then the app quits in seconds, not the backend's 20s shutdown phase, the server having ended the stream
    expect(Date.now() - quitting).toBeLessThan(10_000)
    expect(await stream).toBe(200)
  } finally {
    if (!quit) await app.close()
    dirs.remove()
  }

  // And no Java process is left once the app quits
  await expect.poll(() => alive(pid!), { timeout: 20_000 }).toBe(false)
})
// </mcp>

/** What a backup of the app's database is: its file's extension, and the bytes the file starts with. */
// <sqlite>
const BACKUP = { extension: "db", magic: "SQLite format 3\0" }
// </sqlite>
// <postgres>
const BACKUP = { extension: "dump", magic: "PGDMP" }
// </postgres>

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

test("File ▸ Back up… saves the data, and File ▸ Restore… brings it back on a fresh data folder once confirmed, the old key with it, keeping a safety copy", async () => {
  // Given the app running on a data folder of its own, with an API key generated
  const first = folders()
  const backup = join(first.root, `backup.${BACKUP.extension}`)
  let app = await launch(first)
  let key: string
  try {
    await mainWindow(app)
    await choose(app, "api-key")
    const keys = await windowAt(app, "app://api-key/")
    await expect(keys.locator("#status")).toContainText("no API key")
    await keys.getByRole("button", { name: "Generate" }).click()
    await expect(keys.locator("#key")).toHaveText(/^api_[\w-]{43}$/)
    key = (await keys.locator("#key").textContent())!

    // When File ▸ Back up… is chosen, the save dialog answering a name without an extension, as GTK's leaves it
    await stubDialogs(app, join(first.root, "backup"), 0)
    await choose(app, "back-up")

    // Then the backup is saved there with the database's extension, a backup of its kind, and the app says so
    await expect
      .poll(() => boxes(app), { timeout: 30_000 })
      .toEqual(["Backed up"])
    expect(
      readFileSync(backup).subarray(0, BACKUP.magic.length).toString("latin1")
    ).toBe(BACKUP.magic)
  } finally {
    await app.close()
  }

  // Given the app relaunched on a fresh data folder, where the old key is refused
  const second = folders()
  app = await launch(second)
  try {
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
    // <sqlite>
    expect(existsSync(join(second.dataDir, "backups"))).toBe(false)
    // </sqlite>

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
    // <sqlite>
    const [copy] = readdirSync(join(second.dataDir, "backups"))
    expect(copy).toMatch(/^before-restore-[\d-]+\.db$/)
    expect(await lastDetail(app)).toContain(
      `saved as ${join(second.dataDir, "backups", copy!)}.`
    )
    // </sqlite>
    // <postgres>
    expect(await lastDetail(app)).toMatch(
      /saved as the database before_restore_\d{8}_\d{6}_\d{6} inside the app's PostgreSQL\.$/
    )
    // </postgres>
  } finally {
    await app.close()
    first.remove()
    second.remove()
  }
})

// <postgres>
/** The pid of the PostgreSQL server on the cluster in [dataDir], from its postmaster.pid, if it runs. */
function postgresPid(dataDir: string): number | undefined {
  const lock = join(dataDir, "postgres", "data", "postmaster.pid")
  if (!existsSync(lock)) return undefined
  const pid = Number(readFileSync(lock, "utf8").split("\n")[0])
  return Number.isInteger(pid) && alive(pid) ? pid : undefined
}

/** The PostgreSQL binaries the app under test runs: in the packaged app's resources, else where the backend's build put them. */
const postgresBinaries = () =>
  subject.packaged
    ? join(subject.resources, "postgres")
    : join(root, "..", "backend", "build", "postgresql")

test("the backend runs its PostgreSQL from the binaries the app ships, as its own child on the loopback address, and stops it cleanly on quit", async () => {
  onlyLinux("/proc is Linux's")
  // Given a data folder of its own, and the app launched
  const dirs = folders()
  const app = await launch(dirs)
  let pid: number | undefined
  try {
    // When the main window shows
    await mainWindow(app)
    pid = postgresPid(dirs.dataDir)
    const java = backendPid(dirs.dataDir)

    // Then PostgreSQL runs from the shipped binaries, as the backend's child, listening on 127.0.0.1 alone with no Unix socket
    expect(pid).toBeDefined()
    expect(readlinkSync(`/proc/${pid}/exe`)).toBe(
      realpathSync(join(postgresBinaries(), "bin", "postgres"))
    )
    expect(
      Number(
        readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]!.split(" ")[1]
      )
    ).toBe(java)
    const command = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0")
    expect(command).toEqual(
      expect.arrayContaining([
        "listen_addresses=127.0.0.1",
        "unix_socket_directories=",
      ])
    )
  } finally {
    // When the app quits
    await app.close()
  }

  // Then its PostgreSQL has stopped with it, by a fast shutdown of its own, never killed
  try {
    await expect.poll(() => alive(pid!), { timeout: 20_000 }).toBe(false)
    const log = readFileSync(
      join(dirs.dataDir, "postgres", "postgres.log"),
      "utf8"
    )
    expect(log).toContain("received fast shutdown request")
    expect(log).toContain("database system is shut down")
    expect(log).not.toContain("immediate shutdown")
  } finally {
    dirs.remove()
  }
})

test("data a newer major version of PostgreSQL made, as a downgraded app finds it, shows the failure window saying so, and leaves the data alone", async () => {
  // Given a data folder whose cluster a PostgreSQL newer than the app's made
  const dirs = folders()
  const cluster = join(dirs.dataDir, "postgres", "data")
  mkdirSync(cluster, { recursive: true })
  writeFileSync(join(cluster, "PG_VERSION"), "99\n")
  const app = await launch(dirs)
  try {
    // When the app starts
    const page = await failureWindow(app)

    // Then the failure window says the app can't read the data and to run the app that made it, which is untouched
    await expect(page.locator("#reason")).toContainText(
      "a version of PostgreSQL this version of the app can't read"
    )
    await expect(page.locator("#hint")).toContainText(
      "Run the version of the app that made the data"
    )
    await expect(page.locator("pre")).toContainText("made by PostgreSQL 99")
    expect(readFileSync(join(cluster, "PG_VERSION"), "utf8")).toBe("99\n")
  } finally {
    await app.close()
    dirs.remove()
  }
})

/** The major version of the PostgreSQL in [binaries], such as 18. */
const majorOf = (binaries: string) =>
  /\(PostgreSQL\) (\d+)/.exec(
    execFileSync(join(binaries, "bin", "postgres"), ["--version"], {
      encoding: "utf8",
    })
  )![1]!

/** The PostgreSQL major before the app's, which the backend's build downloads for this test. */
const previousBinaries = join(
  root,
  "..",
  "backend",
  "build",
  "postgresql-previous"
)

/** Generates an API key through Settings ▸ API key… in [app], and returns it. */
async function generateKey(app: ElectronApplication): Promise<string> {
  await app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()?.getMenuItemById("api-key")?.click()
  )
  const keys = await windowAt(app, "app://api-key/")
  await expect(keys.locator("#status")).toContainText("no API key")
  await keys.getByRole("button", { name: "Generate" }).click()
  await expect(keys.locator("#key")).toHaveText(/^api_[\w-]{43}$/)
  return (await keys.locator("#key").textContent())!
}

test("an update that brings a new major version of PostgreSQL upgrades the data behind the splash, keeping it all, and the old data goes on the start after", async () => {
  onlyLinux("the bundled PostgreSQL is Linux's")
  test.skip(
    !existsSync(join(previousBinaries, "bin", "postgres")),
    `the previous major's PostgreSQL isn't in ${previousBinaries}: scripts/e2e.ts downloads it only when it builds the app, on x86_64 Linux`
  )
  // Given data the app made on the previous major's PostgreSQL, with an API key, as the app before an update left it
  const dirs = folders()
  const previous = majorOf(previousBinaries)
  const bundled = majorOf(postgresBinaries())
  const home = join(dirs.dataDir, "postgres")
  const before = await launch(dirs, { DESKTOP_POSTGRES_DIR: previousBinaries })
  let key: string
  try {
    await mainWindow(before)
    key = await generateKey(before)
  } finally {
    await before.close()
  }
  expect(readFileSync(join(home, "data", "PG_VERSION"), "utf8").trim()).toBe(
    previous
  )

  try {
    // When the updated app, on its own PostgreSQL, starts on it
    const updated = await launch(dirs)
    try {
      await mainWindow(updated)

      // Then the splash said it was upgrading the data, the cluster is the new major's, and the key still works
      expect(readFileSync(join(dirs.logDir, "desktop.log"), "utf8")).toContain(
        `Upgrading your data to PostgreSQL ${bundled}…`
      )
      expect(
        readFileSync(join(home, "data", "PG_VERSION"), "utf8").trim()
      ).toBe(bundled)
      expect(await scriptStatus(key)).toBe(200)
      // And the old data and the old PostgreSQL are kept, for this start
      expect(
        readdirSync(home).filter((name) =>
          name.startsWith(`data.pg${previous}-`)
        )
      ).toHaveLength(1)
      expect(existsSync(join(home, "runtime", previous))).toBe(true)
    } finally {
      await updated.close()
    }

    // When the app starts again
    const again = await launch(dirs)
    try {
      await mainWindow(again)

      // Then the old data and the old PostgreSQL are gone once it is fully up, and the key still works
      await expect
        .poll(() =>
          readdirSync(home).filter((name) => name.startsWith("data.pg"))
        )
        .toEqual([])
      await expect
        .poll(() => readdirSync(join(home, "runtime")))
        .toEqual([bundled])
      expect(await scriptStatus(key)).toBe(200)
    } finally {
      await again.close()
    }
  } finally {
    dirs.remove()
  }
})
// </postgres>

/** What Electron needs of the environment to show a window, and nothing else. */
const DISPLAY_ENV = [
  "DISPLAY",
  "XAUTHORITY",
  "WAYLAND_DISPLAY",
  "XDG_RUNTIME_DIR",
  "HOME",
]

test("the packaged app runs its backend on the runtime it bundles, with the AOT cache, never on a Java of the machine's", async () => {
  onlyPackaged("the app is packaged for Linux only, and /proc is Linux's")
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
