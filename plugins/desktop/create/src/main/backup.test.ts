import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Agent } from "undici"
import { afterEach, describe, expect, it } from "vitest"
import {
  BACKUP_FILTERS,
  backupMenu,
  backupName,
  LONG_REQUEST,
  progressPage,
  restoreQuestion,
  withDbExtension,
  type Dialogs,
  type Notice,
} from "./backup.ts"

const zone = process.env.TZ
afterEach(() => {
  process.env.TZ = zone
})

/** A backend that answers the limits, then fails to take the upload, as one that went away would. */
function uploadFails() {
  return (async (url: string) => {
    if (url.endsWith("/limits"))
      return new Response(JSON.stringify({ maxRestoreSize: 1024 ** 3 }))
    throw new TypeError("fetch failed")
  }) as unknown as typeof globalThis.fetch
}

/** A folder of the test's own. */
const folder = () => mkdtempSync(join(tmpdir(), "backup-test-"))

/** Dialogs answering [answers], the questions and notices they get recorded. */
function dialogs(answers: {
  saveTo?: string | null
  openBackup?: string | null
  confirm?: boolean
}) {
  const asked: string[] = []
  const told: Notice[] = []
  const fake: Dialogs = {
    saveTo: async (defaultPath) => (
      asked.push(`save ${defaultPath}`),
      answers.saveTo ?? null
    ),
    openBackup: async () => (asked.push("open"), answers.openBackup ?? null),
    confirmRestore: async ({ message }) => (
      asked.push(`confirm ${message}`),
      answers.confirm ?? false
    ),
    tell: async (notice) => void told.push(notice),
  }
  return { fake, asked, told }
}

/** A request as the fake backend saw it, the undici options among its init. */
type Sent = { url: string; init: RequestInit & { dispatcher?: unknown } }

/**
 * A stand-in for fetch answering [body] with [status] for a backup or restore, the requests it gets
 * recorded in [requests], and the limits, a restore of up to [maxRestoreSize] bytes, to a request for
 * them, recorded in [asked].
 */
function backend(
  body: BodyInit | null,
  status = 200,
  maxRestoreSize = 1024 ** 3
) {
  const requests: Sent[] = []
  const asked: Sent[] = []
  const fetch = (async (url: string, init: Sent["init"]) => {
    if (url.endsWith("/limits")) {
      asked.push({ url, init })
      return new Response(JSON.stringify({ maxRestoreSize }))
    }
    requests.push({ url, init })
    return new Response(body, { status })
  }) as unknown as typeof globalThis.fetch
  return { requests, asked, fetch }
}

/** The shell around [menu]'s flows: the backend on 47123 with the shell's token, and what it showed. */
function shell(
  { fake }: ReturnType<typeof dialogs>,
  fetch: typeof globalThis.fetch,
  running = true
) {
  const shown: string[] = []
  return {
    shown,
    menu: backupMenu({
      dialogs: fake,
      backend: () => (running ? { port: 47123, token: "shell-token" } : null),
      progress: {
        show: () => void shown.push("progress"),
        hide: () => void shown.push("hidden"),
      },
      reload: () => void shown.push("reloaded"),
      safetyFolder: () => "/data/backups",
      defaultPath: () => "/home/me/shop-backup.db",
      fetch,
    }),
  }
}

const problem = (detail: string) =>
  JSON.stringify({ status: 422, title: "Unprocessable Content", detail })

describe("File ▸ Back up…", () => {
  it("saves the backend's backup to the file the user chose, asking with the shell's own token", async () => {
    // Given a backend answering a backup, and the user choosing where to save it
    const dir = folder()
    const target = join(dir, "shop.db")
    const answers = dialogs({ saveTo: target })
    const { requests, fetch } = backend("SQLite format 3\0pages")
    const { menu } = shell(answers, fetch)

    // When Back up… is chosen
    const outcome = await menu.backUp()

    // Then it offered the default path, got the backup with the shell's token, and saved it whole, leaving nothing else
    expect(answers.asked).toEqual(["save /home/me/shop-backup.db"])
    expect(requests[0]!.url).toBe("http://127.0.0.1:47123/api/backup")
    expect(requests[0]!.init.method ?? "GET").toBe("GET")
    expect(requests[0]!.init.headers).toEqual({
      Authorization: "Bearer shell-token",
    })
    expect(readFileSync(target, "utf8")).toBe("SQLite format 3\0pages")
    expect(readdirSync(dir)).toEqual(["shop.db"])
    expect(outcome).toBe("done")
    expect(answers.told).toEqual([
      { type: "info", message: "Backed up", detail: `Saved to ${target}.` },
    ])
  })

  it("does nothing more when the user cancels the save dialog", async () => {
    // Given the user cancelling the save dialog
    const answers = dialogs({ saveTo: null })
    const { requests, fetch } = backend("")
    const { menu } = shell(answers, fetch)

    // When Back up… is chosen
    const outcome = await menu.backUp()

    // Then nothing was asked of the backend, and nothing told
    expect(outcome).toBe("cancelled")
    expect(requests).toEqual([])
    expect(answers.told).toEqual([])
  })

  it("shows why the backend refused, and writes no file", async () => {
    // Given a backend refusing the backup
    const dir = folder()
    const answers = dialogs({ saveTo: join(dir, "shop.db") })
    const { fetch } = backend(problem("Not today."), 500)
    const { menu } = shell(answers, fetch)

    // When Back up… is chosen
    const outcome = await menu.backUp()

    // Then the error says why, and the folder is empty
    expect(outcome).toBe("failed")
    expect(answers.told).toEqual([
      { type: "error", message: "Couldn't back up", detail: "Not today." },
    ])
    expect(readdirSync(dir)).toEqual([])
  })
})

