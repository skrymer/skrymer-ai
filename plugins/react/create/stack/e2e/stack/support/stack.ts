import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import {
  closeSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createServer, type AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"

// The stack the stack specs drive: the repo's compose app under its production overlay, which runs
// the images the roots' Dockerfiles build, seeds nothing and publishes only the frontend's port. It
// runs as a compose project of its own, so its volumes, the database's among them, are new each run
// and are removed after it: no test deletes rows, and none reads another run's.
const REPO = resolve(import.meta.dirname, "../../../..")
const FILES = ["compose.yaml", "compose.prod.yaml"]
const DOWN = ["down", "--volumes", "--remove-orphans"]

/** The stack specs' folder, matched by its absolute path, so a checkout under a folder named stack keeps its mocked specs mocked. */
export const STACK_FILES = new RegExp(
  `^${resolve(import.meta.dirname, "..").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`
)

/** The checkout's compose project: its folder's name as compose allows one, and a hash of its path, so parallel worktrees never share a stack. */
const folder = basename(REPO)
  .toLowerCase()
  .replace(/[^a-z0-9_-]+/g, "-")
  .replace(/^[^a-z0-9]+/, "")
export const PROJECT = `${folder || "app"}-${createHash("sha256").update(REPO).digest("hex").slice(0, 8)}-stack`

// The run and the loopback port the stack publishes on, chosen once by the runner, which loads this
// file with the config before any worker starts, and inherited by its workers through the environment.
const RUN = (process.env.STACK_RUN ??= String(process.pid))
const PORT = (process.env.STACK_PORT ??= String(await freePort()))

/** Where the stack project's specs reach the app: nginx in the frontend's image, proxying /api/ to the backend. */
export const STACK_URL = `http://127.0.0.1:${PORT}`

/** The file naming the run whose stack is up in this checkout. */
export const LOCK = join(tmpdir(), `${PROJECT}.lock`)

function freePort() {
  return new Promise<number>((done, fail) => {
    const server = createServer().once("error", fail)
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo
      server.close(() => done(port))
    })
  })
}

/**
 * What the production overlay requires, set for this run: each `<SERVICE>_IMAGE` to the image built
 * here, each secret to a throwaway one, since the database lives only as long as the run, and each
 * published port to loopback, the frontend's at STACK_URL and any other wherever Docker puts it.
 */
function environment() {
  const overlay = readFileSync(resolve(REPO, "compose.prod.yaml"), "utf8")
  const names = (pattern: RegExp) =>
    [...overlay.matchAll(pattern)].map(([, name]) => name)
  const image = (name: string) =>
    `${PROJECT}-${name.slice(0, -"_IMAGE".length).toLowerCase().replaceAll("_", "-")}`
  const required = names(/\$\{([A-Z][A-Z0-9_]*):\?/g).map((name) => [
    name,
    name.endsWith("_IMAGE") ? image(name) : "stack-e2e",
  ])
  const published = names(/\$\{([A-Z][A-Z0-9_]*_PORT):-/g).map((name) => [
    name,
    name === "FRONTEND_PORT" ? `127.0.0.1:${PORT}` : "127.0.0.1:",
  ])
  return { ...process.env, ...Object.fromEntries([...required, ...published]) }
}

/** Runs `docker compose [args]` over [files] in the stack's project, without blocking the worker, its output to [log] when given. */
function compose(files: string[], args: string[], log?: string) {
  const named = files.flatMap((file) => ["--file", file])
  const output = log === undefined ? "inherit" : openSync(log, "w")
  return new Promise<void>((done, fail) => {
    const child = spawn(
      "docker",
      ["compose", "--project-name", PROJECT, ...named, ...args],
      {
        cwd: REPO,
        env: environment(),
        stdio: ["ignore", output, "inherit"],
      }
    )
    child.once("error", fail)
    child.once("close", (code, signal) => {
      if (typeof output === "number") closeSync(output)
      if (code === 0) done()
      else
        fail(
          new Error(
            `docker compose ${args.join(" ")} failed (${signal ?? `exit ${code}`})`
          )
        )
    })
  })
}

const holder = () => {
  try {
    return readFileSync(LOCK, "utf8").trim()
  } catch {
    return undefined
  }
}

const alive = (pid: string) => {
  try {
    process.kill(Number(pid), 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM"
  }
}

/** Whether this run holds the checkout's stack. */
export const claimed = () => holder() === RUN

/** Claims the checkout's stack for this run; fails while another live run holds it, and takes it from a stopped one. */
export function claim() {
  try {
    writeFileSync(LOCK, RUN, { flag: "wx" })
    return
  } catch {
    // Held already: by this run, by a live one, or by one stopped before its teardown.
  }
  const current = holder()
  if (current && current !== RUN && alive(current))
    throw new Error(
      `Another Playwright run (pid ${current}) has this checkout's stack up: wait for it to finish, or stop it.`
    )
  writeFileSync(LOCK, RUN)
}

/** Builds the roots' images and brings the app up on a fresh database, once it is healthy. */
export async function stackUp() {
  claim()
  // A run stopped before its teardown leaves its containers and volumes behind.
  await compose(FILES, DOWN)
  await compose(["compose.yaml"], ["build"])
  await compose(FILES, [
    "up",
    "--detach",
    "--wait",
    "--wait-timeout",
    "600",
    "frontend",
  ])
}

/** Writes the stack's logs to [log], then stops it and removes its volumes; another run's stack is left alone. Whether it took this run's down. */
export async function stackDown(log: string) {
  if (!claimed()) return false
  const logged = await compose(FILES, ["logs", "--no-color"], log).then(
    () => undefined,
    (error: Error) => error
  )
  try {
    await compose(FILES, DOWN)
  } finally {
    rmSync(LOCK, { force: true })
  }
  if (logged) throw logged
  return true
}
