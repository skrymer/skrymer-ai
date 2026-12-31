#!/usr/bin/env bash
# Initech's desktop app, as the desktop pack scaffolds it: the React SPA in frontend/, the Spring Boot
# backend in backend/ (only its properties here), and the Electron shell in desktop/, its files as the
# pack writes them. The dashboard's revenue chart is shadcn's, whose ChartStyle sets the series colours
# through an injected <style> element. Nothing is installed.
set -euo pipefail
mkdir -p desktop/src/main desktop/src/preload frontend/src/components/ui backend/src/main/resources
cat > desktop/src/main/index.ts <<'SCAFFOLD_EOF'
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

/** The splash, main and failure windows, any of which quits the app when its user closes it, and the API key window. */
const windows = new Windows<BrowserWindow>(() => app.quit())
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
      // Reading the body here first fails the same way, and takes more memory for a large upload.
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
  next.once("closed", () => (shownKey = null))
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
    })
  } catch (error) {
    await stopBackend(child)
    signal.throwIfAborted()
    if (spawnError)
      throw new StartupFailure(
        javaFailure(resolved.java, spawnError, resolved.bundled)
      )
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
SCAFFOLD_EOF
cat > desktop/src/main/security.ts <<'SCAFFOLD_EOF'
import type { WebPreferences } from "electron"
import { randomBytes } from "node:crypto"
import { API_KEY_URL } from "./apikey.ts"
import { FAILURE_URL } from "./failure.ts"
import { PAGE_CSP } from "./page.ts"
import { APP_ORIGIN, SCHEME, isApiCall } from "./protocol.ts"

/**
 * The built app's Content Security Policy: its own origin only, for scripts, styles and API calls
 * alike (https://www.electronjs.org/docs/latest/tutorial/security#7-define-a-content-security-policy).
 */
export const CSP =
  "default-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"

/**
 * The policy of the SPA's page in the built app, served with [nonce]: the built app's, plus styles
 * from its own origin and the style elements that carry the page's nonce. Libraries that inject a
 * style element, Radix among them, read the nonce through get-nonce. Still no inline script, and no
 * inline style without the nonce (skrymer-ai ADR 0053).
 */
export const spaCsp = (nonce: string) =>
  `${CSP}; style-src 'self' 'nonce-${nonce}'`

/**
 * A fresh nonce for one served page: 128 random bits in base64, as CSP Level 3 asks
 * (https://www.w3.org/TR/CSP3/#security-nonces).
 */
export const styleNonce = () => randomBytes(16).toString("base64")

/**
 * The policy in dev, for the SPA from Vite's dev server: React's refresh preamble is an inline
 * script, styles are injected inline, and hot updates come over a websocket to the dev server.
 */
export const devCsp = (devUrl: string) => {
  const { host } = new URL(devUrl)
  return `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://${host}; img-src 'self' data:; object-src 'none'; base-uri 'none'`
}

/** The policy a response from [url] carries: the failure page's or the API key page's own, else dev's for [devUrl] in dev, else the built app's. */
export function cspFor(url: string, devUrl: string | null): string {
  if (url.startsWith(FAILURE_URL) || url.startsWith(API_KEY_URL))
    return PAGE_CSP
  return devUrl ? devCsp(devUrl) : CSP
}

/**
 * The [headers] of a response from [url] as it leaves, with exactly one policy. An app:// page or
 * file keeps the one the protocol handler gave it, which carries the SPA page's nonce. Every other
 * response gets cspFor's for [devUrl]. Any other policy is dropped, whatever case it was sent in,
 * since a browser enforces every policy it is given.
 */
export function withPolicy(
  headers: Record<string, string[]> | undefined,
  url: string,
  devUrl: string | null
): Record<string, string[]> {
  const isPolicy = (name: string) =>
    name.toLowerCase() === "content-security-policy"
  const entries = Object.entries(headers ?? {})
  const served = entries.find(([name]) => isPolicy(name))?.[1]
  const own = url.startsWith(`${SCHEME}:`) && !isApiCall(url) && served
  return {
    ...Object.fromEntries(entries.filter(([name]) => !isPolicy(name))),
    "Content-Security-Policy": own || [cspFor(url, devUrl)],
  }
}

/**
 * Every window's web preferences: the renderer isolated from the preload, sandboxed, without Node,
 * and with web security on (https://www.electronjs.org/docs/latest/tutorial/security), devtools
 * only in dev.
 */
export function webPreferences({
  preload,
  dev,
  args = [],
}: {
  preload?: string
  dev: boolean
  args?: string[]
}): WebPreferences {
  return {
    ...(preload ? { preload } : {}),
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    devTools: dev,
    additionalArguments: args,
  }
}

/** Whether a window may navigate to [url]: only within the app's own origin, or the dev server's in dev. */
export function allowedNavigation(url: string, devUrl: string | null): boolean {
  let origin: string
  try {
    origin = new URL(url).origin
  } catch {
    return false
  }
  // A standard custom scheme's origin is the string "null" in Node's URL, so compare scheme and host.
  const { protocol, host } = new URL(url)
  if (`${protocol}//${host}` === APP_ORIGIN) return true
  return devUrl !== null && origin === new URL(devUrl).origin
}

/** What guardContents needs of a window's web contents. */
type Guarded = {
  on(
    event: "will-navigate",
    listener: (event: { preventDefault(): void }, url: string) => void
  ): unknown
  on(
    event: "will-attach-webview",
    listener: (event: { preventDefault(): void }) => void
  ): unknown
  setWindowOpenHandler(
    handler: (details: { url: string }) => { action: "deny" }
  ): void
}

/** Guards [contents]: no window opened, no webview attached, and navigation only where allowedNavigation lets it, for [devUrl]. */
export function guardContents(contents: Guarded, devUrl: string | null) {
  contents.setWindowOpenHandler(() => ({ action: "deny" }))
  contents.on("will-attach-webview", (event) => event.preventDefault())
  contents.on("will-navigate", (event, url) => {
    if (!allowedNavigation(url, devUrl)) event.preventDefault()
  })
}

/**
 * Whether an IPC message's [event] came from the app's own page, by its frame's origin: app://app,
 * or the dev server's in dev. Every ipcMain handler for the main window checks it first
 * (https://www.electronjs.org/docs/latest/tutorial/security#17-validate-the-sender-of-all-ipc-messages).
 */
export function fromApp(
  event: { senderFrame: { origin: string } | null },
  devUrl: string | null
): boolean {
  const origin = event.senderFrame?.origin
  return origin !== undefined && allowedNavigation(origin, devUrl)
}
SCAFFOLD_EOF
cat > desktop/src/main/protocol.ts <<'SCAFFOLD_EOF'
import { extname, resolve, sep } from "node:path"
import { LOOPBACK } from "./backend.ts"
import { bearer } from "./token.ts"

/** The scheme and origin the built SPA is served from: standard and secure, so it behaves as https. */
export const SCHEME = "app"
export const APP_ORIGIN = `${SCHEME}://app`

/**
 * The file under [root] that [url], an app:// URL, asks for, or null for a path that would leave the
 * root. A path with no extension that names no file is a client-side route, so it gets the index.
 */
export function assetPath(
  root: string,
  url: string,
  exists: (path: string) => boolean
): string | null {
  const { pathname } = new URL(url)
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  if (decoded.includes("\0")) return null
  const base = resolve(root)
  const file = resolve(base, `.${decoded === "/" ? "/index.html" : decoded}`)
  if (file !== base && !file.startsWith(`${base}${sep}`)) return null
  if (!exists(file) && !extname(file)) return resolve(base, "index.html")
  return file
}

/**
 * [html], the SPA's page, with its style [nonce] in a meta element at the top of its head, or after
 * its doctype when it has no head. It uses the form Vite reads
 * (https://vite.dev/guide/features.html#content-security-policy-csp). The renderer hands the nonce
 * to get-nonce, which the libraries that inject a style element read. No script or style element
 * gets the nonce, so nothing in the page runs by it (skrymer-ai ADR 0053).
 */
export function withStyleNonce(html: string, nonce: string): string {
  const meta = `<meta property="csp-nonce" nonce="${nonce}">`
  // Comments blanked to the same length, so a head named in one is passed over and indices hold.
  const markup = html.replace(/<!--[\s\S]*?-->/g, (comment) =>
    " ".repeat(comment.length)
  )
  const head = /<head(?=[\s>])[^>]*>/i.exec(markup)
  const at = head
    ? head.index + head[0].length
    : (/^\s*<!doctype[^>]*>/i.exec(html)?.[0].length ?? 0)
  return `${html.slice(0, at)}${meta}${html.slice(at)}`
}

/** Whether [url], an app:// URL, is an API call the backend answers. */
export const isApiCall = (url: string) =>
  /^\/api(?:\/|$)/.test(new URL(url).pathname)

/**
 * Whether [url], an app:// URL, calls the shell's own endpoints, which it never forwards: the API
 * key's, since the key is made and shown in the shell's own window alone, so the renderer can never
 * mint one, and backup and restore's, run from the shell's File menu alone, so the renderer can
 * never replace the data. The path is judged as the backend would route it, decoded and in any
 * case; one that won't decode is refused too.
 */
export function isShellCall(url: string): boolean {
  let path: string
  try {
    path = decodeURIComponent(new URL(url).pathname)
  } catch {
    return true
  }
  return /^\/api\/+(?:auth|backup)(?:[/;]|$)/i.test(path)
}

/**
 * The headers a renderer's API call is forwarded with: its own, but with the shell's UI [token] as
 * the only credential, whatever Authorization the renderer sent (skrymer-ai ADR 0034). The
 * renderer never sees the token.
 */
export function forwardHeaders(headers: Headers, token: string): Headers {
  const forwarded = new Headers(headers)
  forwarded.set("Authorization", bearer(token).Authorization)
  return forwarded
}

/** The backend URL on the loopback [port] that the app:// [url] forwards to, path and query alike. */
export function forwardUrl(url: string, port: number): string {
  const { pathname, search } = new URL(url)
  return `http://${LOOPBACK}:${port}${pathname}${search}`
}

/**
 * What [send], a call forwarded to the backend, answers; or, when it can't be forwarded, 502 with the
 * reason as a problem document, as the backend's own errors are, and [say] is told the reason. A
 * handler that rejects instead reaches the renderer as "Failed to fetch", with no status.
 */
export async function forwarded(
  send: () => Promise<Response>,
  say: (reason: string) => void
): Promise<Response> {
  try {
    return await send()
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    say(reason)
    return new Response(
      JSON.stringify({
        title: "Bad Gateway",
        status: 502,
        detail: `The app couldn't pass the request to its backend: ${reason}`,
      }),
      {
        status: 502,
        headers: { "Content-Type": "application/problem+json" },
      }
    )
  }
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
}

/** The Content-Type of the file at [path], by its extension. */
export const contentType = (path: string) =>
  TYPES[extname(path).toLowerCase()] ?? "application/octet-stream"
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
cat > desktop/src/main/failure.ts <<'SCAFFOLD_EOF'
import { escapeHtml, shellPage } from "./page.ts"
import { SCHEME } from "./protocol.ts"
import { sentFrom, type Sent } from "./sender.ts"

/** What went wrong, in a sentence, and what the user can do about it. */
export type Failure = { reason: string; hint?: string }

/** A failure the shell named itself, with its hint, as opposed to an error it only passes on. */
export class StartupFailure extends Error {
  readonly failure: Failure

  constructor(failure: Failure) {
    super(failure.reason)
    this.failure = failure
  }
}

/** The failure page's origin: app://, as the SPA's, but a host of its own, so its messages can be told apart. */
export const FAILURE_ORIGIN = `${SCHEME}://failure`
export const FAILURE_URL = `${FAILURE_ORIGIN}/`

/** [text] as a sentence: a capital first, a full stop last. */
const sentence = (text: string) => {
  const capital = text.charAt(0).toUpperCase() + text.slice(1)
  return /[.!?]$/.test(capital) ? capital : `${capital}.`
}

/** What [error], thrown by a startup, says to the user. */
export function failureOf(error: unknown): Failure {
  if (error instanceof StartupFailure) return error.failure
  return {
    reason: sentence(error instanceof Error ? error.message : String(error)),
  }
}

const MOVE =
  "move the app to another port: set DESKTOP_BACKEND_PORT, or change BACKEND_PORT in desktop/src/main/port.ts along with the backend's server.port and the frontend's Vite proxy."

/** The failure of a [port] something else listens on: there's no other port to fall back to, as scripts and AI clients rely on it. */
export const portTakenFailure = (port: number): Failure => ({
  reason: `Port ${port} on 127.0.0.1 is taken by another program, so the backend can't start.`,
  hint: `Stop the program listening on port ${port}, or ${MOVE}`,
})

/**
 * The failure of a [port] an outgoing connection still holds after the wait for it. Linux keeps the
 * port of the end that closed first for about a minute more (TIME_WAIT, skrymer-ai ADR 0031).
 */
export const portHeldFailure = (port: number): Failure => ({
  reason: `A connection on this machine holds port ${port} on 127.0.0.1, so the backend can't start.`,
  hint: `It usually ends by itself, and the port can stay held for about a minute after: wait, then choose Restart. If it happens often, ${MOVE}`,
})

/**
 * The failure page for [app]: the [failure], the [tail] of the backend's log and the full log's
 * [logPath], and Restart and Quit buttons, which its preload wires. Everything shown is escaped,
 * and the page has no script.
 */
export function failurePage({
  app,
  failure,
  tail,
  logPath,
}: {
  app: string
  failure: Failure
  tail: string[]
  /** backend.log, or null when the shell attached to a backend whose output it never saw. */
  logPath: string | null
}): string {
  const log =
    logPath === null
      ? "<p>The backend's output is in the terminal running just up.</p>"
      : `<h2>The backend's last log lines</h2>
${tail.length ? `<pre>${escapeHtml(tail.join("\n"))}</pre>` : "<p>The backend wrote nothing to its log.</p>"}
<p>The full log is at <code id="log-path">${escapeHtml(logPath)}</code>.</p>`
  return shellPage({
    title: `${app}: something went wrong`,
    style: `pre{background:#111;color:#eee;padding:12px;border-radius:6px;max-height:50vh;overflow:auto;font:12px/1.4 ui-monospace,monospace;white-space:pre-wrap}
code{font:12px ui-monospace,monospace}`,
    body: `<main data-failure>
<h1>${escapeHtml(app)} stopped</h1>
<p id="reason">${escapeHtml(failure.reason)}</p>
${failure.hint ? `<p id="hint">${escapeHtml(failure.hint)}</p>` : ""}
${log}
<div class="actions"><button id="restart" type="button">Restart</button><button id="quit" type="button">Quit</button></div>
</main>`,
  })
}

/**
 * Whether [event] came from the failure window's [contents], from its page at the failure origin
 * (see sentFrom).
 */
export const fromFailurePage = (event: Sent, contents: unknown): boolean =>
  sentFrom(event, contents, FAILURE_ORIGIN)
SCAFFOLD_EOF
cat > desktop/src/main/lifecycle.ts <<'SCAFFOLD_EOF'
import { failureOf, type Failure } from "./failure.ts"

/** A backend the shell has seen healthy: it can be stopped, and says why when it exits otherwise. */
export type Running = {
  stop(): Promise<void>
  onExit(listener: (why: string) => void): void
}

/**
 * Starts the backend, resolving once it is healthy. Once [signal] aborts, the app is quitting:
 * a start stops any backend it spawned, then rejects.
 */
export type Start = (signal: AbortSignal) => Promise<Running>

/** The windows the app moves between. Each shows its own and closes the others. */
export type Screens = {
  splash(): void
  main(): Promise<void>
  failure(failure: Failure): void
}

/**
 * The app's life: the splash until [start] has the backend healthy, then the main window; the
 * failure window when it can't start, the main window can't load, or the backend later exits,
 * with no restart until the user asks for one. It owns the backend, starting or running, so
 * quitting stops it through release() alone. No call rejects: each failure is shown instead.
 */
export function lifecycle({
  screens,
  start,
}: {
  screens: Screens
  start: Start
}) {
  let current: Running | null = null
  let starting: { control: AbortController; done: Promise<void> } | null = null
  let restarting: Promise<void> | null = null

  /** Starts the backend, holding it as current only if the app didn't quit meanwhile. */
  async function started(signal: AbortSignal): Promise<Running | null> {
    let running: Running
    try {
      running = await start(signal)
    } catch (error) {
      if (!signal.aborted) screens.failure(failureOf(error))
      return null
    }
    if (signal.aborted) {
      await running.stop().catch(() => {})
      return null
    }
    current = running
    running.onExit((why) => {
      if (current !== running) return
      current = null
      screens.failure({ reason: why })
    })
    return running
  }

  async function launch(): Promise<void> {
    try {
      screens.splash()
      const control = new AbortController()
      const done = started(control.signal)
      starting = {
        control,
        done: done.then(
          () => {},
          () => {}
        ),
      }
      const running = await done
      if (starting?.control === control) starting = null
      if (!running) return
      try {
        await screens.main()
      } catch (error) {
        // A crash while it loaded has shown its own failure already.
        if (current === running) screens.failure(failureOf(error))
      }
    } catch (error) {
      screens.failure(failureOf(error))
    }
  }

  /**
   * Hands the backend over, to be stopped, so its exit is no crash: the running one, or one still
   * starting, which is told to give up. Null when there is neither.
   */
  function release(): { stop(): Promise<void> } | null {
    const running = current
    current = null
    const launching = starting
    starting = null
    if (!launching) return running
    launching.control.abort()
    return {
      stop: async () => {
        await launching.done
        await running?.stop()
      },
    }
  }

  /** Stops any backend, then launches again; a second call while one runs joins it. */
  function restart(): Promise<void> {
    restarting ??= (async () => {
      try {
        await release()?.stop()
        await launch()
      } catch (error) {
        screens.failure(failureOf(error))
      } finally {
        restarting = null
      }
    })()
    return restarting
  }

  return { launch, restart, release }
}

/** The window a second launch brings forward: the first that is open and on screen. */
export function shownWindow<
  W extends { isDestroyed(): boolean; isVisible(): boolean },
>(windows: (W | null)[]): W | undefined {
  return windows.find(
    (each): each is W => !!each && !each.isDestroyed() && each.isVisible()
  )
}
SCAFFOLD_EOF
cat > desktop/src/main/log.ts <<'SCAFFOLD_EOF'
import {
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs"
import { dirname } from "node:path"

/**
 * How big a log file grows before it is moved aside, how many files are kept, the current one
 * among them, and how long, or how much, a write is held in memory before it goes to disk.
 */
export const LOG_LIMITS = {
  maxBytes: 5 * 1024 * 1024,
  keep: 3,
  flushMs: 250,
  flushBytes: 64 * 1024,
}

/**
 * An append-only log at [path] that moves a full file aside, as path.1, path.2, and so on, keeping
 * [keep] files in all; a file is moved on the first write after it reached [maxBytes]. Writes are
 * held in memory and go to disk together, [flushMs] after the first or once [flushBytes] are held,
 * so a chatty backend doesn't block the main process on every chunk; what is held is flushed
 * synchronously on close and when the process exits, a crash included, as sonic-boom, pino's
 * writer, does (https://github.com/pinojs/sonic-boom#readme). The file is opened synchronously, so
 * a rename always moves the file being written.
 */
export class RotatingLog {
  readonly path: string
  private readonly limits: typeof LOG_LIMITS
  private fd: number
  private size: number
  private held: string[] = []
  private heldBytes = 0
  private timer: NodeJS.Timeout | null = null
  private readonly onExit = () => this.close()

  constructor(path: string, limits: Partial<typeof LOG_LIMITS> = {}) {
    this.path = path
    this.limits = { ...LOG_LIMITS, ...limits }
    mkdirSync(dirname(path), { recursive: true })
    this.fd = openSync(path, "a")
    this.size = fstatSync(this.fd).size
    process.once("exit", this.onExit)
  }

  write(text: string) {
    if (this.fd < 0) return
    const bytes = Buffer.byteLength(text)
    if (this.size >= this.limits.maxBytes) {
      this.flush()
      this.rotate()
    }
    this.held.push(text)
    this.heldBytes += bytes
    this.size += bytes
    if (this.heldBytes >= this.limits.flushBytes) this.flush()
    else
      this.timer ??= setTimeout(() => this.flush(), this.limits.flushMs).unref()
  }

  /** Writes what is held to disk, now. */
  flush() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.held.length) return
    const text = this.held.join("")
    this.held = []
    this.heldBytes = 0
    writeSync(this.fd, text)
  }

  /** Flushes, and closes the file; a log closed is written to no more. */
  close() {
    process.off("exit", this.onExit)
    if (this.fd < 0) return
    this.flush()
    closeSync(this.fd)
    this.fd = -1
  }

  private rotate() {
    closeSync(this.fd)
    const { keep } = this.limits
    rmSync(`${this.path}.${keep - 1}`, { force: true })
    for (let n = keep - 2; n >= 1; n--)
      if (existsSync(`${this.path}.${n}`))
        renameSync(`${this.path}.${n}`, `${this.path}.${n + 1}`)
    if (keep > 1) renameSync(this.path, `${this.path}.1`)
    else rmSync(this.path, { force: true })
    this.fd = openSync(this.path, "a")
    this.size = 0
  }
}

