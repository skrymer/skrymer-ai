import { describe, expect, it } from "vitest"
import { javaArgs } from "../src/main/backend.ts"
import {
  checkArgs,
  median,
  startedIn,
  startupArgs,
  trainingArgs,
} from "./aot.ts"
import {
  appUnderTest,
  buildFor,
  packagedApp,
  packedHere,
  resourcesIn,
  UNPACKAGED_NOTE,
} from "./packaged.ts"
import { FLOOR, jdkMajor, runtimeModules } from "./runtime.ts"

describe("the bundled runtime's modules", () => {
  it("are jdeps' JDK modules and the floor, each once and sorted, leaving out the app's own modules jdeps names", () => {
    // Given jdeps' answer, with a warning above it and a library's module in it
    const jdeps =
      "Warning: split package\njava.base,java.compiler,java.sql.rowset,jdk.jfr,r2dbc.spi\n"

    // When the runtime's modules are worked out
    const modules = runtimeModules(jdeps)

    // Then they hold jdeps' JDK modules and every floor module, sorted, and no library's
    expect(modules).toEqual([...new Set(modules)].sort())
    expect(modules).toEqual(
      expect.arrayContaining([
        "java.base",
        "java.compiler",
        "java.sql.rowset",
        "jdk.jfr",
        ...FLOOR,
      ])
    )
    expect(modules).not.toContain("r2dbc.spi")
  })

  it("always hold the locale data and the extra charsets, which are service-loaded, so jdeps never names them", () => {
    // Given the floor every runtime gets

    // When it is checked for the service-loaded modules
    const services = ["jdk.localedata", "jdk.charsets"]

    // Then both are in it
    expect(FLOOR).toEqual(expect.arrayContaining(services))
  })

  it("are linked from JDK 25 only, so a JDK 26 build, whose jlinked runtime can't load its own cache, is refused", () => {
    // Given jlink's version on JDK 25 and on JDK 26

    // When each is checked
    const ours = () => jdkMajor("25.0.5.1\n")
    const next = () => jdkMajor("26.0.1\n")

    // Then 25 passes, and 26 is refused, saying why
    expect(ours()).toBe(25)
    expect(next).toThrow(/JDK 25, not 26/)
  })
})

describe("the AOT cache", () => {
  const where = {
    jar: "/dist/resources/backend/app.jar",
    aotCache: "/dist/resources/backend/app.aot",
    dataDir: "/tmp/train",
  }
  const withoutCacheFlags = (args: string[]) =>
    args.filter((arg) => !arg.startsWith("-XX:AOT"))

  it("is trained and checked with the app's own options, only the cache flags differing", () => {
    // Given the arguments the shell runs the packaged app with, on any port
    const app = javaArgs({ ...where, port: 0 })

    // When the training run's and the check's are worked out
    const [training, check] = [trainingArgs(where), checkArgs(where)]

    // Then each writes or demands the cache, exits once the context refreshed, and is otherwise the app's run
    expect(training).toContain(`-XX:AOTCacheOutput=${where.aotCache}`)
    expect(check).toEqual(
      expect.arrayContaining([
        `-XX:AOTCache=${where.aotCache}`,
        "-XX:AOTMode=on",
      ])
    )
    for (const args of [training, check])
      expect(withoutCacheFlags(args)).toEqual(
        withoutCacheFlags(
          javaArgs({
            ...where,
            port: 0,
            jvm: ["-Dspring.context.exit=onRefresh"],
          })
        )
      )
    expect(withoutCacheFlags(app)).toEqual(
      withoutCacheFlags(training).filter((arg) => !arg.startsWith("-D"))
    )
  })

  it("is demanded on the measured cached starts, so a rejected cache fails rather than being timed as cached", () => {
    // Given a packaged app's jar and cache, on a free port
    const at = { ...where, port: 47999 }

    // When a cached and an uncached start's arguments are worked out
    const [cached, uncached] = [
      startupArgs({ ...at, cached: true }),
      startupArgs({ ...at, cached: false }),
    ]

    // Then the cached one demands the cache, the uncached has no cache flag, and both are the app's run otherwise
    expect(cached).toEqual(
      expect.arrayContaining([
        `-XX:AOTCache=${where.aotCache}`,
        "-XX:AOTMode=on",
      ])
    )
    expect(uncached.filter((arg) => arg.startsWith("-XX:AOT"))).toEqual([])
    expect(withoutCacheFlags(cached)).toEqual(uncached)
    expect(uncached).toEqual(javaArgs({ ...at, aotCache: null }))
  })

  it("is measured by the median start, and by the time Spring says it started in", () => {
    // Given five starts, and Spring's startup line
    const starts = [900, 3100, 1200, 1000, 1100]
    const log =
      "2026-12-11T21:00:00 INFO 1 --- [main] dev.skrymer.shop.ShopApplicationKt : Started ShopApplicationKt in 1.234 seconds (process running for 1.51)\n"

    // When the median and the started-in time are read
    const [middle, spring, none] = [
      median(starts),
      startedIn(log),
      startedIn(""),
    ]

    // Then the median ignores the outlier, and Spring's time is in milliseconds
    expect([middle, spring, none]).toEqual([1100, 1234, undefined])
  })
})

