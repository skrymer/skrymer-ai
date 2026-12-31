import { spawn } from "node:child_process"
import { once } from "node:events"
import { connect } from "node:net"
import type { Readable } from "node:stream"
import { text } from "node:stream/consumers"

/**
 * Whether the end-to-end tests run on a virtual display, and what to say about it. On Linux they do
 * wherever Xvfb is installed, so they open no window on the developer's screen and leave their
 * clipboard alone, as on CI (https://www.electronjs.org/docs/latest/tutorial/testing-on-headless-ci).
 * DESKTOP_E2E_HEADED=1 asks for the machine's own display, where it has one.
 */
export function onDisplay({
  platform,
  env,
  xvfb,
}: {
  platform: NodeJS.Platform
  env: Record<string, string | undefined>
  xvfb: boolean
}): { virtual: boolean; note?: string } {
  if (platform !== "linux") return { virtual: false }
  const own = Boolean(env.DISPLAY || env.WAYLAND_DISPLAY)
  if (own && env.DESKTOP_E2E_HEADED === "1") return { virtual: false }
  if (xvfb)
    return {
      virtual: true,
      note: "On a virtual display, where no window shows: DESKTOP_E2E_HEADED=1 runs the tests on your screen, as --debug and --ui need.",
    }
  if (!own)
    throw new Error(
      "there is no display to run the end-to-end tests on: install xvfb (sudo apt install xvfb), which gives them a virtual one"
    )
  return {
    virtual: false,
    note: "On your own screen and clipboard: install xvfb (sudo apt install xvfb) to keep the tests off them.",
  }
}

/**
 * Starts a virtual display and returns [env] moved onto it. Xvfb stops by itself, removing its files,
 * once its last client has gone (-terminate), and this process is its first client. So the display
 * lasts until both this process and the app have quit, however they are stopped, and nothing is left
 * to clean up. The one exception: a SIGKILL in the few milliseconds between Xvfb's start and that
 * first connection leaves it running. It runs in a session of its own (detached), where Ctrl-C and a
 * closed terminal don't reach it.
 */
export async function virtualDisplay(
  env: NodeJS.ProcessEnv
): Promise<NodeJS.ProcessEnv> {
  // Until this process is its client, Xvfb is stopped by hand.
  const stop = () => {
    xvfb.kill()
    process.exit(1)
  }
  for (const signal of STOPS) process.on(signal, stop)
  const xvfb = spawn(
    "Xvfb",
    ["-displayfd", "3", "-terminate", "-screen", "0", "1280x1024x24"],
    { detached: true, stdio: ["ignore", "ignore", "ignore", "pipe"] }
  )
  xvfb.unref()
  // Xvfb picks a free number, and writes it once it takes clients.
  const number = (await text(xvfb.stdio[3] as Readable)).trim()
  if (!number)
    throw new Error("Xvfb didn't start: run `Xvfb -displayfd 1` to see why")
  const client = connect(`/tmp/.X11-unix/X${number}`)
  client.write(CONNECT)
  try {
    await once(client, "data")
  } catch (error) {
    xvfb.kill()
    throw error
  }
  client.write(ONLY_THIS_USER)
  client.unref()
  for (const signal of STOPS) process.off(signal, stop)
  return {
    ...env,
    DISPLAY: `:${number}`,
    // In a Wayland session Electron would draw on that session all the same.
    WAYLAND_DISPLAY: undefined,
    XDG_SESSION_TYPE: "x11",
  }
}

/** What Ctrl-C, a closed terminal and a plain kill send. */
const STOPS = ["SIGINT", "SIGHUP", "SIGTERM"] as const

/** An X client's first message: little-endian, protocol 11.0, no cookie (https://www.x.org/releases/current/doc/xproto/x11protocol.html#Encoding::Connection_Setup). */
const CONNECT = Buffer.from([0x6c, 0, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0])

/**
 * Two ChangeHosts requests, as `xhost +si:localuser:#<uid>` and `xhost -local:` send: Xvfb without a
 * cookie lets in every user of the machine, and a cookie would be a file to clean up.
 */
const ONLY_THIS_USER = (() => {
  const user = Buffer.from(`localuser\0#${process.getuid?.()}`)
  const words = Math.ceil(user.length / 4)
  const insert = Buffer.alloc(8 + words * 4)
  insert.set([109, 0, 2 + words, 0, 5, 0, user.length, 0])
  insert.set(user, 8)
  return Buffer.concat([insert, Buffer.from([109, 1, 2, 0, 252, 0, 0, 0])])
})()