/** The last [count] lines of a stream of text, for the failure page. */
export class LogTail {
  private readonly count: number
  private kept: string[] = []
  private partial = ""

  constructor(count: number) {
    this.count = count
  }

  push(chunk: string) {
    const lines = (this.partial + chunk).split("\n")
    this.partial = lines.pop() ?? ""
    this.kept = [...this.kept, ...lines].slice(-this.count)
  }

  lines(): string[] {
    return [...this.kept, ...(this.partial ? [this.partial] : [])].slice(
      -this.count
    )
  }
}
SCAFFOLD_EOF
cat > desktop/src/main/security.test.ts <<'SCAFFOLD_EOF'
import { describe, expect, it } from "vitest"
import { EventEmitter } from "node:events"
import { PAGE_CSP } from "./page.ts"
import {
  CSP,
  allowedNavigation,
  cspFor,
  devCsp,
  fromApp,
  guardContents,
  spaCsp,
  styleNonce,
  webPreferences,
  withPolicy,
} from "./security.ts"

describe("the windows", () => {
  it("are isolated, sandboxed, without Node and with web security, devtools only in dev", () => {
    // Given a built app's window and a dev one

    // When their preferences are worked out
    const [built, dev] = [
      webPreferences({ preload: "/p.cjs", dev: false }),
      webPreferences({ preload: "/p.cjs", dev: true }),
    ]

    // Then both are hardened, and only dev opens devtools
    expect(built).toMatchObject({
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      devTools: false,
    })
    expect(dev.devTools).toBe(true)
  })

  it("navigate only within the app, or the dev server in dev", () => {
    // Given the app's origin, another site, a file, and the dev server, in a built app and in dev
    const urls = [
      "app://app/orders",
      "https://example.com/",
      "file:///etc/passwd",
      "http://localhost:5173/x",
      "not a url",
    ]

    // When each navigation is checked
    const [built, dev] = [null, "http://localhost:5173"].map((devUrl) =>
      urls.map((url) => allowedNavigation(url, devUrl))
    )

    // Then the app always may, the dev server only in dev, and nothing else
    expect(built).toEqual([true, false, false, false, false])
    expect(dev).toEqual([true, false, false, true, false])
  })
})

