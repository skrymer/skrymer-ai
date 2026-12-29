import { join } from "node:path"
import { BACKEND_PORT, DEV_PORT } from "./port.ts"

/**
 * How the shell runs the backend. `spawn`, the default and the only mode of a built app, starts the
 * backend's jar as a child process and stops it on quit. `attach`, which `pnpm dev` sets, connects
 * to a backend something else runs, such as `just up`'s bootRun, and leaves it running.
 */
export type BackendMode = "attach" | "spawn"

export type Settings = {
  mode: BackendMode
  port: number
  /** The renderer's URL in dev, else null: the built SPA is served through app://. */
  devUrl: string | null
  dataDir: string
  jar: string
  frontendDir: string
  java: string
  // <postgres>
  /** The folder of the PostgreSQL binaries the backend runs its database from (skrymer-ai ADR 0037). */
  postgres: string
  // </postgres>
  /** The JVM AOT cache trained on the jar, for a packaged app, else null. */
  aotCache: string | null
  /** Whether Java is the runtime the packaged app bundles, never one on the machine. */
  bundled: boolean
  /** Whether DESKTOP_BACKEND_JAR named the jar, rather than the app's own place for it. */
  jarNamed: boolean
  /** Where backend.log and desktop.log go. */
  logDir: string
}

/**
 * Where the app's own files are: Electron's userData, its logs folder (~/Library/Logs/<app> on
 * macOS, under userData on Linux: https://www.electronjs.org/docs/latest/api/app#appsetapplogspathpath),
 * its resources, and the desktop/ folder unpackaged.
 */
export type Places = {
  userData: string
  logs: string
  resourcesPath: string
  appPath: string
  isPackaged: boolean
}

/** Where backend.log and desktop.log go: DESKTOP_LOG_DIR in [env], else Electron's [logs] folder. */
export const logDirFrom = (
  env: Record<string, string | undefined>,
  logs: string
): string => env.DESKTOP_LOG_DIR ?? logs

/**
 * The shell's settings from [env], each override documented in desktop/README.md, else from where
 * the app is, its [places]: the backend jar and the built SPA beside a packaged app's resources, or
 * in ../backend and ../frontend unpackaged, and the data under userData. A packaged app runs the
 * jar on the runtime in its resources, with the AOT cache trained on both (skrymer-ai ADR 0032),
 * and never on a Java of the machine's, JAVA_HOME and the PATH ignored; unpackaged, Java is
 * JAVA_HOME's or the PATH's.
 * <postgres>
 * The PostgreSQL binaries are in a packaged app's resources, else where the backend's build put
 * them, ../backend/build/postgresql.
 * </postgres>
 */
export function settingsFrom(
  env: Record<string, string | undefined>,
  places: Places
): Settings {
  const mode = env.DESKTOP_BACKEND ?? "spawn"
  if (mode !== "attach" && mode !== "spawn")
    throw new Error(`DESKTOP_BACKEND must be attach or spawn, not ${mode}`)
  if (places.isPackaged && mode === "attach")
    throw new Error("a built app always spawns its backend")
  const port = Number(env.DESKTOP_BACKEND_PORT ?? BACKEND_PORT)
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error(
      `DESKTOP_BACKEND_PORT must be a port, not ${env.DESKTOP_BACKEND_PORT}`
    )
  const project = join(places.appPath, "..")
  return {
    mode,
    port,
    devUrl:
      mode === "attach"
        ? (env.DESKTOP_DEV_URL ?? `http://localhost:${DEV_PORT}`)
        : null,
    dataDir: env.DESKTOP_DATA_DIR ?? join(places.userData, "data"),
    jar:
      env.DESKTOP_BACKEND_JAR ??
      (places.isPackaged
        ? join(places.resourcesPath, "backend", "app.jar")
        : join(project, "backend", "build", "libs")),
    frontendDir:
      env.DESKTOP_FRONTEND_DIR ??
      (places.isPackaged
        ? join(places.resourcesPath, "frontend")
        : join(project, "frontend", "dist")),
    // <postgres>
    postgres:
      env.DESKTOP_POSTGRES_DIR ??
      (places.isPackaged
        ? join(places.resourcesPath, "postgres")
        : join(project, "backend", "build", "postgresql")),
    // </postgres>
    java: places.isPackaged
      ? join(places.resourcesPath, "runtime", "bin", "java")
      : env.JAVA_HOME
        ? join(env.JAVA_HOME, "bin", "java")
        : "java",
    // The cache was trained on the app's own jar, so another one named runs without it.
    aotCache:
      places.isPackaged && !env.DESKTOP_BACKEND_JAR
        ? join(places.resourcesPath, "backend", "app.aot")
        : null,
    bundled: places.isPackaged,
    jarNamed: env.DESKTOP_BACKEND_JAR !== undefined,
    logDir: logDirFrom(env, places.logs),
  }
}

/**
 * The jar Spring Boot's bootJar writes among [files], a folder's listing: never the `-plain` one
 * jar builds beside it. More than one is refused, since which build is meant can't be told.
 */
export function bootJarIn(files: string[]): string | undefined {
  const jars = files
    .filter((file) => file.endsWith(".jar") && !file.endsWith("-plain.jar"))
    .sort()
  if (jars.length > 1)
    throw new Error(
      `more than one boot jar: ${jars.join(", ")}; run ./gradlew clean bootJar in backend/`
    )
  return jars[0]
}

/** What resolveJar and resolveAotCache read of the disk. */
export type Disk = {
  exists: (path: string) => boolean
  isDirectory: (path: string) => boolean
  list: (path: string) => string[]
}

/** What to do about a missing jar: fix the variable that named it, reinstall the app, or build it. */
const remedy = ({ jarNamed, bundled }: Settings, what: string) =>
  jarNamed
    ? `DESKTOP_BACKEND_JAR names ${what}`
    : bundled
      ? "reinstall the app"
      : "run ./gradlew bootJar in backend/"

/**
 * [settings] with the jar to spawn found, when it names a folder, in spawn mode only: attach mode
 * runs no jar. A jar that isn't there is refused before Java is started on it.
 */
export function resolveJar(settings: Settings, disk: Disk): Settings {
  if (settings.mode !== "spawn") return settings
  if (!disk.isDirectory(settings.jar)) {
    if (!disk.exists(settings.jar))
      throw new Error(
        `no backend jar at ${settings.jar}: ${remedy(settings, "no file")}`
      )
    return settings
  }
  const jar = bootJarIn(disk.list(settings.jar))
  if (!jar)
    throw new Error(
      `no backend jar in ${settings.jar}: ${remedy(settings, "a folder with no boot jar")}`
    )
  return { ...settings, jar: join(settings.jar, jar) }
}

/**
 * [settings] with the AOT cache dropped when it isn't there, so the backend starts without it,
 * only slower, rather than not at all.
 */
export function resolveAotCache(
  settings: Settings,
  disk: Pick<Disk, "exists">
): Settings {
  return settings.aotCache && !disk.exists(settings.aotCache)
    ? { ...settings, aotCache: null }
    : settings
}
