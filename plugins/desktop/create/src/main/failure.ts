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