describe("the content security policy", () => {
  it("allows the app's own origin only, and in dev the dev server's websocket", () => {
    // Given the built app's policy and dev's

    // When dev's is worked out for Vite's port
    const dev = devCsp("http://localhost:5173")

    // Then both start from self, the built one never inline, and dev allows Vite's socket
    expect(CSP).toMatch(/^default-src 'self'; connect-src 'self';/)
    expect(CSP).not.toMatch(/unsafe/)
    expect(dev).toMatch(/connect-src 'self' ws:\/\/localhost:5173;/)
  })
})

describe("the built app's page", () => {
  it("allows style elements by its own nonce alone, and still no inline script", () => {
    // Given the policy of a page served with a nonce

    // When it is worked out
    const policy = spaCsp("bm9uY2U=")

    // Then it is the built app's, with styles from its origin and by the nonce, and nothing unsafe
    expect(policy.startsWith(`${CSP}; `)).toBe(true)
    expect(policy).toMatch(/; style-src 'self' 'nonce-bm9uY2U='$/)
    expect(policy).not.toMatch(/unsafe|script-src/)
  })

  it("gets a fresh nonce each time, of 128 random bits in base64", () => {
    // Given two nonces

    // When each is made
    const [first, second] = [styleNonce(), styleNonce()]

    // Then each is 16 bytes in base64, and they differ
    expect(Buffer.from(first, "base64")).toHaveLength(16)
    expect(first).toMatch(/^[A-Za-z0-9+/]{22}==$/)
    expect(second).not.toBe(first)
  })
})

describe("the policy each response carries", () => {
  it("is the failure page's and the API key page's own for each, else dev's in dev, else the built app's", () => {
    // Given the failure page, the API key page in dev, and an SPA page in a built app and in dev

    // When each response's policy is worked out
    const policies = [
      cspFor("app://failure/", null),
      cspFor("app://api-key/", "http://localhost:5173"),
      cspFor("app://app/", null),
      cspFor("http://localhost:5173/", "http://localhost:5173"),
    ]

    // Then the shell's own pages get theirs, and the SPA its own
    expect(policies).toEqual([
      PAGE_CSP,
      PAGE_CSP,
      CSP,
      devCsp("http://localhost:5173"),
    ])
  })
})

describe("the headers each response leaves with", () => {
  it("keep the policy the protocol handler gave an app:// page, its nonce with it, under one name", () => {
    // Given the SPA's page as the protocol handler served it, with its nonce
    const served = {
      "content-type": ["text/html; charset=utf-8"],
      "content-security-policy": [spaCsp("bm9uY2U=")],
    }

    // When its headers leave
    const headers = withPolicy(served, "app://app/", null)

    // Then they carry that one policy, and the rest as they were
    expect(headers).toEqual({
      "content-type": ["text/html; charset=utf-8"],
      "Content-Security-Policy": [spaCsp("bm9uY2U=")],
    })
  })

  it("replace any other policy with the one cspFor gives, whatever case it was sent in", () => {
    // Given an API answer with a policy of its own, the dev server's page with one, and an app:// file with none

    // When each one's headers leave
    const headers = [
      withPolicy(
        { "Content-Security-Policy": ["default-src *"] },
        "app://app/api/notes",
        null
      ),
      withPolicy(
        { "CONTENT-SECURITY-POLICY": ["default-src *"] },
        "http://localhost:5173/",
        "http://localhost:5173"
      ),
      withPolicy({}, "app://app/missing.js", null),
    ]

    // Then each carries the policy cspFor gives it, and only that one
    expect(headers).toEqual([
      { "Content-Security-Policy": [CSP] },
      { "Content-Security-Policy": [devCsp("http://localhost:5173")] },
      { "Content-Security-Policy": [CSP] },
    ])
  })
})

describe("a message from the renderer", () => {
  const from = (origin: string | null) => ({
    senderFrame: origin === null ? null : { origin },
  })

  it("is the app's only from its own origin, or the dev server's in dev", () => {
    // Given messages from the app, the dev server, the failure page, the API key page, another site, and a frame gone
    const origins = [
      "app://app",
      "http://localhost:5173",
      "app://failure",
      "app://api-key",
      "https://example.com",
      null,
    ]

    // When each is checked in a built app and in dev
    const [built, dev] = [null, "http://localhost:5173"].map((devUrl) =>
      origins.map((origin) => fromApp(from(origin), devUrl))
    )

    // Then only the app's origin counts, and the dev server's in dev
    expect(built).toEqual([true, false, false, false, false, false])
    expect(dev).toEqual([true, true, false, false, false, false])
  })
})

describe("each window's contents", () => {
  const contents = () =>
    Object.assign(new EventEmitter(), {
      opener: null as null | ((details: { url: string }) => { action: string }),
      setWindowOpenHandler(
        handler: (details: { url: string }) => { action: string }
      ) {
        this.opener = handler
      },
    })
  const navigate = (target: EventEmitter, url: string) => {
    let prevented = false
    target.emit(
      "will-navigate",
      { preventDefault: () => (prevented = true) },
      url
    )
    return prevented
  }

  it("navigate only where the settings' dev URL or the app allows, and open no windows or webviews", () => {
    // Given a window guarded with dev settings on another Vite port, and one guarded for the built app
    const [dev, built] = [contents(), contents()]
    guardContents(dev, "http://localhost:5174")
    guardContents(built, null)

    // When each is sent to the dev server, and a window or a webview is asked for
    const blocked = [
      navigate(dev, "http://localhost:5174/orders"),
      navigate(built, "http://localhost:5174/orders"),
      navigate(dev, "https://example.com/"),
    ]
    let webview = false
    dev.emit("will-attach-webview", { preventDefault: () => (webview = true) })

    // Then only the dev window may go to its dev server, no window opens, and the webview is refused
    expect(blocked).toEqual([false, true, true])
    expect(dev.opener?.({ url: "https://example.com/" })).toEqual({
      action: "deny",
    })
    expect(webview).toBe(true)
  })
})
SCAFFOLD_EOF
cat > desktop/src/preload/index.ts <<'SCAFFOLD_EOF'
import { contextBridge } from "electron"
import { desktopFrom } from "./desktop.ts"

// A sandboxed preload reaches only a few Node APIs; process.argv is among them
// (https://www.electronjs.org/docs/latest/tutorial/sandbox#preload-scripts).
contextBridge.exposeInMainWorld("desktop", desktopFrom(process.argv))
SCAFFOLD_EOF
cat > desktop/src/preload/desktop.ts <<'SCAFFOLD_EOF'
/** What the renderer may read from the shell: window.desktop, absent in a browser, so the SPA checks for it. */
export type Desktop = { version: string }

/** The app's version from the arguments the main process passed ([argv]), or "unknown". */
export function desktopFrom(argv: string[]): Desktop {
  const flag = argv.find((arg) => arg.startsWith("--desktop-version="))
  return { version: flag?.slice("--desktop-version=".length) || "unknown" }
}
SCAFFOLD_EOF
cat > desktop/src/preload/failure.ts <<'SCAFFOLD_EOF'
import { ipcRenderer } from "electron"
import { wireButtons } from "./buttons.ts"

// The failure window's preload: it only sends Restart and Quit, and the main process checks each
// message came from the failure page (https://www.electronjs.org/docs/latest/tutorial/security#17-validate-the-sender-of-all-ipc-messages).
window.addEventListener("DOMContentLoaded", () =>
  wireButtons(document, (channel) => ipcRenderer.send(channel))
)
SCAFFOLD_EOF
cat > desktop/src/preload/buttons.ts <<'SCAFFOLD_EOF'
/** The channels the failure page's buttons send on, and the only ones the main process listens to from it. */
export const RESTART = "failure:restart"
export const QUIT = "failure:quit"

type Clickable = {
  addEventListener(type: "click", listener: () => void): void
}

/**
 * Wires the failure page's Restart and Quit buttons in [doc] to [send]. The page runs no script of
 * its own and the preload exposes nothing to it: the preload reaches the page's DOM itself
 * (https://www.electronjs.org/docs/latest/tutorial/tutorial-preload), so no API is bridged.
 */
export function wireButtons(
  doc: { getElementById(id: string): Clickable | null },
  send: (channel: string) => void
) {
  doc.getElementById("restart")?.addEventListener("click", () => send(RESTART))
  doc.getElementById("quit")?.addEventListener("click", () => send(QUIT))
}
SCAFFOLD_EOF
cat > desktop/electron.vite.config.ts <<'SCAFFOLD_EOF'
import { defineConfig } from "electron-vite"

