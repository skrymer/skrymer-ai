import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  net,
  protocol,
  screen,
  session,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type Session,
} from "electron"
import type { ChildProcess } from "node:child_process"
import { existsSync, readdirSync, statSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import {
  API_KEY_ORIGIN,
  API_KEY_URL,
  apiKeyPage,
  apiKeyStatus,
  fromApiKeyPage,
  generateApiKey,
} from "./apikey.ts"
import {
  backupFilters,
  backupMenu,
  backupName,
  progressPage,
  withExtension,
  type Dialogs,
} from "./backup.ts"
import {
  closed,
  // <postgres>
  databaseFailure,
  glibcFailure,
  glibcReader,
  UpgradeWatch,
  // </postgres>
  healthUrl,
  healthWaitFor,
  javaArgs,
  javaFailure,
  portWait,
  running,
  signalGroup,
  spawnBackend,
  stopBackend,
  sweepGroup,
  waitForHealth,
} from "./backend.ts"
import {
  FAILURE_ORIGIN,
  FAILURE_URL,
  StartupFailure,
  failurePage,
  fromFailurePage,
  portHeldFailure,
  portTakenFailure,
  type Failure,
} from "./failure.ts"
import { lifecycle, type Running } from "./lifecycle.ts"
import { LogTail, RotatingLog } from "./log.ts"
import { menuTemplate } from "./menu.ts"
import { PAGE_CSP, splashUrl } from "./page.ts"
import {
  APP_ORIGIN,
  SCHEME,
  assetPath,
  contentType,
  forwarded,
  forwardHeaders,
  forwardUrl,
  isApiCall,
  isShellCall,
  withStyleNonce,
} from "./protocol.ts"
import { COPY, GENERATE, STATUS } from "../preload/apikey-page.ts"
import { QUIT, RESTART } from "../preload/buttons.ts"
import {
  cspFor,
  guardContents,
  spaCsp,
  styleNonce,
  webPreferences,
  withPolicy,
} from "./security.ts"
import {
  logDirFrom,
  resolveAotCache,
  resolveJar,
  settingsFrom,
  type Settings,
} from "./settings.ts"
import { bearer, tokensFor, type Tokens } from "./token.ts"
import { mainWindowSize, Windows } from "./windows.ts"

// app:// is a standard, secure scheme, so the SPA gets an origin of its own, fetch, and relative
// /api calls (https://www.electronjs.org/docs/latest/api/protocol#protocolregisterschemesasprivilegedcustomschemes).
// It must be registered before the app is ready.
protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
])

/** How many of the backend's last log lines the failure page shows. */
const TAIL_LINES = 60
// <postgres>

/** The machine's glibc version, read once, however often the backend starts. */
const runtimeGlibc = glibcReader(process.report)
// </postgres>

/** The splash, main and failure windows, and the API key window, which closes with the main one. */
const windows = new Windows<BrowserWindow>()
/** The key the API key window showed, which Copy copies and closing the window forgets. */
let shownKey: string | null = null
/**
 * The tokens of the backend this launch runs or attaches to (skrymer-ai ADR 0034): the shell adds
 * the UI's to each API call it forwards for the renderer and keeps its own for its own calls, and
 * the renderer never sees either.
 */
let tokens: Tokens = { ui: "", shell: "" }
/** The settings, resolved at each launch, before its windows open. */
let current: Settings | null = null
/** The page the failure window shows, served from app://failure. */
let failureHtml = ""
/** The backend's log, and the tail of this launch's output, for the failure page. */
let backendLog: RotatingLog | null = null
let tail = new LogTail(TAIL_LINES)
let shellLog: RotatingLog | null = null

/** Where the logs go before any settings are read: Electron's logs folder, or the override. */
const logDir = () => logDirFrom(process.env, app.getPath("logs"))

/** Says [line] on the shell's console and in desktop.log. */
function say(line: string) {
  console.log(line)
  shellLog ??= new RotatingLog(join(logDir(), "desktop.log"))
  shellLog.write(`${new Date().toISOString()} ${line}\n`)
}

/**
 * The settings from the environment; in spawn mode, the jar bootJar wrote when it names a folder,
 * and the AOT cache when a packaged app has it.
 */
