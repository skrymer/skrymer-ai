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
