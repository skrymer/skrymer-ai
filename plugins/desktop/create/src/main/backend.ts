import { spawn, type ChildProcess } from "node:child_process"
import { connect, createServer } from "node:net"
// <postgres>
import { join } from "node:path"
// </postgres>
import type { Failure } from "./failure.ts"
import type { Running } from "./lifecycle.ts"
import type { BackendMode } from "./settings.ts"
import { SHELL_TOKEN_ENV, UI_TOKEN_ENV, type Tokens } from "./token.ts"

/** The loopback address the backend binds, and nothing else: the shell is its only client. */
export const LOOPBACK = "127.0.0.1"

/** The backend's health check, under /api so the renderer reaches it through app:// and Vite's proxy alike. */
export const healthUrl = (port: number) =>
  `http://${LOOPBACK}:${port}/api/actuator/health`

/**
 * The arguments that run the Spring Boot [jar] on [port], bound to the loopback address, keeping
 * its data in [dataDir], on the JVM AOT cache [aotCache] when there is one, with any further [jvm]
 * options.
 * <sqlite>
 * Native access is granted for sqlite-jdbc's native library, which JDK 24 on warns of otherwise
 * (JEP 472, https://openjdk.org/jeps/472).
 * </sqlite>
 * <postgres>
 * The backend starts its PostgreSQL from the binaries in [postgres] (skrymer-ai ADR 0037), a
 * folder named on the command line as the data folder is: neither is a secret.
 * </postgres>
 * The cache's training run builds its arguments here too, so it runs with the app's own options
 * (scripts/aot.ts).
 */
export function javaArgs({
  jar,
  port,
  dataDir,
  // <postgres>
  postgres,
  // </postgres>
  aotCache = null,
  jvm = [],
}: {
  jar: string
  port: number
  dataDir: string
  // <postgres>
  postgres: string
  // </postgres>
  aotCache?: string | null
  jvm?: string[]
}): string[] {
  return [
    // <sqlite>
    "--enable-native-access=ALL-UNNAMED",
    // </sqlite>
    ...(aotCache ? [`-XX:AOTCache=${aotCache}`] : []),
    ...jvm,
    "-jar",
    jar,
    `--server.port=${port}`,
    `--server.address=${LOOPBACK}`,
    `--app.data-dir=${dataDir}`,
    // <postgres>
    `--app.postgres.binaries=${postgres}`,
    // </postgres>
  ]
}

/** What holds a port: a program listening on it, or a connection that only has it as its own end. */
export type PortHolder = "listener" | "connection"

/** How long a program listening on the port has to take a connection: one too busy to is there still. */
const CONNECT_MS = 1_000

/** Whether a program listens on the loopback [port]: only a refused connection says that none does. */
function listenedOn(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: LOOPBACK, timeout: CONNECT_MS })
    const answer = (listened: boolean) => {
      socket.destroy()
      resolve(listened)
    }
    socket.once("connect", () => answer(true))
    socket.once("timeout", () => answer(true))
    socket.once("error", (error: NodeJS.ErrnoException) =>
      answer(error.code !== "ECONNREFUSED")
    )
  })
}

/**
 * What keeps the backend from binding the loopback [port], or null when nothing does. A connection
 * from this machine to itself holds the port the system gave it as a listener would (skrymer-ai ADR
 * 0031). A port that can't be bound for another reason, such as one the user may not bind, reads as a
 * listener's: waiting frees neither.
 */
export async function portHolder(port: number): Promise<PortHolder | null> {
  const refused = await new Promise<string | undefined>((resolve) => {
    const server = createServer()
    server.once("error", (error: NodeJS.ErrnoException) =>
      resolve(error.code ?? "")
    )
    server.listen(port, LOOPBACK, () => server.close(() => resolve(undefined)))
  })
  if (refused === undefined) return null
  if (refused !== "EADDRINUSE") return "listener"
  return (await listenedOn(port)) ? "listener" : "connection"
}

/**
 * What holds [port] once a connection on it has had [timeoutMs] to end, or null when the port is
 * free: [onWait] is told once if there is a wait. A listener is named at once, since it stays.
 * Rejects once [signal] aborts, the app quitting.
 */
