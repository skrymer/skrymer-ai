import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test"
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { sandboxArgs, thisMachine } from "../scripts/sandbox.ts"

/** The pid of the JVM running the backend on [dataDir], if any. */
function backendPid(dataDir: string): number | undefined {
  const line = execFileSync("ps", ["-ax", "-o", "pid=,command="], {
    encoding: "utf8",
  })
    .split("\n")
    .find(
      (row) => row.includes("java") && row.includes(`--app.data-dir=${dataDir}`)
    )
  return line ? Number(line.trim().split(/\s+/)[0]) : undefined
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** The window the app:// page renders in, once the splash has made way for it. */
async function mainWindow(app: ElectronApplication): Promise<Page> {
  await expect
    .poll(() => app.windows().find((page) => page.url().startsWith("app://")), {
      timeout: 150_000,
    })
    .toBeTruthy()
  return app.windows().find((page) => page.url().startsWith("app://"))!
}

test("the built app starts its backend behind a splash, talks to it through app://, and stops it on quit", async () => {
  // Given a data folder of its own, and the built app launched in spawn mode
  const dataDir = mkdtempSync(join(tmpdir(), "desktop-e2e-"))
  const app = await electron.launch({
    args: [...sandboxArgs(thisMachine(await electronPath())), "."],
    env: {
      ...process.env,
      DESKTOP_BACKEND: "spawn",
      DESKTOP_DATA_DIR: dataDir,
    },
  })
  let pid: number | undefined
  try {
    // When the first window shows, and then the main one
    const splash = await app.firstWindow()
    const firstUrl = splash.url()
    const page = await mainWindow(app)

    // Then the splash came first, and the SPA renders from app://
    expect(firstUrl).toMatch(/^data:text\/html/)
    await expect(
      page.getByRole("heading", { name: "Project ready!" })
    ).toBeVisible()

    // When the renderer calls the backend's health check through /api, and reads window.desktop
    const health = await page.evaluate(() =>
      fetch("/api/actuator/health").then((response) => response.json())
    )
    const desktop = await page.evaluate(
      () => (window as unknown as { desktop?: { version: string } }).desktop
    )

    // Then the backend answers UP, the preload gave the version, and the SQLite file is in the data folder
    expect(health.status).toBe("UP")
    expect(desktop?.version).toMatch(/^\d+\.\d+\.\d+/)
    expect(existsSync(join(dataDir, "app.db"))).toBe(true)
    pid = backendPid(dataDir)
    expect(pid).toBeDefined()
  } finally {
    // When the app quits
    await app.close()
    rmSync(dataDir, { recursive: true, force: true })
  }

  // Then no Java process is left running
  await expect.poll(() => alive(pid!), { timeout: 20_000 }).toBe(false)
})

/** Electron's executable, as Playwright launches it. */
async function electronPath(): Promise<string> {
  return (await import("electron")).default as unknown as string
}