describe("the packaged app", () => {
  it("is none off Linux, where the app isn't packaged yet (#259)", () => {
    // Given the shell's package name

    // When the packaged app is found on a Mac
    const app = packagedApp("shop-desktop", "darwin")

    // Then there is none
    expect(app).toBeNull()
  })

  it("is electron-builder's unpacked Linux folder, its executable the package's name in lower case", () => {
    // Given the shell's package name

    // When the packaged app is found on Linux
    const app = packagedApp("shop-desktop", "linux")

    // Then it is in dist/linux-unpacked, its resources beside the executable
    expect(app).toEqual({
      executable: "dist/linux-unpacked/shop-desktop",
      resources: "dist/linux-unpacked/resources",
    })
  })

  it("keeps its resources where Electron's resourcesPath is on each platform", () => {
    // Given a packed app's folder

    // When its resources are found on Linux and on a Mac
    const [linux, mac] = [
      resourcesIn("/dist/linux-unpacked", "linux", "shop"),
      resourcesIn("/dist/mac", "darwin", "shop"),
    ]

    // Then they are beside the executable on Linux, and inside the bundle on a Mac
    expect([linux, mac]).toEqual([
      "/dist/linux-unpacked/resources",
      "/dist/mac/shop.app/Contents/Resources",
    ])
  })
})

describe("the app the end-to-end tests drive", () => {
  const root = "/work/shop/desktop"
  const name = "shop-desktop"
  const realpath = (path: string) =>
    path === "/usr/bin/shop-desktop" ? "/opt/Shop/shop-desktop" : path

  it("is the packaged app on Linux, built first by packaging it", () => {
    // Given Linux, with no executable named

    // When the app and its build are worked out
    const app = appUnderTest({
      root,
      name,
      platform: "linux",
      env: {},
      realpath,
    })
    const build = buildFor({}, "linux")

    // Then it is dist/'s unpacked app, packaged with --dir
    expect(app).toEqual({
      packaged: true,
      executable: "/work/shop/desktop/dist/linux-unpacked/shop-desktop",
      resources: "/work/shop/desktop/dist/linux-unpacked/resources",
    })
    expect(build).toEqual(["scripts/package.ts", "--dir"])
  })

  it("is the executable DESKTOP_E2E_EXECUTABLE names, its links followed to find its resources, and nothing is built", () => {
    // Given an installed app's executable, reached through a link
    const env = { DESKTOP_E2E_EXECUTABLE: "/usr/bin/shop-desktop" }

    // When the app and its build are worked out
    const app = appUnderTest({ root, name, platform: "linux", env, realpath })
    const build = buildFor(env, "linux")

    // Then it is the link's target, its resources beside it, and nothing is packaged
    expect(app).toEqual({
      packaged: true,
      executable: "/opt/Shop/shop-desktop",
      resources: "/opt/Shop/resources",
    })
    expect(build).toBeNull()
  })

  it("is the unpackaged built app off Linux, spawning its jar on the machine's JDK, with a note saying why", () => {
    // Given a Mac, where the app isn't packaged yet

    // When the app and its build are worked out
    const app = appUnderTest({
      root,
      name,
      platform: "darwin",
      env: {},
      realpath,
    })
    const build = buildFor({}, "darwin")

    // Then it is the built app, every part built, with the note naming #259
    expect(app).toEqual({ packaged: false, note: UNPACKAGED_NOTE })
    expect(UNPACKAGED_NOTE).toMatch(/#259/)
    expect(build).toEqual(["scripts/build-all.ts"])
  })
})

describe("the afterPack hook", () => {
  it("packs only for this machine's platform and architecture, since the cache is trained on the runtime it ships", () => {
    // Given this machine, x64 Linux

    // When an x64 Linux, an arm64 Linux and a Mac pack are checked (electron-builder's Arch: x64 is 1, arm64 is 3)
    const here = { platform: "linux", arch: "x64" }
    const same = () => packedHere({ platform: "linux", arch: 1 }, here)
    const arm = () => packedHere({ platform: "linux", arch: 3 }, here)
    const mac = () => packedHere({ platform: "darwin", arch: 1 }, here)

    // Then only the first passes, and the others name what was asked
    expect(same).not.toThrow()
    expect(arm).toThrow(/an arm64 app is packaged on arm64, not x64/)
    expect(mac).toThrow(/a darwin app is packaged on darwin/)
  })
})
