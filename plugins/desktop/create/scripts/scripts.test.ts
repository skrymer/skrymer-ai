import { describe, expect, it } from "vitest"
import { onDisplay } from "./display.ts"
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
