import { describe, expect, it } from "vitest"
import { desktopFrom } from "./desktop.ts"

describe("window.desktop", () => {
  it("carries the version the main process passed, or unknown", () => {
    // Given arguments with the version, and without

    // When window.desktop is made from each
    const [given, missing] = [
      ["electron", "--desktop-version=1.2.3"],
      ["electron"],
    ].map(desktopFrom)

    // Then it carries the version, else unknown
    expect([given, missing]).toEqual([
      { version: "1.2.3" },
      { version: "unknown" },
    ])
  })
})
