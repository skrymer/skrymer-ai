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
