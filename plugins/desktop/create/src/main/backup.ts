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
 * File ▸ Back up… and File ▸ Restore… (skrymer-ai ADR 0035): the shell asks the backend for a
 * backup, `GET /api/backup`, and saves it where the user chose, or uploads the file the user chose,
 * `PUT /api/backup`, once they have confirmed it replaces all the data. Only the main process asks,
 * with the shell's own token: the renderer's calls never reach the endpoints, and no file path
 * crosses HTTP, only the bytes.
 *
 * A restore checks the file against the backend's limit, `GET /api/backup/limits`, before it uploads:
 * the backend answers 413 to a larger one, but Tomcat then closes the connection on the rest of the
 * upload, and fetch sees the closed socket, not the answer
 * (https://tomcat.apache.org/tomcat-11.0-doc/config/http.html, maxSwallowSize).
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

/** The open dialog's filters: backups first, then any file, since a backup may be named otherwise. */
export const BACKUP_FILTERS = [
  { name: "Backups", extensions: ["db"] },
  { name: "All files", extensions: ["*"] },
]

/**
 * [path] as the backup's file: with .db added when the user typed a name without an extension.
 * Electron's filters narrow the files a dialog shows and promise no extension
 * (https://www.electronjs.org/docs/latest/api/dialog), and Linux's save dialog adds none.
 */
export const withDbExtension = (path: string) =>
  extname(path) ? path : `${path}.db`

/** The content type of a backup, a SQLite file (https://www.iana.org/assignments/media-types/application/vnd.sqlite3). */
const SQLITE_TYPE = "application/vnd.sqlite3"

/** What the shell tells the user once a backup or restore is done, or has failed. */
export type Notice = { type: "info" | "error"; message: string; detail: string }

/** The native dialogs the flows ask through, which the e2e tests stub. */
export type Dialogs = {
  /** Where to save a backup, offering [defaultPath]; null when cancelled. */
  saveTo: (defaultPath: string) => Promise<string | null>
  /** Which backup to restore; null when cancelled. */
  openBackup: () => Promise<string | null>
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
  /** The folder the backend saves the data in before each restore. */
  safetyFolder: () => string
  /** The path the save dialog offers. */
  defaultPath: () => string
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
 * too large, or a file that failed a check. Any other failure may have come after the data was
 * replaced.
 */
const UNTOUCHED = new Set([409, 413, 422])

/** [error]'s message as a sentence. */
const sentence = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  return /[.!?]$/.test(message) ? message : `${message}.`
}

/** The confirmation before a restore of [file]: everything is replaced, and the data now is saved in [folder] first. */
export const restoreQuestion = (file: string, folder: string) => ({
  message: "Replace all of the app's data with this backup?",
  detail: `Restoring ${file} replaces everything in the app now. The data as it is now is saved first, in ${folder}, where the last three such copies are kept.`,
})

/** The name a backup of [app] made on [date] is offered under. */
export const backupName = (app: string, date: Date) => {
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()]
  return `${app}-backup-${day.map((part) => String(part).padStart(2, "0")).join("-")}.db`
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

  /** Saves a backup where the user chooses, written beside it first so a failure leaves no half file. */
  const backUp = alone(async ({ port, token }) => {
    const target = await shell.dialogs.saveTo(shell.defaultPath())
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
      await shell.dialogs.tell({
        type: "error",
        message: "Couldn't back up",
        detail: sentence(error),
      })
      return "failed"
    }
    await shell.dialogs.tell({
      type: "info",
      message: "Backed up",
      detail: `Saved to ${target}.`,
    })
    return "done"
  })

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
   * The file at [file], ready to upload, once it is within the backend's limit; throws, before
   * anything is sent, when it can't be read, the limit can't be asked, or the file is over it.
   */
  const upload = async (file: string, port: number, token: string) => {
    const body = await openAsBlob(file)
    const response = await fetch(`${endpoint(port)}/limits`, {
      headers: bearer(token),
    })
    if (!response.ok)
      throw new Refused(await refusal(response), response.status)
    const { maxRestoreSize } = (await response.json()) as {
      maxRestoreSize: number
    }
    if (body.size > maxRestoreSize)
      throw new Error(`The file is over the ${readable(maxRestoreSize)} limit.`)
    return body
  }

  /**
   * Restores the backup the user chooses, once they confirm, uploading it streamed from the disk
   * behind the progress window, then reloads the app on the restored data. A failure before the
   * upload, or a refusal, changed nothing; any other failure may have come after the data was
   * replaced, so the app reloads on whatever it now has. A success whose answer can't be read is
   * still one, its safety copy's file unknown.
   */
  const restore = alone(async ({ port, token }) => {
    const file = await shell.dialogs.openBackup()
    if (!file) return "cancelled"
    const folder = shell.safetyFolder()
    if (!(await shell.dialogs.confirmRestore(restoreQuestion(file, folder))))
      return "cancelled"
    let body: Blob
    try {
      body = await upload(file, port, token)
    } catch (error) {
      return restoreFailed(error, NOTHING_CHANGED)
    }
    let response: Response
    shell.progress.show()
    try {
      response = await fetch(endpoint(port), {
        method: "PUT",
        headers: { ...bearer(token), "Content-Type": SQLITE_TYPE },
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
          ? `Restored from ${file}. The data from before is saved at ${safetyCopy}.`
          : `Restored from ${file}. The data from before is saved in ${folder}.`,
    })
    return "done"
  })

  return { backUp, restore }
}
