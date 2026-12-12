import { spawn, type ChildProcess } from "node:child_process"
import { createServer } from "node:net"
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
 * its SQLite file in [dataDir], on the JVM AOT cache [aotCache] when there is one, with any
 * further [jvm] options. Native access is granted for sqlite-jdbc's native library, which JDK 24
 * on warns of otherwise (JEP 472, https://openjdk.org/jeps/472). The cache's training run builds
 * its arguments here too, so it runs with the app's own options (scripts/aot.ts).
 */
export function javaArgs({
  jar,
  port,
  dataDir,
  aotCache = null,
  jvm = [],
}: {
  jar: string
  port: number
  dataDir: string
  aotCache?: string | null
  jvm?: string[]
}): string[] {
  return [
    "--enable-native-access=ALL-UNNAMED",
    ...(aotCache ? [`-XX:AOTCache=${aotCache}`] : []),
    ...jvm,
    "-jar",
    jar,
    `--server.port=${port}`,
    `--server.address=${LOOPBACK}`,
    `--app.data-dir=${dataDir}`,
  ]
}

/** Whether something already listens on the loopback [port]. */
export function portTaken(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer()
    server.once("error", () => resolve(true))
    server.listen(port, LOOPBACK, () => server.close(() => resolve(false)))
  })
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

type HealthWait = {
  timeoutMs?: number
  everyMs?: number
  requestMs?: number
  progressMs?: number
  progress?: (elapsedMs: number) => void
  failed?: () => string | null
  fetch?: typeof globalThis.fetch
  /** The request's headers: the shell's token's, since health is behind a token as every /api path is. */
  headers?: Record<string, string>
}

/**
 * Resolves once [url] answers UP, asked with [headers], polling every [everyMs], each request dropped after
 * [requestMs]; says it is still waiting through [progress] every [progressMs]; rejects after
 * [timeoutMs], or as soon as [failed] names why it never will, such as the backend having exited.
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
    fetch = globalThis.fetch,
    headers = {},
  }: HealthWait = {}
): Promise<void> {
  const started = Date.now()
  let said = started
  for (;;) {
    const why = failed()
    if (why) throw new Error(why)
    try {
      const response = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(requestMs),
      })
      if (response.ok && (await response.json()).status === "UP") return
    } catch {
      // Not listening yet, or not answering in time.
    }
    const now = Date.now()
    if (now - started > timeoutMs)
      throw new Error(
        `the backend gave no healthy answer at ${url} within ${timeoutMs / 1000}s`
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
 * How long the backend has to stop before it is killed: longer than the 20s Spring's graceful
 * shutdown phase may take (spring.lifecycle.timeout-per-shutdown-phase in the backend's defaults).
 */
export const SHUTDOWN_GRACE_MS = 30_000

/** Stops [child]: SIGTERM, which Spring answers with a graceful shutdown, then SIGKILL after [graceMs]. */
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
    signalGroup(child, "SIGTERM")
  })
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
