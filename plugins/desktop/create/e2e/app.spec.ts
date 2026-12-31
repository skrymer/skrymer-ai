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
// <mcp>
import {
  generatedKey,
  INITIALIZE,
  MCP_URL,
  mcp,
  mcpHeaders,
  openedSession,
} from "./support/mcp.ts"
// </mcp>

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
// <postgres>
const onlyLinux = (why: string) => test.skip(process.platform !== "linux", why)
// </postgres>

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
  // <sqlite>
  expect(existsSync(join(dirs.dataDir, "app.db"))).toBe(true)
  // </sqlite>
  // <postgres>
  expect(existsSync(join(dirs.dataDir, "postgres", "data", "PG_VERSION"))).toBe(
    true
  )
  // </postgres>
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

// <mcp>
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

test("the backend runs its PostgreSQL from the binaries the app ships, as its own child on the loopback address, and stops it cleanly on quit", async ({
  dirs,
  launch,
}) => {
  onlyLinux("/proc is Linux's")
  // Given a data folder of its own, and the app launched
  const app = await launch()

  // When the main window shows
  await mainWindow(app)
  const pid = postgresPid(dirs.dataDir)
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

  // When the app quits
  await app.close()

  // Then its PostgreSQL has stopped with it, by a fast shutdown of its own, never killed
  await expect.poll(() => alive(pid!), { timeout: 20_000 }).toBe(false)
  const log = readFileSync(
    join(dirs.dataDir, "postgres", "postgres.log"),
    "utf8"
  )
  expect(log).toContain("received fast shutdown request")
  expect(log).toContain("database system is shut down")
  expect(log).not.toContain("immediate shutdown")
})

test("data a newer major version of PostgreSQL made, as a downgraded app finds it, shows the failure window saying so, and leaves the data alone", async ({
  dirs,
  launch,
}) => {
  // Given a data folder whose cluster a PostgreSQL newer than the app's made
  const cluster = join(dirs.dataDir, "postgres", "data")
  mkdirSync(cluster, { recursive: true })
  writeFileSync(join(cluster, "PG_VERSION"), "99\n")
  const app = await launch()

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
  const keys = await openApiKeyWindow(app)
  await expect(keys.locator("#status")).toContainText("no API key")
  await keys.getByRole("button", { name: "Generate" }).click()
  await expect(keys.locator("#key")).toHaveText(/^api_[\w-]{43}$/)
  return (await keys.locator("#key").textContent())!
}

test("an update that brings a new major version of PostgreSQL upgrades the data behind the splash, keeping it all, and the old data goes on the start after", async ({
  dirs,
  launch,
}) => {
  onlyLinux("the bundled PostgreSQL is Linux's")
  test.skip(
    !existsSync(join(previousBinaries, "bin", "postgres")),
    `the previous major's PostgreSQL isn't in ${previousBinaries}: scripts/e2e.ts downloads it only when it builds the app, on x86_64 Linux`
  )
  // Given data the app made on the previous major's PostgreSQL, with an API key, as the app before an update left it
  const previous = majorOf(previousBinaries)
  const bundled = majorOf(postgresBinaries())
  const home = join(dirs.dataDir, "postgres")
  const before = await launch({
    env: { DESKTOP_POSTGRES_DIR: previousBinaries },
  })
  await mainWindow(before)
  const key = await generateKey(before)
  await before.close()
  expect(readFileSync(join(home, "data", "PG_VERSION"), "utf8").trim()).toBe(
    previous
  )

  // When the updated app, on its own PostgreSQL, starts on it
  const updated = await launch()
  await mainWindow(updated)

  // Then the splash said it was upgrading the data, the cluster is the new major's, and the key still works
  expect(readFileSync(join(dirs.logDir, "desktop.log"), "utf8")).toContain(
    `Upgrading your data to PostgreSQL ${bundled}…`
  )
  expect(readFileSync(join(home, "data", "PG_VERSION"), "utf8").trim()).toBe(
    bundled
  )
  expect(await scriptStatus(key)).toBe(200)
  // And the old data and the old PostgreSQL are kept, for this start
  expect(
    readdirSync(home).filter((name) => name.startsWith(`data.pg${previous}-`))
  ).toHaveLength(1)
  expect(existsSync(join(home, "runtime", previous))).toBe(true)
  await updated.close()

  // When the app starts again
  const again = await launch()
  await mainWindow(again)

  // Then the old data and the old PostgreSQL are gone once it is fully up, and the key still works
  await expect
    .poll(() => readdirSync(home).filter((name) => name.startsWith("data.pg")))
    .toEqual([])
  await expect.poll(() => readdirSync(join(home, "runtime"))).toEqual([bundled])
  expect(await scriptStatus(key)).toBe(200)
})
// </postgres>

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
