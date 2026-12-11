import {
  app,
  BrowserWindow,
  net,
  protocol,
  session,
  type Session,
} from "electron"
import type { ChildProcess } from "node:child_process"
import { existsSync, readdirSync, statSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import {
  abortStartup,
  healthUrl,
  healthWaitFor,
  javaArgs,
  portTaken,
  signalGroup,
  spawnBackend,
  stopBackend,
  waitForHealth,
} from "./backend.ts"
import {
  APP_ORIGIN,
  SCHEME,
  assetPath,
  contentType,
  forwardUrl,
  isApiCall,
} from "./protocol.ts"
import { CSP, devCsp, guardContents, webPreferences } from "./security.ts"
import { resolveJar, settingsFrom, type Settings } from "./settings.ts"

// app:// is a standard, secure scheme, so the SPA gets an origin of its own, fetch, and relative
// /api calls (https://www.electronjs.org/docs/latest/api/protocol#protocolregisterschemesasprivilegedcustomschemes).
// It must be registered before the app is ready.
protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
])

const SPLASH = `data:text/html;charset=utf-8,${encodeURIComponent(
  `<!doctype html><meta charset="utf-8"><title>${app.getName()}</title><style>html{height:100%;display:grid;place-items:center;font:16px system-ui;background:#fafafa;color:#333}</style><p>Starting ${app.getName()}…</p>`
)}`

let backend: ChildProcess | null = null
let main: BrowserWindow | null = null
/** The settings, resolved once at startup, before any window exists. */
let current: Settings | null = null

/** The settings from the environment; in spawn mode, the jar bootJar wrote when it names a folder. */
function settings(): Settings {
  const read = settingsFrom(process.env, {
    userData: app.getPath("userData"),
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    isPackaged: app.isPackaged,
  })
  return resolveJar(read, {
    isDirectory: (path) => existsSync(path) && statSync(path).isDirectory(),
    list: (path) => readdirSync(path),
  })
}

/** No permission is ever granted, and every response carries the policy. */
function harden(ses: Session, { devUrl }: Settings) {
  ses.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false)
  )
  ses.setPermissionCheckHandler(() => false)
  ses.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [devUrl ? devCsp(devUrl) : CSP],
      },
    })
  })
}

// Every window, the splash included, is guarded with the settings resolved at startup.
app.on("web-contents-created", (_event, contents) =>
  guardContents(contents, current?.devUrl ?? null)
)

/** Serves the built SPA from [root], and forwards /api calls to the backend on [port]. */
function serveApp(root: string, port: number) {
  protocol.handle(SCHEME, async (request) => {
    if (isApiCall(request.url)) {
      // #249 adds the per-launch token here.
      return net.fetch(forwardUrl(request.url, port), {
        method: request.method,
        headers: request.headers,
        body: request.body,
        duplex: "half",
      } as RequestInit)
    }
    const file = assetPath(root, request.url, existsSync)
    if (!file) return new Response("Forbidden", { status: 403 })
    try {
      return new Response(await readFile(file), {
        headers: {
          "Content-Type": contentType(file),
          "Content-Security-Policy": CSP,
        },
      })
    } catch {
      return new Response("Not found", { status: 404 })
    }
  })
}

function window(options: { show: boolean; preload?: string; dev: boolean }) {
  return new BrowserWindow({
    width: options.preload ? 1200 : 420,
    height: options.preload ? 800 : 240,
    show: options.show,
    frame: Boolean(options.preload),
    webPreferences: webPreferences({
      preload: options.preload,
      dev: options.dev,
      args: [`--desktop-version=${app.getVersion()}`],
    }),
  })
}

async function start() {
  const resolved = settings()
  current = resolved
  const dev = resolved.devUrl !== null
  harden(session.defaultSession, resolved)
  serveApp(resolved.frontendDir, resolved.port)
  const splash = window({ show: true, dev })
  await splash.loadURL(SPLASH)

  let exited: string | null = null
  if (resolved.mode === "spawn") {
    // PR 4 of #247 picks another port and tells the user; until then a taken port stops the app.
    if (await portTaken(resolved.port)) {
      throw new Error(
        `The backend's port ${resolved.port} is taken on 127.0.0.1. Stop what listens on it, or set DESKTOP_BACKEND_PORT.`
      )
    }
    backend = spawnBackend(resolved.java, javaArgs(resolved))
    backend.once(
      "error",
      (error) =>
        (exited = `the backend could not start with ${resolved.java}: ${error.message}`)
    )
    backend.once(
      "exit",
      (code, signal) =>
        (exited = `the backend exited (${signal ?? code}) before it was healthy`)
    )
  }
  await waitForHealth(healthUrl(resolved.port), {
    ...healthWaitFor(resolved.mode),
    failed: () => exited,
    progress: (elapsed) =>
      console.log(
        `Waiting for the backend at ${healthUrl(resolved.port)}: ${Math.round(elapsed / 1000)}s${resolved.mode === "attach" ? " (is just up running it?)" : ""}`
      ),
  })

  main = window({
    show: false,
    preload: join(import.meta.dirname, "../preload/index.cjs"),
    dev,
  })
  main.once("ready-to-show", () => {
    main?.show()
    splash.destroy()
  })
  await main.loadURL(resolved.devUrl ?? `${APP_ORIGIN}/`)
}

/** Stops the backend before the app quits, whichever way it quits. */
function stopOnQuit() {
  let stopping = false
  app.on("before-quit", (event) => {
    if (!backend || backend.exitCode !== null || backend.signalCode !== null)
      return
    event.preventDefault()
    if (stopping) return
    stopping = true
    stopBackend(backend).finally(() => app.quit())
  })
  // Whatever got past before-quit, such as app.exit, still takes the backend down with it.
  const kill = () => backend && signalGroup(backend, "SIGKILL")
  app.on("will-quit", kill)
  process.on("exit", kill)
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(signal, () => app.quit())
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on("second-instance", () => {
    if (!main) return
    if (main.isMinimized()) main.restore()
    main.focus()
  })
  stopOnQuit()
  app.on("window-all-closed", () => app.quit())
  app
    .whenReady()
    .then(start)
    .catch((error: unknown) =>
      // A backend already spawned is stopped, and waited for, before the app exits.
      abortStartup(error, {
        backend,
        stop: stopBackend,
        exit: (code) => app.exit(code),
        log: (line) => console.error(line),
      })
    )
}