export async function portWait(
  port: number,
  {
    timeoutMs = 5_000,
    everyMs = 250,
    signal,
    onWait = () => {},
    holder = portHolder,
  }: {
    timeoutMs?: number
    everyMs?: number
    signal?: AbortSignal
    onWait?: () => void
    holder?: typeof portHolder
  } = {}
): Promise<PortHolder | null> {
  const started = Date.now()
  let held = await holder(port)
  if (held === "connection") onWait()
  while (held === "connection" && Date.now() - started < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, everyMs))
    signal?.throwIfAborted()
    held = await holder(port)
  }
  return held
}

/** How long a single health request may take before it is dropped and polled again. */
const REQUEST_MS = 2_000

/**
 * The wait for health in [mode]: two minutes for a backend the shell spawned, and no deadline for
 * one it attaches to, which `just up` may still be building with a cold Gradle.
 */
export const healthWaitFor = (mode: BackendMode) => ({
  timeoutMs: mode === "attach" ? Number.POSITIVE_INFINITY : 120_000,
})

/** What the backend is busy with, such as upgrading its data, as the shell last heard. */
export type Busy = {
  /** What it is busy with now, else null. */
  doing: string | null
  /**
   * When it was last heard busy, by Date.now's clock, else null: business begun and ended between
   * two looks still counts.
   */
  lastAt: number | null
}

const IDLE: Busy = { doing: null, lastAt: null }

type HealthWait = {
  timeoutMs?: number
  everyMs?: number
  requestMs?: number
  progressMs?: number
  progress?: (elapsedMs: number) => void
  failed?: () => string | null
  busy?: () => Busy
  /**
   * Told each time the backend turns busy with something new, and with null once it no longer is,
   * while the wait lasts: a wait that ends, healthy or not, tells nothing more.
   */
  onBusy?: (what: string | null) => void
  fetch?: typeof globalThis.fetch
  /** The request's headers: the shell's token's, since health is behind a token as every /api path is. */
  headers?: Record<string, string>
}

/**
 * Resolves once [url] answers UP, asked with [headers], polling every [everyMs], each request dropped after
 * [requestMs]; says it is still waiting through [progress] every [progressMs]; rejects after
 * [timeoutMs], or as soon as [failed] names why it never will, such as the backend having exited.
 * While [busy] says the backend is doing something, such as upgrading its data, which takes as
 * long as the data is large, the deadline waits: it counts from when the backend was last busy, and
 * [onBusy] is told each new thing it does, and when it is done. [failed] and [busy] are heard again
 * after each request, before the deadline is judged, so an exit or business during it counts.
 */
export async function waitForHealth(
  url: string,
  {
    timeoutMs = 120_000,
    everyMs = 250,
    requestMs = REQUEST_MS,
    progressMs = 10_000,
    progress = () => {},
    failed = () => null,
    busy = () => IDLE,
    onBusy = () => {},
    fetch = globalThis.fetch,
    headers = {},
  }: HealthWait = {}
): Promise<void> {
  const started = Date.now()
  let deadlineFrom = started
  let said = started
  let doing: string | null = null
  /** Rejects if the backend never will be healthy, else moves the deadline by its business; gives the time it heard. */
  const hear = () => {
    const why = failed()
    if (why) throw new Error(why)
    const { doing: task, lastAt } = busy()
    const now = Date.now()
    if (task !== null) deadlineFrom = now
    if (lastAt !== null) deadlineFrom = Math.max(deadlineFrom, lastAt)
    if (task !== doing) onBusy(task)
    doing = task
    return now
  }
  for (;;) {
    hear()
    try {
      const response = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(requestMs),
      })
      if (response.ok && (await response.json()).status === "UP") return
    } catch {
      // Not listening yet, or not answering in time.
    }
    const now = hear()
    if (now - deadlineFrom > timeoutMs)
      throw new Error(
        `the backend gave no healthy answer at ${url} within ${timeoutMs / 1000}s${deadlineFrom > started ? " of its last being busy" : ""}`
      )
    if (now - said >= progressMs) {
      said = now
      progress(now - started)
    }
    await new Promise((resolve) => setTimeout(resolve, everyMs))
  }
}

