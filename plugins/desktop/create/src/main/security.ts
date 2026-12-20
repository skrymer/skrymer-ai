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
 * inline style without the nonce (skrymer-ai ADR 0052).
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
