import { describe, expect, it } from "vitest"
import { BACKEND_PORT, DEV_PORT } from "./port.ts"
import {
  bootJarIn,
  logDirFrom,
  resolveAotCache,
  resolveJar,
  settingsFrom,
} from "./settings.ts"

const unpackaged = {
  userData: "/home/me/.config/app",
  logs: "/home/me/.config/app/logs",
  resourcesPath: "/opt/electron/resources",
  appPath: "/work/shop/desktop",
  isPackaged: false,
}
const packaged = {
  ...unpackaged,
  resourcesPath: "/opt/shop/resources",
  appPath: "/opt/shop/resources/app.asar",
  isPackaged: true,
}

describe("the shell's settings", () => {
  it("spawn the backend by default, on the scaffolded port, keeping the data under userData", () => {
    // Given no overrides, unpackaged and packaged

    // When the settings are read
    const [source, built] = [
      settingsFrom({}, unpackaged),
      settingsFrom({}, packaged),
    ]

    // Then both spawn on the scaffolded port with no dev server, the source app finding its parts beside desktop/, the built one in its resources
    expect(source).toEqual({
      mode: "spawn",
      port: BACKEND_PORT,
      devUrl: null,
      dataDir: "/home/me/.config/app/data",
      jar: "/work/shop/backend/build/libs",
      frontendDir: "/work/shop/frontend/dist",
      // <postgres>
      postgres: "/work/shop/backend/build/postgresql",
      // </postgres>
      java: "java",
      aotCache: null,
      bundled: false,
      jarNamed: false,
      logDir: "/home/me/.config/app/logs",
    })
    expect([built.jar, built.frontendDir]).toEqual([
      "/opt/shop/resources/backend/app.jar",
      "/opt/shop/resources/frontend",
    ])
    // <postgres>
    expect(built.postgres).toBe("/opt/shop/resources/postgres")
    // </postgres>
  })

  it("attach to a running backend and render from the dev server when DESKTOP_BACKEND is attach", () => {
    // Given dev's environment, once with a dev server of its own

    // When the settings are read
    const [dev, elsewhere] = [
      settingsFrom({ DESKTOP_BACKEND: "attach" }, unpackaged),
      settingsFrom(
        { DESKTOP_BACKEND: "attach", DESKTOP_DEV_URL: "http://localhost:5174" },
        unpackaged
      ),
    ]

    // Then both attach, rendering from the SPA's dev port or the one given
    expect([dev.mode, dev.devUrl, elsewhere.devUrl]).toEqual([
      "attach",
      `http://localhost:${DEV_PORT}`,
      "http://localhost:5174",
    ])
  })

  it("take each override from the environment, and Java from JAVA_HOME", () => {
    // Given every override set
    const env = {
      DESKTOP_BACKEND_PORT: "47001",
      DESKTOP_DATA_DIR: "/tmp/data",
      DESKTOP_BACKEND_JAR: "/tmp/app.jar",
      DESKTOP_FRONTEND_DIR: "/tmp/dist",
      DESKTOP_LOG_DIR: "/tmp/logs",
      // <postgres>
      DESKTOP_POSTGRES_DIR: "/tmp/postgres",
      // </postgres>
      JAVA_HOME: "/opt/jdk",
    }

    // When the settings are read
    const settings = settingsFrom(env, unpackaged)

    // Then each is the one given
    expect(settings).toMatchObject({
      port: 47001,
      dataDir: "/tmp/data",
      jar: "/tmp/app.jar",
      frontendDir: "/tmp/dist",
      logDir: "/tmp/logs",
      // <postgres>
      postgres: "/tmp/postgres",
      // </postgres>
      java: "/opt/jdk/bin/java",
    })
  })

  it("refuse an unknown mode, a port that isn't one, and attaching from a built app", () => {
    // Given a mode misspelt, a port out of range, and a built app asked to attach
    const read = [
      () => settingsFrom({ DESKTOP_BACKEND: "attached" }, unpackaged),
      () => settingsFrom({ DESKTOP_BACKEND_PORT: "70000" }, unpackaged),
      () => settingsFrom({ DESKTOP_BACKEND: "attach" }, packaged),
    ]

    // When each is read
    const errors = read.map((settings) => expect(settings))

    // Then each is refused, saying what is wrong
    errors[0]!.toThrow(/DESKTOP_BACKEND must be attach or spawn, not attached/)
    errors[1]!.toThrow(/DESKTOP_BACKEND_PORT must be a port, not 70000/)
    errors[2]!.toThrow(/a built app always spawns its backend/)
  })
})