/**
 * The backend's environment: the shell's own [env] less every SPRING_ variable, so a profile, a
 * config location or JSON settings inherited from a terminal that ran just up can't change how the
 * packaged backend runs, and with the launch's [tokens] (skrymer-ai ADR 0034).
 */
export function backendEnv(
  env: NodeJS.ProcessEnv,
  tokens: Tokens
): NodeJS.ProcessEnv {
  const kept = Object.fromEntries(
    Object.entries(env).filter(([name]) => !name.startsWith("SPRING_"))
  )
  return { ...kept, [UI_TOKEN_ENV]: tokens.ui, [SHELL_TOKEN_ENV]: tokens.shell }
}

/**
 * Starts [java] with [args] as the leader of a process group of its own, so stopping it stops
 * anything it started too, its output piped to the shell, which logs it. The launch's [tokens] go
 * in its environment, which only the user's own processes can read (/proc/<pid>/environ), and
 * never on its command line, which `ps` shows every user (skrymer-ai ADR 0034).
 */
export function spawnBackend(
  java: string,
  args: string[],
  tokens: Tokens,
  start: typeof spawn = spawn
): ChildProcess {
  return start(java, args, {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: backendEnv(process.env, tokens),
  })
}

/** Signals [child]'s whole process group, and the child alone when the group is gone. */
export function signalGroup(child: ChildProcess, signal: NodeJS.Signals) {
  if (
    child.pid === undefined ||
    child.exitCode !== null ||
    child.signalCode !== null
  )
    return
  try {
    process.kill(-child.pid, signal)
  } catch {
    child.kill(signal)
  }
}

/**
 * How long the backend has to stop before its process group is killed: well over the 20s Spring's
 * graceful shutdown phase may take (spring.lifecycle.timeout-per-shutdown-phase in the backend's
 * defaults), with room for what the backend stops after it.
 * <postgres>
 * Its PostgreSQL's fast, then immediate, shutdown may take 20s more (skrymer-ai ADR 0037).
 * </postgres>
 */
export const SHUTDOWN_GRACE_MS = 50_000

/**
 * Stops [child]: SIGTERM to Java alone, which Spring answers with a graceful shutdown that stops
 * whatever the backend started in its own order, such as a database after the connections to it;
 * then SIGKILL to the whole group after [graceMs]. What Java leaves in its group is swept by the
 * handler start() puts on its exit, which runs however it ends (sweepGroup).
 */
export function stopBackend(
  child: ChildProcess,
  graceMs = SHUTDOWN_GRACE_MS
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null)
    return Promise.resolve()
  return new Promise((resolve) => {
    const kill = setTimeout(() => signalGroup(child, "SIGKILL"), graceMs)
    child.once("exit", () => {
      clearTimeout(kill)
      resolve()
    })
    child.kill("SIGTERM")
  })
}

/**
 * Sends SIGTERM to what is left of [child]'s process group once [child] has exited, such as a
 * database a crashed backend started; nothing, when the group is gone.
 */
export function sweepGroup(child: ChildProcess) {
  if (child.pid === undefined) return
  try {
    process.kill(-child.pid, "SIGTERM")
  } catch {
    // The group is empty: everything in it has exited.
  }
}

/**
 * The failure of a [java] that wouldn't start, with the spawn's [error]: a broken install when
 * it is the runtime a packaged app [bundled], else a JDK to install.
 */
export const javaFailure = (
  java: string,
  error: NodeJS.ErrnoException,
  bundled = false
): Failure =>
  bundled
    ? bundledFailure(java, error)
    : {
        reason: `Java could not be started (${java}): ${error.message}.`,
        hint: "Install JDK 25, for example with mise install java@temurin-25, or set JAVA_HOME to one.",
      }

const REINSTALL =
  "Reinstall the app: it runs on the Java runtime it ships with, never on one of this machine's."

/**
 * Why the bundled [java] wouldn't start, by the spawn [error]'s code: missing (ENOENT), there but
 * not runnable (EACCES, ENOEXEC), or else the code itself.
 */
