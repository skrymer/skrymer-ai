import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { onDisplay } from "./display.ts"
import { SHUTDOWN_GRACE_MS } from "../src/main/backend.ts"
import { FAILURE_URL, launchSpec, MAIN_URL } from "./launch.ts"
import { sandboxArgs } from "./sandbox.ts"

describe("the sandbox", () => {
  it("is turned off only on a Linux machine that restricts user namespaces and has no setuid helper, never on CI", () => {
    // Given a restricted Linux machine without the helper, the same with it, the same on CI, and a Mac
    const restricted = {
      platform: "linux" as const,
      ci: false,
      restricted: true,
      helper: false,
    }

    // When the flags for each are worked out
    const flags = [
      restricted,
      { ...restricted, helper: true },
      { ...restricted, ci: true },
      { ...restricted, platform: "darwin" as const },
    ].map(sandboxArgs)

    // Then only the first runs without the sandbox
    expect(flags).toEqual([["--no-sandbox"], [], [], []])
  })
})

describe("the end-to-end run", () => {
  it("runs under a virtual X server only on Linux with no display", () => {
    // Given a command, and Linux with no display, with X, with Wayland, and a Mac with none
    const command = ["pnpm", "exec", "playwright", "test"]

    // When it is put on a display on each
    const [bare, x, wayland, mac] = [
      { platform: "linux" as const, env: {} },
      { platform: "linux" as const, env: { DISPLAY: ":0" } },
      { platform: "linux" as const, env: { WAYLAND_DISPLAY: "wayland-0" } },
      { platform: "darwin" as const, env: {} },
    ].map((machine) => onDisplay(command, machine))

    // Then bare Linux gets xvfb-run, and the rest run it as it is
    expect(bare).toEqual(["xvfb-run", "--auto-servernum", ...command])
    expect([x, wayland, mac]).toEqual([command, command, command])
  })
})

describe("the launch the verify engine starts the app through", () => {
  const root = mkdtempSync(join(tmpdir(), "launch-"))
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "shop-desktop" })
  )
  const machine = (restricted: boolean) => () => ({
    platform: "linux" as const,
    ci: false,
    restricted,
    helper: false,
  })
  const base = {
    root,
    platform: "linux" as const,
    env: {},
    electron: "/electron",
    realpath: (path: string) => path,
  }

  it("builds every part, then runs the built app on Electron spawning its backend, with the sandbox off only where it can't start", () => {
    // Given the unpackaged app on a restricted machine and on one that isn't
    // When each launch is worked out
    const restricted = launchSpec({
      ...base,
      packaged: false,
      machine: machine(true),
    })
    const free = launchSpec({
      ...base,
      packaged: false,
      machine: machine(false),
    })

    // Then both build every part and run Electron on the root in spawn mode, only the first without the sandbox, naming the main and failure windows
    expect(restricted).toEqual({
      build: [["node", "scripts/build-all.ts"]],
      executablePath: "/electron",
      args: ["--no-sandbox", root],
      env: { DESKTOP_BACKEND: "spawn" },
      mainUrl: MAIN_URL,
      failureUrl: FAILURE_URL,
      shutdownMs: SHUTDOWN_GRACE_MS + 20_000,
    })
    expect(free.args).toEqual([root])
  })

  it("gives the app as long to quit as its backend gets to stop, with time for Electron after", () => {
    // Given the unpackaged and the packaged app
    // When each launch is worked out
    const launches = [false, true].map((packaged) =>
      launchSpec({ ...base, packaged, machine: machine(false) })
    )

    // Then each lets the app quit within the backend's grace and 20s more
    for (const launch of launches)
      expect(launch.shutdownMs).toBe(SHUTDOWN_GRACE_MS + 20_000)
  })

  it("packs the packaged app into dist/ first, or drives DESKTOP_E2E_EXECUTABLE's as it is", () => {
    // Given the packaged app on Linux, packed here or installed
    // When each launch is worked out
    const packed = launchSpec({
      ...base,
      packaged: true,
      machine: machine(false),
    })
    const installed = launchSpec({
      ...base,
      packaged: true,
      env: { DESKTOP_E2E_EXECUTABLE: "/opt/shop/shop" },
      machine: machine(false),
    })

    // Then the first packs and runs dist/'s executable, and the second builds nothing
    expect(packed.build).toEqual([["node", "scripts/package.ts", "--dir"]])
    expect(packed.executablePath).toBe(
      join(root, "dist", "linux-unpacked", "shop-desktop")
    )
    expect(packed.env).toEqual({})
    expect(installed.build).toEqual([])
    expect(installed.executablePath).toBe("/opt/shop/shop")
  })

  it("refuses the packaged app off Linux, where it isn't packaged", () => {
    // Given a Mac
    // When the packaged launch is worked out
    const launch = () =>
      launchSpec({
        ...base,
        platform: "darwin",
        packaged: true,
        machine: machine(false),
      })

    // Then it says to drive the unpackaged app instead
    expect(launch).toThrow(/packaged for Linux only/)
  })
})