function settings(): Settings {
  const read = settingsFrom(process.env, {
    userData: app.getPath("userData"),
    logs: app.getPath("logs"),
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    isPackaged: app.isPackaged,
  })
  const disk = {
    exists: existsSync,
    isDirectory: (path: string) =>
      existsSync(path) && statSync(path).isDirectory(),
    list: (path: string) => readdirSync(path),
  }
  return resolveAotCache(resolveJar(read, disk), disk)
}

/**
 * No permission is ever granted, and every response carries one policy: an app:// page keeps the one
 * serveApp gave it, with its nonce, since webRequest sees protocol.handle's responses too
 * (https://www.electronjs.org/docs/latest/api/protocol#protocolhandlescheme-handler).
 */
function harden(ses: Session) {
  ses.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false)
  )
  ses.setPermissionCheckHandler(() => false)
  ses.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: withPolicy(
        details.responseHeaders,
        details.url,
        current?.devUrl ?? null
      ),
    })
  })
}

// Every window, the splash included, is guarded with the settings resolved at launch.
app.on("web-contents-created", (_event, contents) =>
  guardContents(contents, current?.devUrl ?? null)
)

/**
 * Serves the failure page from app://failure, the API key page from app://api-key, and the built
 * SPA from app://app, forwarding its /api calls to the backend with the UI token, but never those
 * for the API key's or backup's endpoints: the backend refuses the UI token there anyway, and only
 * the API key window and the File menu reach them, through the main process, with the shell's own.
 */
function serveApp() {
  protocol.handle(SCHEME, async (request) => {
    if (request.url.startsWith(FAILURE_URL))
      return new Response(failureHtml, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": PAGE_CSP,
        },
      })
    if (request.url.startsWith(API_KEY_URL))
      return new Response(apiKeyPage(app.getName()), {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": PAGE_CSP,
        },
      })
    if (!current) return new Response("Not found", { status: 404 })
    if (isApiCall(request.url)) {
      if (isShellCall(request.url))
        return new Response("Forbidden", { status: 403 })
      const { port } = current
      // Electron can't read an empty blob in a body, such as a `new File([], …)` or an empty file sent
      // as the whole body, so that call gets the 502. An empty file picked from disk arrives in a form.
      // Reading the body here first fails the same way, and costs over twice a large upload's memory.
      return forwarded(
        () =>
          net.fetch(forwardUrl(request.url, port), {
            method: request.method,
            headers: forwardHeaders(request.headers, tokens.ui),
            body: request.body,
            duplex: "half",
          } as RequestInit),
        (reason) =>
          say(
            `Couldn't forward ${request.method} ${new URL(request.url).pathname}: ${reason}`
          )
      )
    }
    const file = assetPath(current.frontendDir, request.url, existsSync)
    if (!file) return new Response("Forbidden", { status: 403 })
    try {
      const body = await readFile(file)
      const type = contentType(file)
      // The SPA's page names a fresh style nonce, which its own policy allows (skrymer-ai ADR 0053).
      if (type.startsWith("text/html")) {
        const nonce = styleNonce()
        return new Response(withStyleNonce(body.toString("utf8"), nonce), {
          headers: {
            "Content-Type": type,
            "Content-Security-Policy": spaCsp(nonce),
          },
        })
      }
      return new Response(body, {
        headers: {
          "Content-Type": type,
          "Content-Security-Policy": cspFor(request.url, null),
        },
      })
    } catch {
      return new Response("Not found", { status: 404 })
    }
  })
}

function window(options: { show: boolean; preload?: string; large: boolean }) {
  return new BrowserWindow({
    ...(options.large
      ? mainWindowSize(screen.getPrimaryDisplay().workArea)
      : { width: 420, height: 240 }),
    show: options.show,
    frame: options.large,
    webPreferences: webPreferences({
      preload: options.preload,
      dev: current?.devUrl != null,
      args: [`--desktop-version=${app.getVersion()}`],
    }),
  })
}

const preload = (name: string) =>
  join(import.meta.dirname, `../preload/${name}.cjs`)