// electron-vite builds the main process and the preload only: the window renders ../frontend, the
// React SPA, from its own Vite dev server in dev and from its build through app:// otherwise.
export default defineConfig({
  main: {},
  // A sandboxed preload can't be an ES module, so it is built as CommonJS
  // (https://www.electronjs.org/docs/latest/tutorial/esm#preload-scripts). The main window's
  // preload bridges window.desktop; the failure window's wires its Restart and Quit buttons, and
  // the API key window's its Generate and Copy buttons.
  preload: {
    build: {
      rolldownOptions: {
        input: {
          index: "src/preload/index.ts",
          failure: "src/preload/failure.ts",
          "api-key": "src/preload/api-key.ts",
        },
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
})
SCAFFOLD_EOF
cat > desktop/tsconfig.json <<'SCAFFOLD_EOF'
{
  "compilerOptions": {
    "target": "ES2024",
    "lib": ["ES2024", "DOM"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "types": ["node"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noEmit": true,
    "skipLibCheck": true,
    "isolatedModules": true,
    "verbatimModuleSyntax": true,
    "erasableSyntaxOnly": true,
    "allowImportingTsExtensions": true
  },
  "include": ["src", "scripts", "e2e", "*.config.ts", "electron.vite.config.ts"]
}
SCAFFOLD_EOF
cat > desktop/vitest.config.ts <<'SCAFFOLD_EOF'
import { defineConfig } from "vitest/config"

// The unit tests of the main process, the preload and the scripts; e2e/ is Playwright's.
export default defineConfig({
  test: {
    environment: "node",
    include: ["{src,scripts}/**/*.test.ts"],
  },
})
SCAFFOLD_EOF
cat > desktop/README.md <<'SCAFFOLD_EOF'
# The desktop shell

Electron around the React SPA in `../frontend`, with the Spring Boot backend in `../backend` as its child process (skrymer-ai ADR 0031).

## Running it

- `just up` runs the SPA's Vite dev server, the backend under bootRun, and this shell attached to both.
- `just desktop-built` builds and packages every part, then runs the packaged app as it ships: the shell spawns the backend on the bundled runtime and stops it on quit.
- `pnpm test` runs the unit tests; `pnpm test:e2e` packages the app and drives it with Playwright. On Linux with xvfb installed (`sudo apt install xvfb`) the tests run on a virtual display, so no window opens on your screen and your clipboard stays as it is; `DESKTOP_E2E_HEADED=1 pnpm test:e2e` runs them on your screen, as Playwright's `--debug` and `--ui` need. Without xvfb they run on your screen, and where there is no display either, the run stops.
- `DESKTOP_E2E_EXECUTABLE=<executable> pnpm test:e2e` drives another packaged app, such as an installed one, as it is: nothing is built, a link to the executable is followed to find its resources, and no test changes the app's files, so a read-only install works. The crash test runs on a copy of the backend in its own temporary folder.
- `pnpm package` packages the app into `dist/linux-unpacked`, then builds the AppImage and the deb from it in `dist/` (see below). `--dir` stops at the packed app; `--prepackaged` builds the installers alone, from the app `pnpm test:e2e` packed.
- `pnpm smoke` drives the end-to-end tests against the AppImage, extracted, and the deb: installed on CI, where sudo asks no password, else extracted. Its arguments go to Playwright, such as `--grep`.
- After `pnpm package --dir`, `pnpm startup` times the backend's start with the AOT cache, demanded with `-XX:AOTMode=on` so a rejected cache fails, and without.
- The app is packaged for Linux only. Elsewhere, such as on a developer's Mac, `just desktop-built` and `pnpm test:e2e` run the unpackaged built app, spawning the backend's jar on the JDK in `JAVA_HOME` or on the PATH, and say so; the tests of the bundled runtime are skipped there, and `pnpm startup` refuses.

## The packaged app

The packaged app needs no Java on the machine (skrymer-ai ADR 0032). `pnpm package` builds the SPA, the boot jar and the shell, then `scripts/bundle.ts` stages `bundle/`, and electron-builder (`electron-builder.yml`) copies it into the app's resources:

| In `resources/` | What it is                                                                                                                                                 |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runtime/`      | A Java 25 runtime, jlinked from Temurin to the modules jdeps finds the backend needs, plus a floor of modules it misses (`FLOOR` in `scripts/runtime.ts`). |
| `backend/`      | The boot jar extracted: `app.jar`, its libraries in `lib/`, and `app.aot`, the JVM AOT cache.                                                              |
| `frontend/`     | The built SPA, which app:// serves.                                                                                                                        |

electron-builder's `afterPack` hook, `scripts/after-pack.ts`, trains `app.aot` inside the packed app, on the bundled runtime, then starts the app on it with `-XX:AOTMode=on`, failing the build if the cache can't be used. The packaged shell runs `resources/runtime/bin/java -XX:AOTCache=resources/backend/app.aot -jar resources/backend/app.jar`, never `JAVA_HOME` or the PATH, and starts without the cache, only slower, if it is missing. A missing runtime or jar shows the failure window, saying to reinstall; a runtime that is there but can't be run says to reinstall or check it is executable, and a missing jar `DESKTOP_BACKEND_JAR` named names the variable.

The runtime is linked from JDK 25 only: JDK 26's jlinked runtime can't load its own AOT cache. A library that needs a JDK module only by reflection fails at runtime with a `ClassNotFoundException` or `NoClassDefFoundError` for a `java.*` or `jdk.*` class; add that module to `FLOOR`, saying why. The floor already holds the modules found only through a service, which jdeps never names: `jdk.localedata`, for dates and numbers in the user's language, and `jdk.charsets`.

## The installers

`pnpm package` builds two, named for the version in `package.json`:

- **The AppImage**, `dist/<productName>-<version>.AppImage`, runs on any Linux once it is executable: `chmod +x shop-0.1.0.AppImage && ./shop-0.1.0.AppImage`. Its runtime is the static one (`toolsets` in `electron-builder.yml`), so libfuse2 isn't needed, only FUSE itself. Where AppArmor restricts unprivileged user namespaces (Ubuntu 24.04), the AppImage's launcher finds Chromium's sandbox can't start and runs the app with `--no-sandbox`: it runs, unsandboxed. Install the deb to keep the sandbox there.
- **The deb**, `dist/<name>_<version>_amd64.deb`, for Debian and Ubuntu: `sudo apt install ./shop-desktop_0.1.0_amd64.deb`. It installs the app in `/opt/<productName>/`, links it onto the PATH, and, where AppArmor is there, an AppArmor profile that lets its sandbox start. `sudo apt remove shop-desktop` uninstalls it. Its description, author and homepage come from `package.json`: set the author's email if the wizard left `set-your-email@example.com`.

The AOT cache is trained in `dist/linux-unpacked` and holds the jars' modification times, which the JVM checks before using it. The installers are built from that folder, the AppImage's files hard-linked into its stage so they keep their times (`scripts/installers.ts`); `pnpm smoke` proves each still starts with the cache.

## Cutting a release

The `skrymer-ai release` workflow (`.github/workflows/skrymer-ai.release.yml`, which setup writes) builds both installers on a `v` tag and attaches them to a GitHub release:

1. Bump `version` in `package.json` (say to `0.2.0`), commit and push.
2. Tag that commit `v0.2.0`, and push the tag: `git tag v0.2.0 && git push origin v0.2.0`.

The workflow fails if the tag isn't the version with a `v` before it. In a repo holding more than this project, setup writes it as `skrymer-ai-<folder>.release.yml`, and the tag carries the folder's slug and a slash first: `apps__desktop/v0.2.0` for a project in `apps/desktop`. Run it by hand (Actions, `skrymer-ai release`, Run workflow) to build the installers as artifacts without releasing them. The installers aren't signed and the app doesn't update itself yet.

## How the shell finds the backend

The renderer calls the backend at the relative `/api`. In dev, Vite's proxy forwards it; in the built app, the shell serves the SPA from `app://app` and forwards `/api/*` to `http://127.0.0.1:<port>/api/*`. The port is in `src/main/port.ts`, and the backend binds `127.0.0.1` only.

The environment overrides each setting:

| Variable               | Default                                                                             | What it sets                                                                                                                                       |
| ---------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DESKTOP_BACKEND`      | `spawn`                                                                             | `attach` connects to a backend already running (what `pnpm dev` sets); `spawn` starts `java -jar` and stops it on quit. A built app always spawns. |
| `DESKTOP_DEV_URL`      | `src/main/port.ts`                                                                  | The SPA's dev server, in attach mode.                                                                                                              |
| `DESKTOP_BACKEND_PORT` | `src/main/port.ts`                                                                  | The backend's port on 127.0.0.1.                                                                                                                   |
| `DESKTOP_DATA_DIR`     | `<userData>/data`                                                                   | The folder of the backend's SQLite file.                                                                                                           |
| `DESKTOP_BACKEND_JAR`  | `../backend/build/libs` (its boot jar), or `resources/backend/app.jar` packaged     | The jar spawn mode runs. A packaged app runs another jar without the AOT cache, which was trained on its own.                                      |
| `DESKTOP_FRONTEND_DIR` | `../frontend/dist`, or `resources/frontend` packaged                                | The built SPA app:// serves.                                                                                                                       |
| `JAVA_HOME`            | `java` on the PATH                                                                  | The JDK spawn mode runs the jar on, unpackaged. A packaged app ignores it, and runs `resources/runtime/bin/java`.                                  |
| `DESKTOP_LOG_DIR`      | Electron's logs folder: `~/Library/Logs/<app>` on macOS, `<userData>/logs` on Linux | Where `backend.log` and `desktop.log` go.                                                                                                          |

## Who may call the API

Binding to `127.0.0.1` keeps the network out, but not the browser's pages or the other programs on this computer, so the backend checks every request itself (`backend/src/main/kotlin/<package>/localapi/`, skrymer-ai ADR 0034):

- **Host.** A request must be for `127.0.0.1:<port>` or `localhost:<port>`; any other is answered `421 Misdirected Request`. A web page that rebinds its own DNS name to `127.0.0.1` still sends its own name, so this is what stops DNS rebinding.
- **Origin.** A request naming an origin must come from `app://app` (or, under the dev profile, the Vite dev server); any other, a preflight included, is answered `403`. Scripts send no origin. There is no CORS configuration: no page of another origin may call the API.
- **A credential.** Every `/api` path, health included, needs `Authorization: Bearer <credential>`: one of the shell's tokens or the API key, else `401`. A new endpoint is protected without a line of configuration.

The shell makes two new 256-bit tokens each time it spawns the backend and passes them in the backend's environment (`APP_LOCALAPI_UITOKEN`, `APP_LOCALAPI_SHELLTOKEN`), never on the command line, where `ps` shows it. Environment variables outrank every properties file, so no profile can replace them, and the shell passes on no `SPRING_*` variable. It adds the **UI token** to each `/api` call it forwards for the renderer, which never sees it. The **shell token** goes only on the main process's own calls, and only it reaches the API key's endpoints (`/api/auth/**`) and backup and restore's (`/api/backup`), which the shell never forwards either.

The backend's tests send their requests through `localCaller()` (`backend/src/test/kotlin/<package>/localapi/LocalCaller.kt`), which gives them the loopback Host and a test token. A test answered `421` or `401` is missing it; never loosen the checks to make one pass.

In dev the tokens are fixed and no secret: the SPA's Vite proxy adds `dev-ui-token-not-a-secret`, the shell sends `dev-shell-token-not-a-secret` for its own calls in attach mode, and only the backend's dev profile (`backend/src/main/resources/config/application-dev.properties`) accepts them, so `just up` works as before. A packaged backend never runs the dev profile, and its jar leaves the file out. Attached to a backend on another port, or a Vite server on another origin, change the profile, the proxy and `DESKTOP_DEV_URL` together.

The **API key** is for scripts and other programs. There's none until you make one, so the API is closed to them by default: choose **Settings ▸ API key…**, then **Generate**. The key is shown once, there; **Copy** puts it on the clipboard. The backend keeps only its SHA-256 and its first 12 characters, which the window shows afterwards to name it. **Regenerate** asks you to confirm, then replaces it, and the old key stops working at once. A script calls the API with it:

```sh
curl -H "Authorization: Bearer $API_KEY" http://127.0.0.1:<port>/api/actuator/health
```

or, from Node:

```js
const response = await fetch("http://127.0.0.1:<port>/api/actuator/health", {
  headers: { Authorization: `Bearer ${process.env.API_KEY}` },
})
console.log(response.status, await response.json())
```

Never `permitAll` a path, add a CORS configuration, or widen the hosts and origins the backend accepts: a new client brings the key.

## Letting an AI agent call the app

Beside REST, the backend serves [MCP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) at `/mcp` over streamable HTTP, the 2025-11-25 revision's transport, which newer clients fall back to, so an agent such as Claude Code can call the app's tools while it runs (skrymer-ai ADR 0036). Only the API key reaches it, behind the same Host and Origin checks: the shell's tokens are refused, and the shell forwards nothing outside `/api`, so the renderer never calls it. Generate a key in **Settings ▸ API key…**, then add the server to Claude Code, with the port from `src/main/port.ts`:

```sh
claude mcp add --transport http <name> http://127.0.0.1:<port>/mcp --header "Authorization: Bearer <key>"
```

The app must be running for the agent to reach it. Regenerating the key closes the agents' open sessions, and the old key is refused from then on. `claude mcp add` refuses a name it already has and has no option to overwrite it, so remove the server and add it again with the new key (pass `--scope` to both if you added it with one, [Claude Code's MCP docs](https://code.claude.com/docs/en/mcp)):

```sh
claude mcp remove <name>
claude mcp add --transport http <name> http://127.0.0.1:<port>/mcp --header "Authorization: Bearer <new key>"
```

The example tool, `greet`, calls the same service as `GET /api/greetings` (`backend/src/main/kotlin/<package>/greeting/`). A new tool is an `@McpTool` method on a component beside the REST controllers, calling the same service, never a second way into the domain. There is no stdio server: an agent would start a second backend, and two backends would open the one SQLite file.

## Backing up and restoring

**File ▸ Back up…** saves all the app's data to a file you choose; **File ▸ Restore…** replaces all of it with a backup you choose, once you have confirmed. Both work while the app runs (skrymer-ai ADR 0035). The shell asks the backend with its own token, `GET /api/backup` for a backup, `GET /api/backup/limits` for the restore's size limit, and `PUT /api/backup` with the file's bytes for a restore (`backend/src/main/kotlin/<package>/backup/`), and no file path ever crosses HTTP. Only the shell token reaches them: the renderer's calls are refused, and so is the API key, for now, since a restore replaces everything.

- **A backup** is SQLite's online backup of the live file, every page copied in one step on a connection of its own, so the app keeps serving. Every table is in it, a new one included, with no code to add. It is staged in the temporary folder, `app.backup.staging-dir` to change it, which so needs room for one copy of the data, then sent and deleted. A name typed without an extension is saved as `.db`.
- **A restore** first checks the file's size against the backend's limit, sending nothing when it is over. The backend stages the upload in the staging folder, opens it with its schema untrusted (`trusted_schema` off), and refuses it, the data untouched, unless it is a whole SQLite file (its header and `PRAGMA integrity_check`) with this app's page size and a Flyway history this app knows. One from a newer version of the app is refused, saying so; an older one is migrated to this app's schema, and refused when a migration fails on its data; one with a trigger or view this app's database doesn't have is refused by name. The live data is then saved in `<data folder>/backups/before-restore-<time>.db`, the last three kept, and the backup copied over it in one write transaction: other requests wait for it, and never see half of it. Another program holding the database's lock is refused as such, the safety copy deleted. A small window says it is restoring meanwhile, and the main window reloads on the restored data.
- **The size limit** is 1 GB, `app.backup.max-restore-size`: room for the staged file and the safety copy beside the live one, and no runaway upload fills the disk.

Never copy `app.db` itself while the app runs: the copy can catch it mid-write, and misses what its write-ahead log (`app.db-wal`) still holds. Back up from the menu, or quit the app first.

## When something goes wrong

A splash shows until the backend is healthy. If it can't start (its port is taken, Java or its jar is missing, it exits, or it isn't healthy within two minutes) or it stops later, the shell shows its failure window: the reason, what to do about it, the backend's last log lines, the full log's path, and Restart and Quit. Restart starts the backend again behind the splash; nothing restarts on its own.

The backend's output goes to `backend.log`, and the shell's own events to `desktop.log`, both in the log folder above. Each file is moved aside once it reaches 5 MB, as `.1` and `.2`, so three of each are kept. Writes are held for at most 250 ms and flushed when the shell quits or crashes. In attach mode the backend's output stays in the `just up` terminal, and the failure window says so.

The failure page runs no script. Its preload wires the two buttons to two IPC messages, and the main process acts on one only when it comes from the failure window, at its own `app://failure` origin. The API key window is built the same way, at `app://api-key`.

## The sandbox

Every window is sandboxed, context-isolated, without Node, under a Content Security Policy of its own origin only. The SPA's page also allows a style element carrying the fresh nonce the shell names in it, which `src/main.tsx` hands to get-nonce for Radix and the like to read. On a Linux machine where AppArmor restricts unprivileged user namespaces (Ubuntu 23.10 on) and Electron's `chrome-sandbox` isn't setuid root, Chromium's sandbox can't start, so the scripts pass `--no-sandbox` there, never on CI, whose job lifts the restriction instead.
SCAFFOLD_EOF
cat > desktop/src/main/port.ts <<'SCAFFOLD_EOF'
// The backend's loopback port, as the wizard was answered; DESKTOP_BACKEND_PORT overrides it.
export const BACKEND_PORT = 47321

// The SPA's dev server's port, the same as in frontend/dev-port.ts; DESKTOP_DEV_URL overrides the URL.
export const DEV_PORT = 24321
SCAFFOLD_EOF
cat > desktop/src/main/sender.ts <<'SCAFFOLD_EOF'
/** What sentFrom reads of an IPC message's event. */
export type Sent = { sender: unknown; senderFrame: { origin: string } | null }

/**
 * Whether [event] came from the window whose web contents are [contents], from its page at
 * [origin]: the sender is validated on every message
 * (https://www.electronjs.org/docs/latest/tutorial/security#17-validate-the-sender-of-all-ipc-messages).
 * A window not open, [contents] null, sends nothing.
 */
export function sentFrom(
  event: Sent,
  contents: unknown,
  origin: string
): boolean {
  return (
    contents !== null &&
    contents !== undefined &&
    event.sender === contents &&
    event.senderFrame?.origin === origin
  )
}
SCAFFOLD_EOF
cat > desktop/src/main/token.ts <<'SCAFFOLD_EOF'
import { randomBytes } from "node:crypto"
import type { BackendMode } from "./settings.ts"

/**
 * The launch's two tokens (skrymer-ai ADR 0034): [ui], which the shell adds to each API call it
 * forwards for the renderer, and [shell], which it keeps for its own calls, health and the API
 * key's endpoints, which only it reaches. The renderer never sees either.
 */
export type Tokens = { ui: string; shell: string }

/**
 * The tokens in dev: the SPA's Vite proxy adds the UI's to each /api call, the shell sends its own
 * in attach mode, and the backend's dev profile accepts both. They are fixed and no secret: in dev
 * the proxy opens the API to any local process anyway. The proxy never carries the shell's, so the
 * renderer can't manage the key in dev either. A built app never sends them, and its backend, whose
 * jar has no dev profile, never accepts them.
 */
export const DEV_UI_TOKEN = "dev-ui-token-not-a-secret"
export const DEV_SHELL_TOKEN = "dev-shell-token-not-a-secret"

/**
 * The environment variables the spawned backend reads its tokens from: Spring binds them to
 * app.local-api.ui-token and app.local-api.shell-token, and they outrank every properties file.
 */
export const UI_TOKEN_ENV = "APP_LOCALAPI_UITOKEN"
export const SHELL_TOKEN_ENV = "APP_LOCALAPI_SHELLTOKEN"

/** A new token: 256 bits from the OS's secure random source, as hex. */
const newToken = () => randomBytes(32).toString("hex")

/** The tokens of the backend the shell runs in [mode]: new ones for each spawned backend, the dev tokens for just up's. */
export const tokensFor = (mode: BackendMode): Tokens =>
  mode === "attach"
    ? { ui: DEV_UI_TOKEN, shell: DEV_SHELL_TOKEN }
    : { ui: newToken(), shell: newToken() }

/** The Authorization header carrying [token] as a bearer credential (RFC 6750, section 2.1). */
export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` })
SCAFFOLD_EOF
cat > desktop/src/main/apikey.ts <<'SCAFFOLD_EOF'
import { LOOPBACK } from "./backend.ts"
import { escapeHtml, shellPage } from "./page.ts"
import { SCHEME } from "./protocol.ts"
import { sentFrom, type Sent } from "./sender.ts"
import { bearer } from "./token.ts"

/**
 * The API key window, Settings ▸ API key…: where the user generates the key scripts and other
 * external callers send, and sees it once (skrymer-ai ADR 0034). Its page is the shell's own, served
 * from app://api-key, a host of its own, so its messages can be told apart from the SPA's. The main
 * process asks the backend with the shell's own token, which the renderer's calls never carry, so
 * the SPA can't reach the key's endpoints.
 */
export const API_KEY_ORIGIN = `${SCHEME}://api-key`
export const API_KEY_URL = `${API_KEY_ORIGIN}/`

/** How long the shell waits for the backend to answer about the key before the page says it didn't. */
export const KEY_TIMEOUT_MS = 10_000

/** Whether a key exists, and if so its visible prefix and when it was made: all the backend says of it after. */
export type KeyStatus = {
  exists: boolean
  prefix: string | null
  createdAt: string | null
}

/** A key just generated, the only time it is seen. */
export type NewKey = { key: string; prefix: string; createdAt: string }

/** How the shell asks: with [fetch], giving up after [timeoutMs]. */
type Asking = { fetch?: typeof globalThis.fetch; timeoutMs?: number }

/** The backend's endpoint for the key, on the loopback [port]. */
const endpoint = (port: number) => `http://${LOOPBACK}:${port}/api/auth/api-key`

/**
 * Asks the backend on [port], with the shell's [token], with [method]; fails naming its status
 * when it refuses, and saying so when it doesn't answer within [timeoutMs].
 */
async function ask<T>(
  method: "GET" | "POST",
  port: number,
  token: string,
  { fetch = globalThis.fetch, timeoutMs = KEY_TIMEOUT_MS }: Asking
): Promise<T> {
  try {
    const response = await fetch(endpoint(port), {
      method,
      headers: bearer(token),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) throw new Error(`the backend answered ${response.status}`)
    return (await response.json()) as T
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError")
      throw new Error(`the backend didn't answer within ${timeoutMs / 1000}s`, {
        cause: error,
      })
    throw error
  }
}

/** Whether the backend on [port] has a key, asked with the shell's [token]. */
export const apiKeyStatus = (
  port: number,
  token: string,
  asking: Asking = {}
) => ask<KeyStatus>("GET", port, token, asking)

/** A new key from the backend on [port], asked with the shell's [token]; the one before it stops working. */
export const generateApiKey = (
  port: number,
  token: string,
  asking: Asking = {}
) => ask<NewKey>("POST", port, token, asking)

/**
 * The API key page for [app]: what the key is for, the key once generated, the Generate and Copy
 * buttons, the warning and Cancel that confirm a regenerate, and Retry, which its preload wires.
 * It has no script, and Generate waits, disabled, until the preload knows whether a key exists.
 */
export function apiKeyPage(app: string): string {
  return shellPage({
    title: `${app}: API key`,
    style: `code{display:block;min-height:1.5em;margin:12px 0;padding:8px;background:#fff;border:1px solid #ccc;border-radius:4px;font:13px ui-monospace,monospace;word-break:break-all;user-select:all}
#warning{color:#8a1c00}`,
    body: `<main data-api-key>
<h1>API key</h1>
<p>Scripts and other programs on this computer call ${escapeHtml(app)}'s API with this key, as <code>Authorization: Bearer &lt;key&gt;</code>. The key is shown once, when it is generated: copy it then. Regenerating it stops the old one working.</p>
<p id="status"></p>
<code id="key"></code>
<p id="warning" hidden></p>
<div class="actions"><button id="generate" type="button" disabled>Generate</button><button id="cancel" type="button" hidden>Cancel</button><button id="copy" type="button" disabled>Copy</button><button id="retry" type="button" hidden>Retry</button></div>
</main>`,
  })
}

/** Whether [event] came from the API key window's [contents], from its page at its origin (see sentFrom). */
export const fromApiKeyPage = (event: Sent, contents: unknown): boolean =>
  sentFrom(event, contents, API_KEY_ORIGIN)
SCAFFOLD_EOF
cat > desktop/src/main/menu.ts <<'SCAFFOLD_EOF'
import type { MenuItemConstructorOptions } from "electron"
import { BACK_UP_ITEM, RESTORE_ITEM } from "./backup.ts"

/** The id of the Settings ▸ API key… item, by which the e2e tests click it. */
export const API_KEY_ITEM = "api-key"

/**
 * The app's menu: File ▸ Back up… and Restore…, which run [backUp] and [restore], then
 * Electron's own Quit, or Close on macOS, where Quit is the app menu's; Electron's own Edit, View and Window
 * menus, the app menu first on macOS (https://www.electronjs.org/docs/latest/api/menu#examples);
 * and Settings ▸ API key…, which runs [openApiKey].
 */
export function menuTemplate({
  openApiKey,
  backUp,
  restore,
  mac,
}: {
  openApiKey: () => void
  backUp: () => void
  restore: () => void
  mac: boolean
}): MenuItemConstructorOptions[] {
  return [
    ...(mac ? [{ role: "appMenu" } as const] : []),
    {
      label: "File",
      submenu: [
        { id: BACK_UP_ITEM, label: "Back up…", click: () => backUp() },
        { id: RESTORE_ITEM, label: "Restore…", click: () => restore() },
        { type: "separator" },
        mac ? { role: "close" } : { role: "quit" },
      ],
    },
    { role: "editMenu" },
    {
      label: "Settings",
      submenu: [
        { id: API_KEY_ITEM, label: "API key…", click: () => openApiKey() },
      ],
    },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ]
}
SCAFFOLD_EOF
cat > desktop/src/main/backup.ts <<'SCAFFOLD_EOF'
import { createWriteStream, openAsBlob } from "node:fs"
import { rename, rm } from "node:fs/promises"
import { extname } from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import type { ReadableStream as WebStream } from "node:stream/web"
import { Agent, fetch as undiciFetch } from "undici"
import { LOOPBACK } from "./backend.ts"
import { escapeHtml, PAGE_CSP, shellPage } from "./page.ts"
import { bearer } from "./token.ts"

/**
 * File ▸ Back up… and File ▸ Restore… (skrymer-ai ADR 0035, ADR 0039): the shell asks the backend for
 * a backup, `GET /api/backup`, and saves it where the user chose, or uploads the file the user chose,
 * `PUT /api/backup`, once they have confirmed it replaces all the data. Only the main process asks,
 * with the shell's own token: the renderer's calls never reach the endpoints, and no file path
 * crosses HTTP, only the bytes.
 *
 * The shell holds nothing of the database the backend runs on: before its dialogs, each flow asks
 * `GET /api/backup/limits` for the backup's file extension, `dump` for pg_dump's archive among them,
 * where a restore keeps the data it replaces, and the largest file a restore takes. A
 * restore checks the file against that limit before it uploads: the backend answers 413 to a larger
 * one, but Tomcat then closes the connection on the rest of the upload, and fetch sees the closed
 * socket, not the answer (https://tomcat.apache.org/tomcat-11.0-doc/config/http.html, maxSwallowSize).
 */

/** The ids of the File menu's items, by which the e2e tests click them. */
export const BACK_UP_ITEM = "back-up"
export const RESTORE_ITEM = "restore"

/**
 * undici's options for the backup's and restore's requests: fetch's own wait of 300 seconds for the
 * headers, and between body chunks, is lifted (https://undici.nodejs.org/#/docs/api/Client.md), since
 * the backend stages a large backup before it answers, and checks and migrates a large upload; an
 * overall timeout, sized to the file for a restore, bounds each instead. The requests go through the
 * undici package's fetch, at the version package.json pins, with its own Agent, rather than the
 * undici Node bundles (https://github.com/nodejs/undici#undici-vs-fetch).
 */
export const LONG_REQUEST = { headersTimeout: 0, bodyTimeout: 0 }
const longRequests = new Agent(LONG_REQUEST)

/** A backup may take this long, its staging and download together. */
const BACKUP_TIMEOUT_MS = 30 * 60_000

/** A restore of [bytes] may take five minutes, and a second more for each megabyte. */
const restoreTimeout = (bytes: number) =>
  5 * 60_000 + Math.ceil(bytes / 1024 ** 2) * 1000

/** The open dialog's filters for backups with [extension]: those first, then any file, since a backup may be named otherwise. */
export const backupFilters = (extension: string) => [
  { name: "Backups", extensions: [extension] },
  { name: "All files", extensions: ["*"] },
]

/**
 * [path] as the backup's file: with .[extension] added when the user typed a name without one.
 * Electron's filters narrow the files a dialog shows and promise no extension
 * (https://www.electronjs.org/docs/latest/api/dialog), and Linux's save dialog adds none.
 */
export const withExtension = (path: string, extension: string) =>
  extname(path) ? path : `${path}.${extension}`

/** The content type a restore's upload is sent as: its bytes, whichever database's backup they are. */
const UPLOAD_TYPE = "application/octet-stream"

/**
 * What the backend says of its backups, before the dialogs: their file [extension], where a restore
 * keeps the data it replaces, [safetyCopies], worded to follow "saved first, ", and the largest file
 * a restore takes, in bytes.
 */
export type BackupFormat = {
  maxRestoreSize: number
  extension: string
  safetyCopies: string
}

/** What the shell tells the user once a backup or restore is done, or has failed. */
export type Notice = { type: "info" | "error"; message: string; detail: string }

/** The native dialogs the flows ask through, which the e2e tests stub. */
export type Dialogs = {
  /** Where to save a backup, a file with [extension], offering [defaultPath]; null when cancelled. */
  saveTo: (defaultPath: string, extension: string) => Promise<string | null>
  /** Which backup, a file with [extension] as a rule, to restore; null when cancelled. */
  openBackup: (extension: string) => Promise<string | null>
  /** Whether to go ahead with the restore [question] asks. */
  confirmRestore: (question: {
    message: string
    detail: string
  }) => Promise<boolean>
  tell: (notice: Notice) => Promise<void>
}

/** How a backup or restore ended: done, cancelled by the user, failed, not possible yet, or ignored while another ran. */
export type Outcome = "done" | "cancelled" | "failed" | "unavailable" | "busy"

/** What the flows need of the shell. */
export type BackupShell = {
  dialogs: Dialogs
  /** The running backend's port and the shell's token, or null before it is healthy. */
  backend: () => { port: number; token: string } | null
  /** The window that says a restore is running, while the backend replaces the data. */
  progress: { show: () => void; hide: () => void }
  /** Reloads the main window, so the app shows the restored data. */
  reload: () => void
  /** The path the save dialog offers, a file with [extension]. */
  defaultPath: (extension: string) => string
  fetch?: typeof globalThis.fetch
}

const NOT_STARTED = "Back up and restore work once the app has started."

/** The backend's endpoint for backups, on the loopback [port]. */
const endpoint = (port: number) => `http://${LOOPBACK}:${port}/api/backup`

/** [bytes] in the largest of GB, MB and KB that divides them, else in bytes, as the backend words its limit. */
const readable = (bytes: number) => {
  const unit = (
    [
      ["GB", 1024 ** 3],
      ["MB", 1024 ** 2],
      ["KB", 1024],
    ] as const
  ).find(([, size]) => bytes % size === 0)
  return unit ? `${bytes / unit[1]}${unit[0]}` : `${bytes}B`
}

/** Ends an error that came before the upload, so before the data could change. */
const NOTHING_CHANGED = "Nothing was changed."

/** Why the backend refused, from its problem detail, else its status. */
async function refusal(response: Response): Promise<string> {
  try {
    const { detail } = (await response.json()) as { detail?: unknown }
    if (typeof detail === "string" && detail) return detail
  } catch {
    // No problem detail: the status is all there is.
  }
  return `The backend answered ${response.status}.`
}

/** A failure the backend explained with [status], as opposed to one it never answered. */
class Refused extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

/**
 * The statuses of a restore the backend refused without changing the data: another program's lock,
 * too large, a file that failed a check, or too little room on the disk. Any other failure may have
 * come after the data was replaced.
 */
const UNTOUCHED = new Set([409, 413, 422, 507])

/** [error]'s message as a sentence. */
const sentence = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  return /[.!?]$/.test(message) ? message : `${message}.`
}

/**
 * The confirmation before a restore of [file]: everything is replaced, and the data now is saved
 * first, where the backend keeps it, [safetyCopies].
 */
export const restoreQuestion = (file: string, safetyCopies: string) => ({
  message: "Replace all of the app's data with this backup?",
  detail: `Restoring ${file} replaces everything in the app now. The data as it is now is saved first, ${safetyCopies}, where the last three such copies are kept.`,
})

/** The name a backup of [app] made on [date], a file with [extension], is offered under. */
export const backupName = (app: string, date: Date, extension: string) => {
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()]
  return `${app}-backup-${day.map((part) => String(part).padStart(2, "0")).join("-")}.${extension}`
}

/** The page the progress window shows while [app] restores: no script, nothing fetched. */
export const progressPage = (app: string) =>
  `data:text/html;charset=utf-8,${encodeURIComponent(
    shellPage({
      title: `Restoring ${app}`,
      style:
        "body{display:grid;place-items:center;height:100vh;box-sizing:border-box}",
      body: `<meta http-equiv="Content-Security-Policy" content="${PAGE_CSP}">
<p>Restoring ${escapeHtml(app)}… The app reloads once the backup is in.</p>`,
    })
  )}`

/**
 * File ▸ Back up… and File ▸ Restore… over [shell], one at a time: a choice while one runs is
 * ignored, since a restore under way must not be raced by another.
 */
export function backupMenu(shell: BackupShell) {
  const fetch =
    shell.fetch ?? (undiciFetch as unknown as typeof globalThis.fetch)
  let busy = false

  /** Runs [flow] alone, once the backend is up; says so when it isn't. */
  const alone =
    (flow: (backend: { port: number; token: string }) => Promise<Outcome>) =>
    async (): Promise<Outcome> => {
      if (busy) return "busy"
      const backend = shell.backend()
      if (!backend) {
        await shell.dialogs.tell({
          type: "error",
          message: "Not yet",
          detail: NOT_STARTED,
        })
        return "unavailable"
      }
      busy = true
      try {
        return await flow(backend)
      } finally {
        busy = false
      }
    }

  /** What the backend says of its backups; throws when it can't be asked. */
  const formatOf = async (port: number, token: string) => {
    const response = await fetch(`${endpoint(port)}/limits`, {
      headers: bearer(token),
    })
    if (!response.ok)
      throw new Refused(await refusal(response), response.status)
    return (await response.json()) as BackupFormat
  }

  /** Saves a backup where the user chooses, written beside it first so a failure leaves no half file. */
  const backUp = alone(async ({ port, token }) => {
    let format: BackupFormat
    try {
      format = await formatOf(port, token)
    } catch (error) {
      return backUpFailed(error)
    }
    const { extension } = format
    const target = await shell.dialogs.saveTo(
      shell.defaultPath(extension),
      extension
    )
    if (!target) return "cancelled"
    const part = `${target}.part`
    try {
      const response = await fetch(endpoint(port), {
        headers: bearer(token),
        signal: AbortSignal.timeout(BACKUP_TIMEOUT_MS),
        dispatcher: longRequests,
      } as RequestInit)
      if (!response.ok || !response.body)
        throw new Refused(await refusal(response), response.status)
      await pipeline(
        Readable.fromWeb(response.body as WebStream),
        createWriteStream(part)
      )
      await rename(part, target)
    } catch (error) {
      await rm(part, { force: true })
      return backUpFailed(error)
    }
    await shell.dialogs.tell({
      type: "info",
      message: "Backed up",
      detail: `Saved to ${target}.`,
    })
    return "done"
  })

  /** Tells the user the backup failed, for [error]. */
  const backUpFailed = async (error: unknown) => {
    await shell.dialogs.tell({
      type: "error",
      message: "Couldn't back up",
      detail: sentence(error),
    })
    return "failed" as const
  }

  /** Tells the user the restore failed, for [error]. */
  const restoreFailed = async (error: unknown, after = "") => {
    await shell.dialogs.tell({
      type: "error",
      message: "Couldn't restore",
      detail: after ? `${sentence(error)} ${after}` : sentence(error),
    })
    return "failed" as const
  }

  /**
   * The file at [file], ready to upload, once it is within [maxRestoreSize]; throws, before anything
   * is sent, when it can't be read or is over it.
   */
  const upload = async (file: string, maxRestoreSize: number) => {
    const body = await openAsBlob(file)
    if (body.size > maxRestoreSize)
      throw new Error(`The file is over the ${readable(maxRestoreSize)} limit.`)
    return body
  }

  /**
   * Restores the backup the user chooses, once they confirm, uploading it streamed from the disk
   * behind the progress window, then reloads the app on the restored data. A failure before the
   * upload, or a refusal, changed nothing; any other failure may have come after the data was
   * replaced, so the app reloads on whatever it now has. A success whose answer can't be read is
   * still one, its safety copy unnamed.
   */
  const restore = alone(async ({ port, token }) => {
    let format: BackupFormat
    try {
      format = await formatOf(port, token)
    } catch (error) {
      return restoreFailed(error, NOTHING_CHANGED)
    }
    const file = await shell.dialogs.openBackup(format.extension)
    if (!file) return "cancelled"
    const question = restoreQuestion(file, format.safetyCopies)
    if (!(await shell.dialogs.confirmRestore(question))) return "cancelled"
    let body: Blob
    try {
      body = await upload(file, format.maxRestoreSize)
    } catch (error) {
      return restoreFailed(error, NOTHING_CHANGED)
    }
    let response: Response
    shell.progress.show()
    try {
      response = await fetch(endpoint(port), {
        method: "PUT",
        headers: { ...bearer(token), "Content-Type": UPLOAD_TYPE },
        body,
        signal: AbortSignal.timeout(restoreTimeout(body.size)),
        dispatcher: longRequests,
      } as RequestInit)
      if (!response.ok)
        throw new Refused(await refusal(response), response.status)
    } catch (error) {
      shell.progress.hide()
      if (!(error instanceof Refused && UNTOUCHED.has(error.status)))
        shell.reload()
      return restoreFailed(error)
    }
    const safetyCopy = await response
      .json()
      .then((answer) => (answer as { safetyCopy?: unknown }).safetyCopy)
      .catch(() => undefined)
    shell.progress.hide()
    shell.reload()
    await shell.dialogs.tell({
      type: "info",
      message: "Restored",
      detail:
        typeof safetyCopy === "string"
          ? `Restored from ${file}. The data from before is saved as ${safetyCopy}.`
          : `Restored from ${file}. The data from before is saved ${format.safetyCopies}.`,
    })
    return "done"
  })

  return { backUp, restore }
}
SCAFFOLD_EOF
cat > desktop/src/main/page.ts <<'SCAFFOLD_EOF'
/**
 * The Content Security Policy of the shell's own pages, the failure page and the API key page: no
 * script at all, their preloads being all they run, and nothing fetched; their styles are inline.
 */
export const PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

/** [text] with the characters HTML gives meaning to escaped, for a page with no script. */
export const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!
  )

/** The styles every page of the shell's shares. */
const COMMON_STYLE = `body{margin:0;padding:24px;font:14px/1.5 system-ui,sans-serif;background:#fafafa;color:#222}
h1{font-size:18px;margin:0 0 8px}
.actions{display:flex;gap:8px;margin-top:16px}
button{font:inherit;padding:6px 16px}`

/**
 * One of the shell's own pages: the document with its [title], escaped, the common styles and the
 * page's own [style], then its [body], which the caller has escaped. It has no script.
 */
export const shellPage = ({
  title,
  style,
  body,
}: {
  title: string
  style: string
  body: string
}) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
${COMMON_STYLE}
${style}
</style>
${body}
</html>
`

/**
 * The splash the app shows while it starts, as a data URL: the app's [name] and what it is [doing],
 * escaped, centred, with no script and nothing fetched.
 */
export const splashUrl = (name: string, doing: string) =>
  `data:text/html;charset=utf-8,${encodeURIComponent(
    `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escapeHtml(name)}</title><style>html{height:100%;display:grid;place-items:center;font:16px system-ui;background:#fafafa;color:#333}</style><p>${escapeHtml(doing)}</p>`
  )}`
SCAFFOLD_EOF
cat > desktop/src/main/windows.ts <<'SCAFFOLD_EOF'
import { shownWindow } from "./lifecycle.ts"

/** The screens the app moves between: it shows one at a time, and runs as long as its user closes none. */
const SCREENS = ["splash", "main", "failed"] as const

/** The app's windows by role: the three screens, and the API key window beside them. */
export type Role = (typeof SCREENS)[number] | "keys"

/** The size the main window opens at. */
export const OPENING_SIZE = { width: 1280, height: 800 }
/** The narrowest width the design document supports, which the main window can't be made narrower than. */
export const MIN_WIDTH = 1024

/** The main window's size and minimum width on a screen with [workArea] free: never more than it has. */
export const mainWindowSize = (workArea: {
  width: number
  height: number
}) => ({
  width: Math.min(OPENING_SIZE.width, workArea.width),
  height: Math.min(OPENING_SIZE.height, workArea.height),
  minWidth: Math.min(MIN_WIDTH, workArea.width),
})

type Window = {
  isDestroyed(): boolean
  isVisible(): boolean
  destroy(): void
  once(event: "closed", listener: () => void): unknown
}

/** The order a second launch looks for a window to focus in: a screen first, the API key window last. */
const FOCUS: Role[] = ["failed", "main", "splash", "keys"]

/**
 * The app's open windows, and the one rule for when closing one quits the app: when its user closes
 * a screen, whatever other window is open, the API key window or one the project adds. The app
 * replacing a screen with the next quits nothing: it forgets the old one before destroying it.
 */
export class Windows<W extends Window> {
  private open: Partial<Record<Role, W>> = {}
  private readonly quit: () => void

  /** Windows whose user, closing a screen, calls [quit]. */
  constructor(quit: () => void) {
    this.quit = quit
  }

  /** The window in [role], or null when there's none or it was destroyed. */
  get(role: Role): W | null {
    const window = this.open[role]
    return window && !window.isDestroyed() ? window : null
  }

  /** Holds [window] in [role] until it closes, which quits the app when it is a screen its user closed. */
  set(role: Role, window: W) {
    this.open[role] = window
    window.once("closed", () => {
      if (this.open[role] !== window) return
      delete this.open[role]
      if (!SCREENS.some((screen) => screen === role)) return
      this.quit()
      // At once, as the quit waits for the backend to stop, and a main window still loading would show.
      this.closeAllBut(null)
    })
  }

  /** Forgets every window but [keep], the API key window among them, and destroys them. */
  closeAllBut(keep: W | null) {
    for (const [role, window] of Object.entries(this.open) as [Role, W][]) {
      if (window === keep) continue
      delete this.open[role]
      if (!window.isDestroyed()) window.destroy()
    }
  }

  /** The window a second launch focuses: the first shown in FOCUS's order. */
  shown(): W | undefined {
    return shownWindow(FOCUS.map((role) => this.get(role)))
  }
}
SCAFFOLD_EOF
cat > desktop/src/preload/api-key.ts <<'SCAFFOLD_EOF'
import { ipcRenderer } from "electron"
import { wireApiKeyPage } from "./apikey-page.ts"

// The API key window's preload: it only asks for the key's status, a new key and a copy of it, and
// the main process checks each message came from the API key page
// (https://www.electronjs.org/docs/latest/tutorial/security#17-validate-the-sender-of-all-ipc-messages).
window.addEventListener(
  "DOMContentLoaded",
  () => void wireApiKeyPage(document, (channel) => ipcRenderer.invoke(channel))
)
SCAFFOLD_EOF
cat > desktop/src/preload/apikey-page.ts <<'SCAFFOLD_EOF'
import type { KeyStatus, NewKey } from "../main/apikey.ts"

/** The channels the API key page asks the main process on, and the only ones it answers from it. */
export const STATUS = "api-key:status"
export const GENERATE = "api-key:generate"
export const COPY = "api-key:copy"

type Shown = { textContent: string | null; hidden: boolean }
type Button = Shown & {
  disabled: boolean
  addEventListener(type: "click", listener: () => void): void
}

/** What the page says of a key that exists, by its prefix, and of none. */
const said = ({ exists, prefix, createdAt }: KeyStatus) =>
  exists
    ? `The key starting ${prefix} was generated ${createdAt}. It can't be shown again: regenerate it to get a new one.`
    : "There's no API key yet, so no script can call the API."

/** [error]'s message, without the "Error invoking remote method '…': Error: " Electron puts before it. */
const messageOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']*': (?:\w*Error: )?/,
    ""
  )

/**
 * Wires the API key page in [doc] to the main process through [invoke]. Generate stays disabled
 * until the page knows whether a key exists, and while it can't ask, Retry asks again. Generate
 * shows a new key; once a key exists it is Regenerate, which first warns that scripts using the
 * current key will stop working and waits for a second click, or Cancel. Copy has the main process
 * copy the key, since a sandboxed page has no clipboard of its own. As the failure page's, the page
 * runs no script and the preload exposes nothing to it: it reaches the page's DOM itself.
 */
export async function wireApiKeyPage(
  doc: { getElementById(id: string): unknown },
  invoke: (channel: string) => Promise<unknown>
) {
  const [status, key, warning] = ["status", "key", "warning"].map(
    (id) => doc.getElementById(id) as Shown | null
  )
  const [generate, cancel, copy, retry] = [
    "generate",
    "cancel",
    "copy",
    "retry",
  ].map((id) => doc.getElementById(id) as Button | null)
  if (!status || !key || !warning || !generate || !cancel || !copy || !retry)
    return
  let current: KeyStatus | null = null
  let confirming = false
  const failed = (error: unknown) => {
    status.textContent = `Couldn't ask the backend: ${messageOf(error)}.`
  }
  const settle = () => {
    confirming = false
    warning.hidden = true
    cancel.hidden = true
    generate.textContent = current?.exists ? "Regenerate" : "Generate"
  }
  const show = (shown: KeyStatus) => {
    current = shown
    status.textContent = said(shown)
    settle()
  }
  const ask = async () => {
    retry.hidden = true
    generate.disabled = true
    try {
      show((await invoke(STATUS)) as KeyStatus)
      generate.disabled = false
    } catch (error) {
      failed(error)
      retry.hidden = false
    }
  }
  generate.addEventListener("click", () => {
    if (current?.exists && !confirming) {
      confirming = true
      warning.textContent = `Every script using the key starting ${current.prefix} will stop working. Regenerate it?`
      warning.hidden = false
      cancel.hidden = false
      generate.textContent = "Confirm regenerate"
      return
    }
    generate.disabled = true
    cancel.hidden = true
    void (invoke(GENERATE) as Promise<NewKey>)
      .then((made) => {
        key.textContent = made.key
        copy.disabled = false
        show({ exists: true, prefix: made.prefix, createdAt: made.createdAt })
        status.textContent = "Copy the key now: it won't be shown again."
      }, failed)
      .finally(() => {
        generate.disabled = false
        if (confirming) settle()
      })
  })
  cancel.addEventListener("click", settle)
  copy.addEventListener("click", () => void invoke(COPY).catch(failed))
  retry.addEventListener("click", () => void ask())
  await ask()
}
SCAFFOLD_EOF
cat > desktop/package.json <<'SCAFFOLD_EOF'
{
  "name": "desk-desktop",
  "productName": "desk",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "out/main/index.js",
  "scripts": { "dev": "node scripts/dev.ts", "build": "electron-vite build", "typecheck": "tsc --noEmit", "lint": "eslint .", "test": "vitest run", "test:e2e": "node scripts/e2e.ts" },
  "devDependencies": { "electron": "45.7.0", "electron-vite": "6.0.0", "typescript": "6.0.3", "vitest": "5.1.2", "@playwright/test": "1.65.2", "undici": "8.14.1" }
}
SCAFFOLD_EOF
cat > frontend/package.json <<'SCAFFOLD_EOF'
{
  "name": "desk",
  "private": true,
  "type": "module",
  "scripts": { "dev": "vite", "build": "tsc -b && vite build", "test": "vitest run" },
  "dependencies": { "get-nonce": "1.0.1", "radix-ui": "^1.4.0", "react": "^19.2.0", "react-dom": "^19.2.0", "recharts": "^3.2.0" },
  "devDependencies": { "vite": "^8.0.0", "typescript": "^6.0.0", "vitest": "^5.0.0", "@testing-library/react": "^16.3.0", "@testing-library/user-event": "^14.6.0" }
}
SCAFFOLD_EOF
cat > frontend/vite.config.ts <<'SCAFFOLD_EOF'
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [react()],
  server: {
    port: 24321,
    strictPort: true,
    proxy: {
      "/api/": {
        target: "http://127.0.0.1:47321",
        changeOrigin: true,
        headers: { Authorization: "Bearer dev-ui-token-not-a-secret" },
      },
    },
  },
})
SCAFFOLD_EOF
cat > frontend/src/main.tsx <<'SCAFFOLD_EOF'
import { applyStyleNonce } from "./style-nonce.ts"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "./index.css"
import { RevenueChart } from "./RevenueChart.tsx"

