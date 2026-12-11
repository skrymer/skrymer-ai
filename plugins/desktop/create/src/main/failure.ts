import { SCHEME } from "./protocol.ts"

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

/**
 * The failure page's Content Security Policy: no script at all, its preload being all it runs, and
 * nothing fetched; its styles are inline.
 */
export const FAILURE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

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

/** The failure of a [port] something else listens on: there's no other port to fall back to, as scripts and AI clients rely on it. */
export const portTakenFailure = (port: number): Failure => ({
  reason: `Port ${port} on 127.0.0.1 is taken by another program, so the backend can't start.`,
  hint: `Stop the program listening on port ${port}, or move the app to another port: set DESKTOP_BACKEND_PORT, or change BACKEND_PORT in desktop/src/main/port.ts along with the backend's server.port and the frontend's Vite proxy.`,
})

const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!
  )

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
${tail.length ? `<pre>${escape(tail.join("\n"))}</pre>` : "<p>The backend wrote nothing to its log.</p>"}
<p>The full log is at <code id="log-path">${escape(logPath)}</code>.</p>`
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>${escape(app)}: something went wrong</title>
<style>
body{margin:0;padding:24px;font:14px/1.5 system-ui,sans-serif;background:#fafafa;color:#222}
h1{font-size:18px;margin:0 0 8px}
pre{background:#111;color:#eee;padding:12px;border-radius:6px;max-height:50vh;overflow:auto;font:12px/1.4 ui-monospace,monospace;white-space:pre-wrap}
code{font:12px ui-monospace,monospace}
.actions{display:flex;gap:8px;margin-top:16px}
button{font:inherit;padding:6px 16px}
</style>
<main data-failure>
<h1>${escape(app)} stopped</h1>
<p id="reason">${escape(failure.reason)}</p>
${failure.hint ? `<p id="hint">${escape(failure.hint)}</p>` : ""}
${log}
<div class="actions"><button id="restart" type="button">Restart</button><button id="quit" type="button">Quit</button></div>
</main>
</html>
`
}

/** What fromFailurePage reads of an IPC message's event. */
type Sent = { sender: unknown; senderFrame: { origin: string } | null }

/**
 * Whether [event] came from the failure window's [contents], from its page at the failure origin:
 * the sender is validated on every message (https://www.electronjs.org/docs/latest/tutorial/security#17-validate-the-sender-of-all-ipc-messages).
 */
export function fromFailurePage(event: Sent, contents: unknown): boolean {
  return (
    contents !== null &&
    contents !== undefined &&
    event.sender === contents &&
    event.senderFrame?.origin === FAILURE_ORIGIN
  )
}
