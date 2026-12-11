import { describe, expect, it } from "vitest"
import { BACKEND_PORT } from "./port.ts"
import { bootJarIn, resolveJar, settingsFrom } from "./settings.ts"

const unpackaged = {
  userData: "/home/me/.config/app",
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
      java: "java",
    })
    expect([built.jar, built.frontendDir]).toEqual([
      "/opt/shop/resources/backend/app.jar",
      "/opt/shop/resources/frontend",
    ])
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

    // Then both attach, rendering from Vite's default port or the one given
    expect([dev.mode, dev.devUrl, elsewhere.devUrl]).toEqual([
      "attach",
      "http://localhost:5173",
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
      isDirectory: (path: string) => path === "/work/shop/backend/build/libs",
      list: () => ["shop-0.0.1-SNAPSHOT.jar"],
    }
    const untouched = {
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