// Each screen opens its own window before the last closes, so the app never has none; the API key
// window goes with every screen change.
const screens = {
  splash() {
    const next = window({ show: true, large: false })
    void next.loadURL(splashUrl(app.getName(), `Starting ${app.getName()}…`))
    windows.closeAllBut(null)
    windows.set("splash", next)
  },
  async main() {
    const next = window({ show: false, preload: preload("index"), large: true })
    windows.set("main", next)
    // Closing the main window closes the API key window too, so window-all-closed quits the app.
    next.once("closed", () => {
      if (windows.get("main") === null) windows.closed("main")
    })
    next.once("ready-to-show", () => {
      next.show()
      windows.closeAllBut(next)
    })
    await next.loadURL(current?.devUrl ?? `${APP_ORIGIN}/`)
  },
  failure(failure: Failure) {
    say(`Failed: ${failure.reason}`)
    // In attach mode the backend's output went to `just up`'s terminal, not to a log of the shell's.
    const logPath =
      current?.mode === "attach"
        ? null
        : join(current?.logDir ?? logDir(), "backend.log")
    failureHtml = failurePage({
      app: app.getName(),
      failure,
      tail: tail.lines(),
      logPath,
    })
    const next = window({
      show: true,
      preload: preload("failure"),
      large: true,
    })
    void next.loadURL(FAILURE_URL)
    windows.closeAllBut(null)
    windows.set("failed", next)
  },
}

/** Opens the API key window, or brings it forward when it is open already. */
function openApiKey() {
  const open = windows.get("keys")
  if (open) return open.focus()
  const next = new BrowserWindow({
    width: 560,
    height: 380,
    title: `${app.getName()}: API key`,
    webPreferences: webPreferences({
      preload: preload("api-key"),
      dev: current?.devUrl != null,
    }),
  })
  windows.set("keys", next)
  next.once("closed", () => {
    if (windows.get("keys") === null) windows.closed("keys")
    shownKey = null
  })
  void next.loadURL(API_KEY_URL)
}

/** The main window, which the backup and restore dialogs belong to, when it is open. */
const mainWindow = () => windows.get("main")

/**
 * [show] as a sheet of the main window when it is open, so the dialog stays over it, else on its own:
 * Electron's dialogs take the parent window as an optional first argument.
 */
const withParent = <O, R>(
  show: {
    (parent: BrowserWindow, options: O): Promise<R>
    (options: O): Promise<R>
  },
  options: O
): Promise<R> => {
  const parent = mainWindow()
  return parent ? show(parent, options) : show(options)
}

/**
 * The backup and restore dialogs: Electron's own, looked up on `dialog` at each call, so the e2e
 * tests can stub them from the main process (https://www.electronjs.org/docs/latest/api/dialog).
 */
const backupDialogs: Dialogs = {
  async saveTo(defaultPath, extension) {
    const { canceled, filePath } = await withParent(dialog.showSaveDialog, {
      title: "Back up",
      defaultPath,
      filters: [backupFilters(extension)[0]!],
    })
    return canceled || !filePath ? null : withExtension(filePath, extension)
  },
  async openBackup(extension) {
    const { canceled, filePaths } = await withParent(dialog.showOpenDialog, {
      title: "Restore",
      properties: ["openFile" as const],
      filters: backupFilters(extension),
    })
    return canceled ? null : (filePaths[0] ?? null)
  },
  async confirmRestore({ message, detail }) {
    const { response } = await withParent(dialog.showMessageBox, {
      type: "warning" as const,
      buttons: ["Restore", "Cancel"],
      defaultId: 1,
      cancelId: 1,
      message,
      detail,
    })
    return response === 0
  },
  async tell({ type, message, detail }) {
    say(`${message}: ${detail}`)
    await withParent(dialog.showMessageBox, {
      type,
      message,
      detail,
      buttons: ["OK"],
    })
  },
}

/** The window that says a restore is running, over the main window, which it keeps the user out of meanwhile. */
let restoring: BrowserWindow | null = null

/**
 * File ▸ Back up… and Restore…: they ask the backend once it is healthy, the main window open, with
 * the shell's own token. A restore replaces the data under the main window, so it reloads after.
 */
const backups = backupMenu({
  dialogs: backupDialogs,
  backend: () =>
    current && mainWindow()
      ? { port: current.port, token: tokens.shell }
      : null,
  progress: {
    show() {
      const parent = mainWindow()
      restoring = new BrowserWindow({
        width: 420,
        height: 160,
        ...(parent ? { parent, modal: true } : {}),
        resizable: false,
        minimizable: false,
        closable: false,
        title: `Restoring ${app.getName()}`,
        webPreferences: webPreferences({ dev: current?.devUrl != null }),
      })
      void restoring.loadURL(progressPage(app.getName()))
    },
    hide() {
      if (restoring && !restoring.isDestroyed()) restoring.destroy()
      restoring = null
    },
  },
  reload: () => mainWindow()?.webContents.reload(),
  defaultPath: (extension) =>
    join(
      app.getPath("documents"),
      backupName(app.getName(), new Date(), extension)
    ),
})