describe("File ▸ Restore…", () => {
  it("asks first, then uploads the chosen file with the shell's token behind a progress window, reloads the app and says where the safety copy is", async () => {
    // Given a backup file, a user who chooses it and confirms, and a backend that restores it
    const file = join(folder(), "old.db")
    writeFileSync(file, "SQLite format 3\0old")
    const answers = dialogs({ openBackup: file, confirm: true })
    const { requests, fetch } = backend(
      JSON.stringify({
        safetyCopy: "/data/backups/before-restore-20261212.db",
      })
    )
    const { menu, shown } = shell(answers, fetch)

    // When Restore… is chosen
    const outcome = await menu.restore()

    // Then it asked which file and confirmed, PUT the file's bytes with the shell's token, and reloaded once done
    expect(answers.asked).toEqual([
      "open",
      "confirm Replace all of the app's data with this backup?",
    ])
    expect(requests[0]!.url).toBe("http://127.0.0.1:47123/api/backup")
    expect(requests[0]!.init.method).toBe("PUT")
    expect(requests[0]!.init.headers).toEqual({
      Authorization: "Bearer shell-token",
      "Content-Type": "application/vnd.sqlite3",
    })
    expect(await new Response(requests[0]!.init.body).text()).toBe(
      "SQLite format 3\0old"
    )
    expect(shown).toEqual(["progress", "hidden", "reloaded"])
    expect(outcome).toBe("done")
    // And it says where the data from before the restore went
    expect(answers.told).toEqual([
      {
        type: "info",
        message: "Restored",
        detail: `Restored from ${file}. The data from before is saved at /data/backups/before-restore-20261212.db.`,
      },
    ])
  })

  it("does nothing when the user cancels the open dialog", async () => {
    // Given the user cancelling the open dialog
    const answers = dialogs({ openBackup: null })
    const { requests, fetch } = backend("")
    const { menu, shown } = shell(answers, fetch)

    // When Restore… is chosen
    const outcome = await menu.restore()

    // Then it asked nothing more, and sent nothing
    expect(outcome).toBe("cancelled")
    expect(answers.asked).toEqual(["open"])
    expect(requests).toEqual([])
    expect(shown).toEqual([])
  })

  it("sends nothing when the user cancels the confirmation", async () => {
    // Given a file chosen, and the confirmation cancelled
    const answers = dialogs({ openBackup: "/home/me/old.db", confirm: false })
    const { requests, fetch } = backend("")
    const { menu, shown } = shell(answers, fetch)

    // When Restore… is chosen
    const outcome = await menu.restore()

    // Then nothing was uploaded, shown or reloaded
    expect(outcome).toBe("cancelled")
    expect(requests).toEqual([])
    expect(shown).toEqual([])
    expect(answers.told).toEqual([])
  })

  it("shows the backend's reason for refusing a file, and doesn't reload", async () => {
    // Given a file the backend refuses
    const file = join(folder(), "new.db")
    writeFileSync(file, "SQLite format 3\0")
    const answers = dialogs({ openBackup: file, confirm: true })
    const { fetch } = backend(
      problem("The backup is from a newer version of the app."),
      422
    )
    const { menu, shown } = shell(answers, fetch)

    // When Restore… is chosen
    const outcome = await menu.restore()

    // Then the error gives the reason, the progress window went, and the app wasn't reloaded
    expect(outcome).toBe("failed")
    expect(answers.told).toEqual([
      {
        type: "error",
        message: "Couldn't restore",
        detail: "The backup is from a newer version of the app.",
      },
    ])
    expect(shown).toEqual(["progress", "hidden"])
  })

  it("reloads the app after a failure that may have come after the data was replaced, but not after a refusal", async () => {
    // Given a file, and a backend failing with 500, one not answering the upload, and ones refusing it with 422, 409 and 413
    const file = join(folder(), "old.db")
    writeFileSync(file, "SQLite format 3\0")
    const backends = [
      backend(problem("Couldn't restore the backup."), 500).fetch,
      uploadFails(),
      backend(problem("The file is damaged."), 422).fetch,
      backend(
        problem(
          "Another program held the database's lock, so nothing was restored."
        ),
        409
      ).fetch,
      backend(null, 413).fetch,
    ]

    // When Restore… is chosen against each
    const shown = await Promise.all(
      backends.map(async (fetch) => {
        const run = shell(dialogs({ openBackup: file, confirm: true }), fetch)
        await run.menu.restore()
        return run.shown
      })
    )

    // Then the first two reload the app on whatever data it now has, and the refusals leave it be
    expect(shown).toEqual([
      ["progress", "hidden", "reloaded"],
      ["progress", "hidden", "reloaded"],
      ["progress", "hidden"],
      ["progress", "hidden"],
      ["progress", "hidden"],
    ])
  })

  it("names the status when the backend refuses without a reason, and the error when it can't be reached", async () => {
    // Given a file, a backend answering 413 with no body, and one not answering at all
    const file = join(folder(), "big.db")
    writeFileSync(file, "x")
    const silent = backend(null, 413)

    // When Restore… is chosen against each
    const told = await Promise.all(
      [silent.fetch, uploadFails()].map(async (fetch) => {
        const answers = dialogs({ openBackup: file, confirm: true })
        await shell(answers, fetch).menu.restore()
        return answers.told[0]!.detail
      })
    )

    // Then the first names the status, and the second the error
    expect(told).toEqual(["The backend answered 413.", "fetch failed."])
  })

  it("checks the file against the backend's limit before uploading, and refuses one over it, changing nothing", async () => {
    // Given a file of 2KB, and a backend that restores up to 1KB
    const file = join(folder(), "big.db")
    writeFileSync(file, Buffer.alloc(2048))
    const answers = dialogs({ openBackup: file, confirm: true })
    const { requests, asked, fetch } = backend("{}", 200, 1024)
    const { menu, shown } = shell(answers, fetch)

    // When Restore… is chosen
    const outcome = await menu.restore()

    // Then it asked the limit with the shell's token, uploaded nothing, showed no progress, reloaded nothing, and said why
    expect(asked[0]!.url).toBe("http://127.0.0.1:47123/api/backup/limits")
    expect(asked[0]!.init.headers).toEqual({
      Authorization: "Bearer shell-token",
    })
    expect(requests).toEqual([])
    expect(shown).toEqual([])
    expect(outcome).toBe("failed")
    expect(answers.told).toEqual([
      {
        type: "error",
        message: "Couldn't restore",
        detail: "The file is over the 1KB limit. Nothing was changed.",
      },
    ])
  })

  it("says nothing changed when the file can't be read, sending nothing and reloading nothing", async () => {
    // Given a chosen file that is gone by the time it is read
    const file = join(folder(), "gone.db")
    const answers = dialogs({ openBackup: file, confirm: true })
    const { requests, fetch } = backend("{}")
    const { menu, shown } = shell(answers, fetch)

    // When Restore… is chosen
    const outcome = await menu.restore()

    // Then nothing was uploaded, shown or reloaded, and the error says the data is as it was
    expect(outcome).toBe("failed")
    expect(requests).toEqual([])
    expect(shown).toEqual([])
    expect(answers.told[0]!.detail).toMatch(/. Nothing was changed\.$/)
  })

  it("reports a restore the backend answered with success as done, though its answer can't be read", async () => {
    // Given a backend that restores, answering a body that isn't JSON
    const file = join(folder(), "old.db")
    writeFileSync(file, "SQLite format 3\0")
    const answers = dialogs({ openBackup: file, confirm: true })
    const { fetch } = backend("<html>")
    const { menu, shown } = shell(answers, fetch)

    // When Restore… is chosen
    const outcome = await menu.restore()

    // Then it is done, the app reloaded, and the safety copy's folder is named, its file unknown
    expect(outcome).toBe("done")
    expect(shown).toEqual(["progress", "hidden", "reloaded"])
    expect(answers.told).toEqual([
      {
        type: "info",
        message: "Restored",
        detail: `Restored from ${file}. The data from before is saved in /data/backups.`,
      },
    ])
  })

  it("uploads and downloads with no 300-second wait cut short, bounded by an overall timeout instead", async () => {
    // Given a backup file, a target for a backup, and a backend that answers both
    const dir = folder()
    const file = join(dir, "old.db")
    writeFileSync(file, "SQLite format 3\0")
    const answers = dialogs({
      openBackup: file,
      confirm: true,
      saveTo: join(dir, "new.db"),
    })
    const { requests, fetch } = backend(
      JSON.stringify({ safetyCopy: "/data/backups/x.db" })
    )
    const { menu } = shell(answers, fetch)

    // When Restore… then Back up… are chosen
    await menu.restore()
    await menu.backUp()

    // Then each went through an agent waiting as long as it takes for headers and body, with an abort signal
    expect(LONG_REQUEST).toEqual({ headersTimeout: 0, bodyTimeout: 0 })
    expect(
      requests.map(({ init }) => init.dispatcher instanceof Agent)
    ).toEqual([true, true])
    expect(
      requests.map(({ init }) => init.signal instanceof AbortSignal)
    ).toEqual([true, true])
  })
})