function bundledFailure(java: string, error: NodeJS.ErrnoException): Failure {
  switch (error.code) {
    case "ENOENT":
      return {
        reason: `The bundled runtime is missing at ${java} (${error.message}).`,
        hint: REINSTALL,
      }
    case "EACCES":
    case "ENOEXEC":
      return {
        reason: `The bundled runtime at ${java} can't be run (${error.message}).`,
        hint: `Reinstall the app, or check that ${java} is executable and built for this machine.`,
      }
    default:
      return {
        reason: `The bundled runtime at ${java} could not be started (${error.code ?? "no code"}: ${error.message}).`,
        hint: REINSTALL,
      }
  }
}

// <postgres>
/** The exit code of a backend whose PostgreSQL couldn't start (sysexits.h's EX_UNAVAILABLE). */
export const EXIT_DATABASE_UNAVAILABLE = 69
/** The exit code of a backend whose upgrade of its data to a new PostgreSQL failed (EX_SOFTWARE). */
export const EXIT_DATABASE_UPGRADE_FAILED = 70
/** The exit code of a backend with too little disk space to upgrade its data (EX_TEMPFAIL). */
export const EXIT_DATABASE_NO_SPACE = 75
/** The exit code of a backend whose data another running backend holds the lock on (EX_CANTCREAT). */
export const EXIT_DATABASE_IN_USE = 73
/**
 * The exit code of a backend whose data a version of PostgreSQL made that it can neither read nor
 * upgrade: a newer one, or an older one whose server it has no copy of (EX_CONFIG).
 */
export const EXIT_DATABASE_ANOTHER_MAJOR = 78

/**
 * Why a backend that exited with [code] before it was healthy couldn't start its database, or null
 * when the code says nothing of it. The backend's last log lines, which the failure page shows, hold
 * PostgreSQL's own (skrymer-ai ADR 0037); an upgrade's are in its own log in [dataDir] (ADR 0038).
 */
export function databaseFailure(
  code: number | null,
  dataDir: string
): Failure | null {
  switch (code) {
    case EXIT_DATABASE_UNAVAILABLE:
      return {
        reason: "The app's database, PostgreSQL, couldn't start.",
        hint: "Its last log lines below say why. Restart the app; if it fails again, reinstall it.",
      }
    case EXIT_DATABASE_UPGRADE_FAILED:
      return {
        reason:
          "Upgrading the app's data to a new version of PostgreSQL failed.",
        hint: `Your data is untouched. The upgrade's log, ${join(dataDir, "postgres", "upgrade.log")}, says why. Restart the app to try again.`,
      }
    case EXIT_DATABASE_NO_SPACE:
      return {
        reason:
          "There is not enough free disk space to upgrade the app's data to a new version of PostgreSQL.",
        hint: "Your data is untouched. The last log lines below say how much the upgrade needs: free that much and restart the app.",
      }
    case EXIT_DATABASE_IN_USE:
      return {
        reason:
          "Another running copy of the app has the app's data open, so this one can't use it.",
        hint: "Close it, or the backend `just up` runs, then restart this one. Your data is untouched.",
      }
    case EXIT_DATABASE_ANOTHER_MAJOR:
      return {
        reason:
          "The app's data was made by a version of PostgreSQL this version of the app can't read.",
        hint: "Run the version of the app that made the data. Your data is untouched.",
      }
    default:
      return null
  }
}

/** What the backend says on its output while it upgrades its data to a new PostgreSQL major (skrymer-ai ADR 0038). */
export const UPGRADING = "skrymer-ai: upgrading-postgres"

/** The line an upgrade starts and beats with, naming the major it upgrades to: built once, read for every line. */
const UPGRADING_TO = new RegExp(`^${UPGRADING} to=(\\d+)$`)

/**
 * How long after the backend last said it is upgrading the shell still takes it to be: three of the
 * backend's ten-second heartbeats. A backend gone quiet longer is waited on no further than any other.
 */
export const UPGRADE_HEARD_MS = 30_000

