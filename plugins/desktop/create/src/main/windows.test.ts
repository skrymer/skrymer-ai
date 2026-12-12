import { describe, expect, it } from "vitest"
import { Windows } from "./windows.ts"

/** A stand-in for a BrowserWindow, shown or not. */
function win(name: string, visible = true) {
  let destroyed = false
  return {
    name,
    isDestroyed: () => destroyed,
    isVisible: () => visible && !destroyed,
    destroy: () => (destroyed = true),
  }
}

describe("the app's windows", () => {
  it("close every window but the one kept, the API key window among them, so the app never has a stray one", () => {
    // Given the main window and the API key window open
    const windows = new Windows<ReturnType<typeof win>>()
    const [main, keys, failed] = [win("main"), win("keys"), win("failed")]
    windows.set("main", main)
    windows.set("keys", keys)
    windows.set("failed", failed)

    // When the failure screen closes every window but its own
    windows.closeAllBut(failed)

    // Then the main and API key windows are gone and forgotten, and the failure window stays
    expect(main.isDestroyed()).toBe(true)
    expect(keys.isDestroyed()).toBe(true)
    expect(windows.get("keys")).toBeNull()
    expect(windows.get("main")).toBeNull()
    expect(windows.get("failed")).toBe(failed)
  })

  it("close the API key window with the main window, so it never keeps the app alive alone", () => {
    // Given the main window and the API key window open
    const windows = new Windows<ReturnType<typeof win>>()
    const [main, keys] = [win("main"), win("keys")]
    windows.set("main", main)
    windows.set("keys", keys)

    // When the main window closes
    main.destroy()
    windows.closed("main")

    // Then the API key window is closed and forgotten too
    expect(keys.isDestroyed()).toBe(true)
    expect(windows.get("keys")).toBeNull()
  })

  it("show a second launch the failure, main or splash window first, and the API key window only when it's all there is", () => {
    // Given the API key window open, then the main window too
    const windows = new Windows<ReturnType<typeof win>>()
    const [main, keys] = [win("main"), win("keys")]
    windows.set("keys", keys)
    const alone = windows.shown()
    windows.set("main", main)

    // When a second launch asks which window to focus
    const shown = windows.shown()

    // Then it is the main window, and was the key window when that was all
    expect(shown).toBe(main)
    expect(alone).toBe(keys)
  })

  it("forget a window destroyed behind their back", () => {
    // Given the API key window, destroyed without being forgotten
    const windows = new Windows<ReturnType<typeof win>>()
    const keys = win("keys")
    windows.set("keys", keys)
    keys.destroy()

    // When it is looked up

    // Then there's none
    expect(windows.get("keys")).toBeNull()
  })
})