/** Passes [child]'s output to its launch's [log], the failure page's [tail] and the shell's console. */
function capture(child: ChildProcess, log: RotatingLog, tail: LogTail) {
  for (const stream of [child.stdout, child.stderr]) {
    stream?.setEncoding("utf8")
    stream?.on("data", (chunk: string) => {
      log.write(chunk)
      tail.push(chunk)
      process.stdout.write(chunk)
    })
  }
}

/** Kills [child]'s process group if the app gets past before-quit, such as by app.exit, while it runs. */
function killOnExit(child: ChildProcess) {
  const kill = () => signalGroup(child, "SIGKILL")
  app.on("will-quit", kill)
  process.on("exit", kill)
  child.once("exit", () => {
    app.off("will-quit", kill)
    process.off("exit", kill)
  })
}

/** A backend in attach mode belongs to `just up`, so the shell neither stops it nor watches it exit: DevTools restarts it. */
const attached: Running = { stop: async () => {}, onExit: () => {} }

/**
 * Starts the backend, or attaches to one, and resolves once it is healthy. A backend spawned for a
 * start that fails, or that [signal] calls off because the app is quitting, is stopped first.
 */
async function start(signal: AbortSignal): Promise<Running> {
  // Nothing of an earlier launch may show on this one's failure page, whatever fails first.
  backendLog?.close()
  backendLog = null
  tail = new LogTail(TAIL_LINES)
  current = null
  const resolved = settings()
  tokens = tokensFor(resolved.mode)
  current = resolved
  const url = healthUrl(resolved.port)
  const progress = (elapsed: number) =>
    say(
      `Waiting for the backend at ${url}: ${Math.round(elapsed / 1000)}s${resolved.mode === "attach" ? " (is just up running it?)" : ""}`
    )
  const quitting = () => (signal.aborted ? "the app is quitting" : null)
  if (resolved.mode === "attach") {
    await waitForHealth(url, {
      ...healthWaitFor("attach"),
      failed: quitting,
      progress,
      headers: bearer(tokens.shell),
    })
    return attached
  }
  // There's no other port to fall back to: scripts and AI clients rely on this one.
  const holder = await portWait(resolved.port, {
    signal,
    onWait: () =>
      say(`Waiting for port ${resolved.port}, which a connection holds`),
  })
  if (holder)
    throw new StartupFailure(
      (holder === "connection" ? portHeldFailure : portTakenFailure)(
        resolved.port
      )
    )
  // <postgres>
  // The bundled PostgreSQL needs a glibc as new as the one it was built on, which Linux alone has.
  if (process.platform === "linux") {
    const glibc = glibcFailure(runtimeGlibc())
    if (glibc) throw new StartupFailure(glibc)
  }
  // </postgres>
  signal.throwIfAborted()
  const log = new RotatingLog(join(resolved.logDir, "backend.log"))
  backendLog = log
  log.write(
    `--- ${new Date().toISOString()} ${resolved.java} ${javaArgs(resolved).join(" ")}\n`
  )
  const child = spawnBackend(resolved.java, javaArgs(resolved), tokens)
  killOnExit(child)
  // Whatever the backend started goes with it, however it ends: a crash leaves nothing running. The
  // sweep's one owner: stopBackend leaves it to this handler.
  child.once("exit", () => sweepGroup(child))
  capture(child, log, tail)
  // <postgres>
  const upgrade = new UpgradeWatch()
  child.stdout?.on("data", (chunk: string) => upgrade.push(chunk))
  // </postgres>
  const ended = closed(child)
  let spawnError: Error | null = null
  let exited: string | null = null
  child.once("error", (error) => (spawnError = error))
  void ended.then(
    () =>
      (exited = `the backend exited (${child.signalCode ?? child.exitCode}) before it was healthy`)
  )
  try {
    await waitForHealth(url, {
      ...healthWaitFor("spawn"),
      failed: () => quitting() ?? (spawnError ? spawnError.message : exited),
      progress,
      headers: bearer(tokens.shell),
      // <postgres>
      // An upgrade of the data to a new PostgreSQL takes as long as the data is large: the splash
      // says so, and the wait outlasts it while the backend's heartbeats say it runs (skrymer-ai ADR 0038).
      // An upgrade begun and ended within one health request still holds the deadline off, by when it was last heard.
      busy: () => {
        const major = upgrade.upgradingTo()
        return {
          doing:
            major === null
              ? null
              : `Upgrading your data to PostgreSQL ${major}…`,
          lastAt: upgrade.lastHeard(),
        }
      },
      onBusy: (doing) => {
        if (doing) say(doing)
        const shown = doing ?? `Starting ${app.getName()}…`
        void windows.get("splash")?.loadURL(splashUrl(app.getName(), shown))
      },
      // </postgres>
    })
  } catch (error) {
    await stopBackend(child)
    signal.throwIfAborted()
    if (spawnError)
      throw new StartupFailure(
        javaFailure(resolved.java, spawnError, resolved.bundled)
      )
    // <postgres>
    const database = databaseFailure(child.exitCode, resolved.dataDir)
    if (database) throw new StartupFailure(database)
    // </postgres>
    throw error
  }
  say(`The backend is healthy at ${url}`)
  return running(child, stopBackend, ended)
}