/**
 * Reads the backend's output for what it says of an upgrade of its data: `skrymer-ai:
 * upgrading-postgres to=<major>` when it starts one and every heartbeat while it runs, and
 * `skrymer-ai: upgrading-postgres done` once it is over, whichever way it ended. Lines may come split
 * across chunks. [now] is the clock the heartbeats are timed by.
 */
export class UpgradeWatch {
  private readonly now: () => number
  private partial = ""
  private major: number | null = null
  private heardAt: number | null = null

  constructor(now: () => number = Date.now) {
    this.now = now
  }

  push(chunk: string) {
    const lines = (this.partial + chunk).split("\n")
    this.partial = lines.pop() ?? ""
    for (const line of lines) {
      const said = line.trim()
      if (said === `${UPGRADING} done`) {
        this.major = null
        this.heardAt = this.now()
      }
      const to = UPGRADING_TO.exec(said)?.[1]
      if (to !== undefined) {
        this.major = Number(to)
        this.heardAt = this.now()
      }
    }
  }

  /** When the backend last said anything of an upgrade, its end among it, else null. */
  lastHeard(): number | null {
    return this.heardAt
  }

  /** The major the backend is upgrading its data to, while it is and was heard from lately, else null. */
  upgradingTo(): number | null {
    return this.major !== null &&
      this.heardAt !== null &&
      this.now() - this.heardAt <= UPGRADE_HEARD_MS
      ? this.major
      : null
  }
}

/** The oldest glibc the bundled PostgreSQL runs on: it is built on Debian 12 (skrymer-ai ADR 0037). */
/** As much of Node's process.report as reading the glibc version takes; @types/node lacks excludeNetwork. */
type Report = {
  excludeNetwork?: boolean
  getReport(): object
}

/**
 * Reads the glibc version the machine runs from Node's diagnostic [report], once, however often it
 * is asked: making a report blocks the main process, and its network part, left out, would list the
 * network interfaces and look up every open socket's endpoints by reverse DNS
 * (https://nodejs.org/api/report.html#configuration).
 */
export function glibcReader(report: Report): () => string | undefined {
  let read: { version: string | undefined } | null = null
  return () => {
    if (read) return read.version
    report.excludeNetwork = true
    const { header } = report.getReport() as {
      header: { glibcVersionRuntime?: string }
    }
    read = { version: header.glibcVersionRuntime }
    return read.version
  }
}

export const GLIBC_FLOOR = "2.36"

/**
 * Why the bundled PostgreSQL can't run on a Linux machine with the glibc [version], as Node's
 * process report gives it, else null: an older one, or none at all, such as musl's.
 */
export function glibcFailure(version: string | undefined): Failure | null {
  const [major = 0, minor = 0] = (version ?? "").split(".").map(Number)
  const [floorMajor = 0, floorMinor = 0] = GLIBC_FLOOR.split(".").map(Number)
  if (major > floorMajor || (major === floorMajor && minor >= floorMinor))
    return null
  return {
    reason: `This machine's C library is ${version ? `glibc ${version}` : "not glibc"}, but the app's database, PostgreSQL, needs glibc ${GLIBC_FLOOR} or newer.`,
    hint: "Run the app on a newer Linux, such as Debian 12, Ubuntu 24.04 or Fedora 37, or newer.",
  }
}
// </postgres>

const exitWhy = (code: number | null, signal: string | null) =>
  `The backend stopped unexpectedly (${signal ?? `exit code ${code}`}).`

/**
 * Resolves with why [child] stopped once it exited and its output pipes drained, so its last lines
 * are logged by then: Node's 'close', not 'exit', after which output may still come
 * (https://nodejs.org/api/child_process.html#event-close). Watch from the spawn, so no close is missed.
 */
export const closed = (child: ChildProcess): Promise<string> =>
  new Promise((resolve) =>
    child.once("close", (code: number | null, signal: string | null) =>
      resolve(exitWhy(code, signal))
    )
  )

/** [child], seen healthy, as the app's life runs it: [stop] stops it, and its end, [ended], is told once. */
export function running(
  child: ChildProcess,
  stop: (child: ChildProcess) => Promise<void>,
  ended: Promise<string>
): Running {
  return {
    stop: () => stop(child),
    onExit: (listener) => void ended.then(listener),
  }
}
