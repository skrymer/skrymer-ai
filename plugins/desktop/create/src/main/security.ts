import type { WebPreferences } from "electron"
import { API_KEY_URL } from "./apikey.ts"
import { FAILURE_URL } from "./failure.ts"
import { PAGE_CSP } from "./page.ts"
import { APP_ORIGIN } from "./protocol.ts"

/**
 * The built app's Content Security Policy: its own origin only, for scripts, styles and API calls
 * alike (https://www.electronjs.org/docs/latest/tutorial/security#7-define-a-content-security-policy).
 */
export const CSP =
  "default-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"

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