describe("a packaged app", () => {
  it("runs the backend on the runtime it bundles, never JAVA_HOME or the PATH, with the AOT cache beside the extracted jar", () => {
    // Given a packaged app on a machine with JAVA_HOME set
    const env = { JAVA_HOME: "/opt/jdk" }

    // When the settings are read
    const settings = settingsFrom(env, packaged)

    // Then Java, the jar and the cache are all under the app's resources
    expect(settings).toMatchObject({
      java: "/opt/shop/resources/runtime/bin/java",
      jar: "/opt/shop/resources/backend/app.jar",
      aotCache: "/opt/shop/resources/backend/app.aot",
      bundled: true,
    })
  })

  it("starts without the cache when it is missing, or when another jar is named, which the cache wasn't trained on", () => {
    // Given a packaged app whose cache is gone, one whose cache is there, and one told to run another jar
    const without = { exists: () => false }
    const present = { exists: () => true }

    // When the cache is resolved for each
    const caches = [
      resolveAotCache(settingsFrom({}, packaged), without).aotCache,
      resolveAotCache(settingsFrom({}, packaged), present).aotCache,
      resolveAotCache(
        settingsFrom({ DESKTOP_BACKEND_JAR: "/tmp/app.jar" }, packaged),
        present
      ).aotCache,
    ]

    // Then only the app's own jar, with its cache there, runs on the cache
    expect(caches).toEqual([null, "/opt/shop/resources/backend/app.aot", null])
  })

  it("names a missing jar that DESKTOP_BACKEND_JAR named by the variable, not as an install to redo", () => {
    // Given a packaged app told to run a jar that isn't there
    const nothing = {
      exists: () => false,
      isDirectory: () => false,
      list: () => [],
    }
    const env = { DESKTOP_BACKEND_JAR: "/tmp/gone.jar" }

    // When the jar is resolved
    const resolve = () => resolveJar(settingsFrom(env, packaged), nothing)

    // Then it is refused, naming the variable, never saying to reinstall
    expect(resolve).toThrow(
      "no backend jar at /tmp/gone.jar: DESKTOP_BACKEND_JAR names no file"
    )
    expect(resolve).not.toThrow(/reinstall/)
  })

  it("names a missing jar as a broken install, to be reinstalled, not as a build to run", () => {
    // Given a packaged app whose backend folder is gone
    const nothing = {
      exists: () => false,
      isDirectory: () => false,
      list: () => [],
    }

    // When the jar is resolved
    const resolve = () => resolveJar(settingsFrom({}, packaged), nothing)

    // Then it is refused, saying to reinstall
    expect(resolve).toThrow(
      "no backend jar at /opt/shop/resources/backend/app.jar: reinstall the app"
    )
  })
})

describe("the logs' folder", () => {
  it("is the override, else Electron's logs folder, the same before and after the settings are read", () => {
    // Given an environment with and without the override
    const logs = "/home/me/.config/app/logs"

    // When the folder is asked for alone, and as part of the settings
    const folders = [{}, { DESKTOP_LOG_DIR: "/tmp/logs" }].map((env) => [
      logDirFrom(env, logs),
      settingsFrom(env, { ...unpackaged, logs }).logDir,
    ])

    // Then both agree: Electron's folder, then the override
    expect(folders).toEqual([
      [logs, logs],
      ["/tmp/logs", "/tmp/logs"],
    ])
  })
})

describe("the backend jar", () => {
  it("is the one bootJar writes, never the plain jar beside it", () => {
    // Given a build's libs folder with both jars, and one without a boot jar

    // When the jar is picked from each
    const [both, none] = [
      ["shop-0.0.1-SNAPSHOT-plain.jar", "shop-0.0.1-SNAPSHOT.jar"],
      ["shop-0.0.1-SNAPSHOT-plain.jar"],
    ].map(bootJarIn)

    // Then the boot jar is picked, and none from the second
    expect([both, none]).toEqual(["shop-0.0.1-SNAPSHOT.jar", undefined])
  })
})

describe("the jar to spawn", () => {
  it("is refused when the folder holds more than one boot jar, naming them", () => {
    // Given a libs folder with two builds' jars

    // When the jar is picked
    const pick = () =>
      bootJarIn(["shop-0.0.1.jar", "shop-0.0.2.jar", "shop-0.0.2-plain.jar"])

    // Then it is refused, naming both
    expect(pick).toThrow(
      /more than one boot jar: shop-0.0.1.jar, shop-0.0.2.jar/
    )
  })

  it("is looked for only in spawn mode", () => {
    // Given a folder holding the boot jar, and a disk that fails if attach mode reads it
    const folder = {
      exists: () => true,
      isDirectory: (path: string) => path === "/work/shop/backend/build/libs",
      list: () => ["shop-0.0.1-SNAPSHOT.jar"],
    }
    const untouched = {
      exists: () => expect.unreachable("attach mode read the disk"),
      isDirectory: () => expect.unreachable("attach mode read the disk"),
      list: () => expect.unreachable("attach mode read the disk"),
    }

    // When the jar is resolved in spawn mode, and in attach mode
    const spawn = resolveJar(settingsFrom({}, unpackaged), folder)
    const attach = resolveJar(
      settingsFrom({ DESKTOP_BACKEND: "attach" }, unpackaged),
      untouched
    )

    // Then spawn mode finds the jar in the folder, and attach mode leaves it be
    expect(spawn.jar).toBe(
      "/work/shop/backend/build/libs/shop-0.0.1-SNAPSHOT.jar"
    )
    expect(attach.jar).toBe("/work/shop/backend/build/libs")
  })
})

describe("a missing jar", () => {
  it("is refused before spawning, naming where it was looked for, and the variable that named it or how to build it", () => {
    // Given a jar named by the environment that isn't there, and a libs folder with no boot jar
    const nothing = {
      exists: () => false,
      isDirectory: () => false,
      list: () => [],
    }
    const empty = {
      exists: () => true,
      isDirectory: () => true,
      list: () => ["shop-0.0.1-SNAPSHOT-plain.jar"],
    }

    // When each is resolved
    const [named, built] = [
      () =>
        resolveJar(
          settingsFrom({ DESKTOP_BACKEND_JAR: "/tmp/gone.jar" }, unpackaged),
          nothing
        ),
      () => resolveJar(settingsFrom({}, unpackaged), empty),
    ]

    // Then each is refused, the named one naming its variable, the other saying to build the jar
    expect(named).toThrow(
      /no backend jar at \/tmp\/gone\.jar: DESKTOP_BACKEND_JAR names no file/
    )
    expect(built).toThrow(
      /no backend jar in \/work\/shop\/backend\/build\/libs/
    )
  })
})
