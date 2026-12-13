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