describe("the backup and restore menu items", () => {
  it("say the app hasn't started, before the backend is running, and open no dialog", async () => {
    // Given no backend running
    const answers = dialogs({ saveTo: "/x.db", openBackup: "/x.db" })
    const { requests, fetch } = backend("")
    const { menu } = shell(answers, fetch, false)

    // When each item is chosen
    const outcomes = [await menu.backUp(), await menu.restore()]

    // Then neither opened a dialog or asked the backend, and each said why
    expect(outcomes).toEqual(["unavailable", "unavailable"])
    expect(answers.asked).toEqual([])
    expect(requests).toEqual([])
    expect(answers.told.map(({ type, detail }) => [type, detail])).toEqual([
      ["error", "Back up and restore work once the app has started."],
      ["error", "Back up and restore work once the app has started."],
    ])
  })

  it("run one at a time: a choice while one runs is ignored", async () => {
    // Given a backup waiting on the save dialog
    let choose: (path: string | null) => void = () => {}
    const answers = dialogs({})
    answers.fake.saveTo = () => new Promise((resolve) => (choose = resolve))
    const { menu } = shell(answers, backend("").fetch)
    const first = menu.backUp()

    // When Restore… and Back up… are chosen meanwhile, then the first is cancelled
    const meanwhile = [await menu.restore(), await menu.backUp()]
    choose(null)

    // Then both were ignored, and the first ended on its own
    expect(meanwhile).toEqual(["busy", "busy"])
    expect(await first).toBe("cancelled")
    expect(await menu.restore()).toBe("cancelled")
  })
})