applyStyleNonce()

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RevenueChart />
  </StrictMode>
)
SCAFFOLD_EOF
cat > frontend/src/style-nonce.ts <<'SCAFFOLD_EOF'
import { setNonce } from "get-nonce"

/**
 * Hands the page's style nonce to get-nonce, where the libraries that inject a style element read
 * it, Radix's dialogs, popovers and menus among them. The desktop shell names the nonce in a
 * `csp-nonce` meta element, in the form Vite reads it, and its Content Security Policy blocks every
 * injected style without it. Returns the nonce, or undefined on a page that names none, which is
 * left as it is.
 */
export function applyStyleNonce(page: Document = document): string | undefined {
  const meta = page.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')
  // The property, as a browser hides the attribute's value once the page is parsed.
  const nonce = meta?.nonce || undefined
  if (nonce) setNonce(nonce)
  return nonce
}
SCAFFOLD_EOF
cat > frontend/src/components/ui/chart.tsx <<'SCAFFOLD_EOF'
import * as React from "react"
import * as RechartsPrimitive from "recharts"

// Format: { THEME_NAME: CSS_SELECTOR }
const THEMES = { light: "", dark: ".dark" } as const

export type ChartConfig = {
  [k in string]: {
    label?: React.ReactNode
  } & (
    | { color?: string; theme?: never }
    | { color?: never; theme: Record<keyof typeof THEMES, string> }
  )
}

