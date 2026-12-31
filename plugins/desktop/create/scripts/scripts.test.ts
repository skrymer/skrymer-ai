import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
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

describe("the display of the end-to-end run", () => {
  const linux = { platform: "linux" as const, xvfb: true }
  const wayland = { DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0" }

  it("is a virtual one on Linux with xvfb, whatever display the machine has, and says how to see the tests", () => {
    // Given Linux with xvfb: with no display, with X, and with Wayland
    const machines = [{}, { DISPLAY: ":0" }, wayland]

    // When the display is chosen on each
    const chosen = machines.map((env) => onDisplay({ ...linux, env }))

    // Then each gets a virtual one, and a line that names the setting for the real one
    const virtual = {
      virtual: true,
      note: expect.stringMatching(
        /^On a virtual display.*DESKTOP_E2E_HEADED=1/
      ) as string,
    }
    expect(chosen).toEqual([virtual, virtual, virtual])
  })

  it("is the machine's own when DESKTOP_E2E_HEADED=1 asks for it, where there is one", () => {
    // Given Linux with xvfb, asked for the real display, with Wayland and with no display
    const machines = [wayland, {}]

    // When the display is chosen on each
    const chosen = machines.map((env) =>
      onDisplay({ ...linux, env: { ...env, DESKTOP_E2E_HEADED: "1" } })
    )

    // Then the first runs on its own display, with nothing to say, and the second on a virtual one
    expect(chosen[0]).toEqual({ virtual: false })
    expect(chosen[1]!.virtual).toBe(true)
  })

  it("is the machine's own on Linux without xvfb, and says that xvfb keeps the tests off the screen", () => {
    // Given Linux without xvfb, with X and with Wayland alone
    const machines = [{ DISPLAY: ":0" }, { WAYLAND_DISPLAY: "wayland-0" }]

    // When the display is chosen on each
    const chosen = machines.map((env) =>
      onDisplay({ ...linux, xvfb: false, env })
    )

    // Then each runs on its own display, and a line says to install xvfb
    const own = {
      virtual: false,
      note: expect.stringMatching(/install xvfb/) as string,
    }
    expect(chosen).toEqual([own, own])
  })

  it("stops the run on Linux with neither a display nor xvfb", () => {
    // Given Linux without xvfb and with no display
    const bare = { ...linux, xvfb: false, env: {} }

    // When the display is chosen
    const choose = () => onDisplay(bare)

    // Then it fails, saying to install xvfb
    expect(choose).toThrow(/install xvfb/)
  })

  it("is the machine's own on a Mac, with nothing to say", () => {
    // Given a Mac, whether it has an Xvfb of its own or not
    const macs = [true, false].map((xvfb) => ({
      platform: "darwin" as const,
      xvfb,
      env: {},
    }))

    // When the display is chosen on each
    const chosen = macs.map(onDisplay)

    // Then both run on their own display
    expect(chosen).toEqual([{ virtual: false }, { virtual: false }])
  })
})

describe.runIf(process.platform === "linux")("the end-to-end run", () => {
  const installed = spawnSync("Xvfb", ["-help"]).error === undefined
  /** The Xvfb the tests started, stopped after each, so a failed one leaves none. */
  const started: number[] = []
  /** Sends [signal] to [pid], 0 only to ask, and says whether it was still running. */
  const signalled = (pid: number, signal: NodeJS.Signals | 0) => {
    try {
      return process.kill(pid, signal)
    } catch {
      return false
    }
  }
  afterEach(() => {
    for (const pid of started.splice(0)) signalled(pid, "SIGKILL")
  })

  /**
   * What `pnpm test:e2e` did on a machine with [env] and, if [xvfb], the real Xvfb, or the shell
   * script it is as a stand-in, where pnpm is a stand-in that runs [script]. It drives an app already
   * built, so it builds nothing, and leads a process group, as a terminal's command does.
   */
  const testE2e = ({
    xvfb,
    env,
    script = "",
  }: {
    xvfb: boolean | string
    env: Record<string, string>
    script?: string
  }) => {
    const bin = mkdtempSync(join(tmpdir(), "e2e-run-"))
    const pid = join(bin, "xvfb.pid")
    writeFileSync(
      join(bin, "pnpm"),
      `#!${process.execPath}\nconsole.log("tests run")\n${script}\n`,
      { mode: 0o755 }
    )
    if (xvfb)
      writeFileSync(
        join(bin, "Xvfb"),
        `#!/bin/sh
[ "$1" = -help ] && exit
echo $$ > "${pid}"
${xvfb === true ? `PATH="${process.env.PATH}" exec Xvfb "$@"` : xvfb}
`,
        { mode: 0o755 }
      )
    // Node passes detached on, though the types leave it out.
    const options = {
      encoding: "utf8" as const,
      env: { PATH: bin, DESKTOP_E2E_EXECUTABLE: "/app", ...env },
      detached: true,
    }
    const { stdout, stderr, status } = spawnSync(
      process.execPath,
      [join(import.meta.dirname, "e2e.ts")],
      options
    )
    if (existsSync(pid)) started.push(Number(readFileSync(pid, "utf8")))
    rmSync(bin, { recursive: true })
    return { stdout, stderr, status }
  }

  /** What a stand-in for pnpm starts with, to print what it saw and to connect to the display as an app does. */
  const app = `const socket = "/tmp/.X11-unix/X" + process.env.DISPLAY.slice(1)
const print = (seen) => console.log(JSON.stringify({ socket, ...seen }))
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const open = () => new Promise((done, fail) => {
  const client = require("node:net").connect(socket)
  client.on("error", fail)
  client.write(Buffer.from([0x6c, 0, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0]))
  client.once("data", ([accepted]) => done({ client, accepted }))
})
`
  const printed = (stdout: string) =>
    JSON.parse(stdout.trim().split("\n").at(-1)!) as {
      socket: string
      [seen: string]: unknown
    }
  const expectGone = (socket: string) =>
    expect.poll(() => existsSync(socket), { timeout: 3000 }).toBe(false)

  it("runs on the machine's display, saying so, where xvfb isn't installed", () => {
    // Given a machine with a display and no xvfb
    const machine = { xvfb: false, env: { DISPLAY: ":0" } }

    // When the end-to-end tests are run
    const ran = testE2e({
      ...machine,
      script: "console.log(process.env.DISPLAY)",
    })

    // Then they run on that display, and one line says to install xvfb
    expect(ran.stdout).toMatch(/install xvfb.*\ntests run\n:0\n$/)
    expect(ran.status).toBe(0)
  })

  it("stops before the tests where there is neither a display nor xvfb", () => {
    // Given a machine with neither
    const machine = { xvfb: false, env: {} }

    // When the end-to-end tests are run
    const ran = testE2e(machine)

    // Then the run fails, saying to install xvfb, and starts no test
    expect(ran.status).not.toBe(0)
    expect(ran.stderr).toContain("install xvfb")
    expect(ran.stdout).not.toContain("tests run")
  })

  it.runIf(installed)(
    "runs every app on one virtual X display in a Wayland session, and leaves nothing of it",
    async () => {
      // Given a Wayland session on a machine with xvfb, and tests that start one app after another
      const env = {
        DISPLAY: ":4242",
        WAYLAND_DISPLAY: "wayland-0",
        XDG_SESSION_TYPE: "wayland",
      }
      const script = `${app}
const { DISPLAY, WAYLAND_DISPLAY = "none", XDG_SESSION_TYPE } = process.env
open().then(async ({ client }) => {
  client.destroy()
  await sleep(200)
  const { client: next, accepted } = await open()
  next.destroy()
  print({ env: [DISPLAY, WAYLAND_DISPLAY, XDG_SESSION_TYPE], accepted })
})`

      // When the end-to-end tests are run
      const ran = testE2e({ xvfb: true, env, script })

      // Then one line says so, both apps get another display with no trace of Wayland, and it stops after them
      expect(ran.stdout).toMatch(/DESKTOP_E2E_HEADED=1.*\ntests run\n/)
      expect(ran.status).toBe(0)
      const { socket, ...seen } = printed(ran.stdout)
      expect(seen).toEqual({
        env: [
          expect.stringMatching(/^:(?!4242$)\d+$/) as string,
          "none",
          "x11",
        ],
        accepted: 1,
      })
      await expectGone(socket)
    }
  )

  it.runIf(installed)("lets only this user onto the virtual display", () => {
    // Given an app that takes this user off the display's access list, then connects again
    const script = `${app}
const user = Buffer.from("localuser\\0#" + process.getuid())
const words = Math.ceil(user.length / 4)
const remove = Buffer.alloc(8 + words * 4)
remove.set([109, 1, 2 + words, 0, 5, 0, user.length, 0])
remove.set(user, 8)
open().then(async ({ client, accepted: listed }) => {
  client.write(remove)
  const { accepted: unlisted } = await open()
  print({ listed, unlisted })
  process.exit()
})`

    // When the end-to-end tests are run
    const ran = testE2e({ xvfb: true, env: {}, script })

    // Then it is let in while listed and refused after, so nobody else was let in
    expect(printed(ran.stdout)).toMatchObject({ listed: 1, unlisted: 0 })
  })

  it.each([
    ["is stopped while it starts", "kill -INT $PPID"],
    ["can't be connected to", "echo 4242 >&3; exec 3>&-"],
  ])("leaves no virtual display that %s", async (_, start) => {
    // Given an Xvfb whose run fails before it is its client
    const xvfb = `${start}\nexec /bin/sleep 20`

    // When the end-to-end tests are run
    const ran = testE2e({ xvfb, env: {} })

    // Then no test ran, and that Xvfb is gone too
    expect(ran.stdout).not.toContain("tests run")
    expect(started).toHaveLength(1)
    await expect
      .poll(() => signalled(started[0]!, 0), { timeout: 3000 })
      .toBe(false)
  })

  it.runIf(installed).each([
    ["is killed outright", 'process.kill(process.ppid, "SIGKILL")'],
    ["is stopped by Ctrl-C", 'process.kill(0, "SIGINT")'],
  ])(
    "keeps the virtual display up until the app has quit when the run %s, and leaves nothing of it",
    async (_, stop) => {
      // Given an app on the display that quits half a second after the run is stopped
      const script = `${app}
process.on("SIGINT", () => {})
open().then(async ({ client }) => {
  ${stop}
  await sleep(500)
  print({ up: require("node:fs").existsSync(socket) })
  client.destroy()
})`

      // When the end-to-end tests are run
      const ran = testE2e({ xvfb: true, env: {}, script })

      // Then the display was still up while the app ran, and stops once it has quit
      const { socket, up } = printed(ran.stdout)
      expect(up).toBe(true)
      await expectGone(socket)
    }
  )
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
