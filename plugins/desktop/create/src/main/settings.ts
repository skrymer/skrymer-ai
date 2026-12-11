import { join } from "node:path"
import { BACKEND_PORT } from "./port.ts"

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
 * in ../backend and ../frontend unpackaged, and the data under userData.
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
        ? (env.DESKTOP_DEV_URL ?? "http://localhost:5173")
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
    java: env.JAVA_HOME ? join(env.JAVA_HOME, "bin", "java") : "java",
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

/** What resolveJar reads of the disk. */
export type Disk = {
  exists: (path: string) => boolean
  isDirectory: (path: string) => boolean
  list: (path: string) => string[]
}

/**
 * [settings] with the jar to spawn found, when it names a folder, in spawn mode only: attach mode
 * runs no jar. A jar that isn't there is refused before Java is started on it.
 */
export function resolveJar(settings: Settings, disk: Disk): Settings {
  if (settings.mode !== "spawn") return settings
  if (!disk.isDirectory(settings.jar)) {
    if (!disk.exists(settings.jar))
      throw new Error(
        `no backend jar at ${settings.jar}: run ./gradlew bootJar in backend/`
      )
    return settings
  }
  const jar = bootJarIn(disk.list(settings.jar))
  if (!jar)
    throw new Error(
      `no backend jar in ${settings.jar}: run ./gradlew bootJar in backend/`
    )
  return { ...settings, jar: join(settings.jar, jar) }
}