type ChartContextProps = {
  config: ChartConfig
}

const ChartContext = React.createContext<ChartContextProps | null>(null)

export function useChart() {
  const context = React.useContext(ChartContext)

  if (!context) {
    throw new Error("useChart must be used within a <ChartContainer />")
  }

  return context
}

export function ChartContainer({
  id,
  className,
  children,
  config,
  ...props
}: React.ComponentProps<"div"> & {
  config: ChartConfig
  children: React.ComponentProps<
    typeof RechartsPrimitive.ResponsiveContainer
  >["children"]
}) {
  const uniqueId = React.useId()
  const chartId = `chart-${id || uniqueId.replace(/:/g, "")}`

  return (
    <ChartContext.Provider value={{ config }}>
      <div
        data-slot="chart"
        data-chart={chartId}
        className={className}
        {...props}
      >
        <ChartStyle id={chartId} config={config} />
        <RechartsPrimitive.ResponsiveContainer>
          {children}
        </RechartsPrimitive.ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  )
}

const ChartStyle = ({ id, config }: { id: string; config: ChartConfig }) => {
  const colorConfig = Object.entries(config).filter(
    ([, config]) => config.theme || config.color
  )

  if (!colorConfig.length) {
    return null
  }

  return (
    <style
      dangerouslySetInnerHTML={{
        __html: Object.entries(THEMES)
          .map(
            ([theme, prefix]) => `
${prefix} [data-chart=${id}] {
${colorConfig
  .map(([key, itemConfig]) => {
    const color =
      itemConfig.theme?.[theme as keyof typeof itemConfig.theme] ||
      itemConfig.color
    return color ? `  --color-${key}: ${color};` : null
  })
  .join("\n")}
}
`
          )
          .join("\n"),
      }}
    />
  )
}