describe("the words around a restore", () => {
  it("names the backup, says every piece of data is replaced, and where the safety copy goes", () => {
    // Given a backup chosen, and the safety copies' folder

    // When the confirmation is worded
    const question = restoreQuestion("/home/me/old.db", "/data/backups")

    // Then it asks to replace all the data, and says where the current data is kept first
    expect(question.message).toBe(
      "Replace all of the app's data with this backup?"
    )
    expect(question.detail).toContain("/home/me/old.db")
    expect(question.detail).toContain("replaces everything in the app now")
    expect(question.detail).toContain("/data/backups")
  })

  it("names a backup after the app and the day where the user is, not in UTC", () => {
    // Given the app's name, and an evening in Los Angeles that is already the next day in UTC
    process.env.TZ = "America/Los_Angeles"
    const evening = new Date("2026-12-13T05:30:00Z")

    // When a backup's default name is made
    const name = backupName("shop", evening)

    // Then it is the app, backup and the local date
    expect(name).toBe("shop-backup-2026-12-12.db")
  })

  it("saves a backup as a .db file when the user names it without the extension, and keeps any other", () => {
    // Given names typed in the save dialog, with and without an extension

    // When each is made the backup's file
    const files = [
      "/home/me/shop",
      "/home/me/shop.db",
      "/home/me/shop.DB",
      "/home/me/shop.sqlite",
      "/home/me/v1.2/shop",
    ].map(withDbExtension)

    // Then only the ones without one gain .db
    expect(files).toEqual([
      "/home/me/shop.db",
      "/home/me/shop.db",
      "/home/me/shop.DB",
      "/home/me/shop.sqlite",
      "/home/me/v1.2/shop.db",
    ])
  })

  it("offers backups, and every file, in the open dialog", () => {
    // Given the open dialog's filters

    // When they are listed
    const names = BACKUP_FILTERS.map(
      ({ name, extensions }) => `${name}: ${extensions.join(" ")}`
    )

    // Then .db files come first, and any file can be chosen
    expect(names).toEqual(["Backups: db", "All files: *"])
  })

  it("shows a progress page with no script, the app's name escaped", () => {
    // Given an app name that is markup

    // When the progress page is made
    const url = progressPage("<shop>")
    const html = decodeURIComponent(url.slice(url.indexOf(",") + 1))

    // Then it is a data: page that says the app is restoring, runs no script, and fetches nothing
    expect(url).toMatch(/^data:text\/html;charset=utf-8,/)
    expect(html).toContain("Restoring &lt;shop&gt;")
    expect(html).not.toContain("<script")
    expect(html).toContain("default-src 'none'")
  })
})