const life = lifecycle({ screens, start })

/** Acts on [event] only when it came from the failure page (https://www.electronjs.org/docs/latest/tutorial/security#17-validate-the-sender-of-all-ipc-messages). */
const fromFailure = (event: IpcMainEvent) =>
  fromFailurePage(event, windows.get("failed")?.webContents ?? null)

ipcMain.on(RESTART, (event) => {
  if (!fromFailure(event))
    return say(`Ignored ${RESTART} from outside ${FAILURE_ORIGIN}`)
  say("Restarting")
  void life.restart()
})
ipcMain.on(QUIT, (event) => {
  if (!fromFailure(event))
    return say(`Ignored ${QUIT} from outside ${FAILURE_ORIGIN}`)
  app.quit()
})

/** Acts on [event] only when it came from the API key page, the window open. */
function fromKeyPage(event: IpcMainInvokeEvent, channel: string) {
  if (fromApiKeyPage(event, windows.get("keys")?.webContents ?? null)) return
  say(`Refused ${channel} from outside ${API_KEY_ORIGIN}`)
  throw new Error(`${channel} is answered only for the API key window`)
}

/** The running backend's port, else a failure the API key page shows. */
function backendPort() {
  if (!current) throw new Error("the backend isn't running")
  return current.port
}

ipcMain.handle(STATUS, (event) => {
  fromKeyPage(event, STATUS)
  return apiKeyStatus(backendPort(), tokens.shell)
})
ipcMain.handle(GENERATE, async (event) => {
  fromKeyPage(event, GENERATE)
  const made = await generateApiKey(backendPort(), tokens.shell)
  say(`Generated the API key starting ${made.prefix}`)
  shownKey = made.key
  return made
})
ipcMain.handle(COPY, (event) => {
  fromKeyPage(event, COPY)
  if (shownKey) clipboard.writeText(shownKey)
})

/**
 * Stops the backend before the app quits, whichever way it quits: the app's life hands it over,
 * running or still starting, and the quit waits for it to stop.
 */
function stopOnQuit() {
  let stopping = false
  let stopped = false
  app.on("before-quit", (event) => {
    if (stopped) return
    const backend = life.release()
    if (!backend && !stopping) return
    event.preventDefault()
    if (stopping || !backend) return
    stopping = true
    void backend.stop().finally(() => {
      stopped = true
      app.quit()
    })
  })
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(signal, () => app.quit())
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on("second-instance", () => {
    // The main window is hidden until it is ready to show, behind the splash.
    const shown = windows.shown()
    if (!shown) return
    say("A second launch focused the running window")
    if (shown.isMinimized()) shown.restore()
    shown.focus()
  })
  stopOnQuit()
  app.on("window-all-closed", () => app.quit())
  app.whenReady().then(() => {
    harden(session.defaultSession)
    serveApp()
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        menuTemplate({
          openApiKey,
          backUp: () => void backups.backUp(),
          restore: () => void backups.restore(),
          mac: process.platform === "darwin",
        })
      )
    )
    return life.launch()
  })
}