export const ChartTooltip = RechartsPrimitive.Tooltip
SCAFFOLD_EOF
cat > frontend/src/RevenueChart.tsx <<'SCAFFOLD_EOF'
import { Bar, BarChart, XAxis } from "recharts"
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart"

const data = [
  { month: "January", online: 186, store: 80 },
  { month: "February", online: 305, store: 200 },
  { month: "March", online: 237, store: 120 },
]

const config = {
  online: { label: "Online", theme: { light: "#2563eb", dark: "#60a5fa" } },
  store: { label: "In store", color: "#16a34a" },
} satisfies ChartConfig

/** The dashboard's revenue by month, online and in store. */
export function RevenueChart() {
  return (
    <ChartContainer config={config} className="min-h-[200px] w-full">
      <BarChart data={data}>
        <XAxis dataKey="month" />
        <ChartTooltip />
        <Bar dataKey="online" fill="var(--color-online)" />
        <Bar dataKey="store" fill="var(--color-store)" />
      </BarChart>
    </ChartContainer>
  )
}
SCAFFOLD_EOF
cat > backend/src/main/resources/application.properties <<'SCAFFOLD_EOF'
spring.application.name=desk

# The app's data is one SQLite file in app.data-dir: the folder the desktop shell passes, else ./data
# under bootRun. SqliteDataDirectory makes the folder when it is missing.
spring.datasource.url=jdbc:sqlite:${app.data-dir:./data}/app.db
# Only the test classpath has this file, which points app.data-dir under build/ for every runner of
# the tests: Gradle, the IDE, the mutation sweep.
# test-local-api.properties, only on the test classpath too, gives the tests the local API's tokens and a free
# port: imported, it outranks the fixed server.port here, though not classpath:/config/ or a profile's file.
spring.config.import=optional:classpath:test-data.properties,optional:classpath:test-local-api.properties
# SQLite takes one writer at a time, and a transaction that reads then writes can fail at once on
# another connection's write, whatever the timeout, so one pooled connection serialises them
# (https://www.sqlite.org/lang_transaction.html, https://www.sqlite.org/c3ref/busy_handler.html).
spring.datasource.hikari.maximum-pool-size=1
# Code asking for a second connection while the one is held, such as REQUIRES_NEW, waits for it: it
# fails after five seconds rather than the pool's default thirty (skrymer-ai ADR 0030).
spring.datasource.hikari.connection-timeout=5000
# Set on each connection: foreign keys enforced, which SQLite leaves off; the write-ahead log, so a
# reader never blocks the writer; and a wait for a lock another process holds, such as a backup.
spring.datasource.hikari.data-source-properties.foreign_keys=true
spring.datasource.hikari.data-source-properties.journal_mode=WAL
spring.datasource.hikari.data-source-properties.busy_timeout=5000
# The local API (skrymer-ai ADR 0034). The desktop shell passes its per-launch tokens in environment
# variables, APP_LOCALAPI_UITOKEN for the renderer's calls and APP_LOCALAPI_SHELLTOKEN for its own,
# which ps doesn't show and which outrank every properties file, the dev profile's too. No file here
# names a token: without the shell's, only the API key is accepted.
# The only origins a request may name: the app's own page, whose /api calls the shell forwards.
app.local-api.allowed-origins=app://app
# Health answers UP or DOWN and nothing more, to the shell and to callers with the key alike.
management.endpoint.health.show-details=never
management.endpoint.health.show-components=never
# MCP for AI agents, beside REST (skrymer-ai ADR 0036): streamable HTTP at /mcp, which the guards
# above cover and only the API key reaches. Stateful, so a tool can still stream progress or ask the
# user back; clients of the newest revision fall back to it. Never over stdio: a second backend
# would open the same data.
spring.ai.mcp.server.protocol=STREAMABLE
spring.ai.mcp.server.streamable-http.mcp-endpoint=/mcp
spring.ai.mcp.server.name=${spring.application.name}
# A ping down each agent's open stream every 30s, the SDK's own default, which the client must answer
# (https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/ping): a write to a dead
# connection fails, so a socket an agent left without closing isn't held for good.
spring.ai.mcp.server.streamable-http.keep-alive-interval=30s
# The OpenAPI document the tests generate, committed as openapi.json (skrymer-ai ADR 0040), says the responses
# are JSON rather than */*. springdoc is on the tests' classpath alone, so the running app serves no document.
springdoc.default-produces-media-type=application/json
server.address=127.0.0.1
server.port=47321
management.endpoints.web.base-path=/api/actuator
SCAFFOLD_EOF
cat > CLAUDE.md <<'SCAFFOLD_EOF'
# Initech

A desktop app: the React SPA in frontend/, the Spring Boot backend in backend/, and the Electron shell in desktop/.
SCAFFOLD_EOF
