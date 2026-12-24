import { describe, expect, it } from "vitest"
import { MIN_WIDTH, OPENING_SIZE, Windows, mainWindowSize } from "./windows.ts"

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

describe("the main window's size", () => {
  it("is 1280 × 800, and no narrower than 1024, on a screen with room", () => {
    // Given a screen with room, and one with exactly as much as the window opens at
    const screens = [{ width: 1920, height: 1053 }, OPENING_SIZE]

    // When the window is sized for each
    const sizes = screens.map(mainWindowSize)

    // Then it opens at its whole size, with the layout's narrowest width as its minimum
    const whole = { width: 1280, height: 800, minWidth: 1024 }
    expect(sizes).toEqual([whole, whole])
  })

  it("is what the screen has where that is less, the minimum too, so it always fits", () => {
    // Given a screen narrower than the window opens at, one lower, and one narrower than its minimum
    const screens = [
      { width: 1100, height: 1000 },
      { width: 1366, height: 700 },
      { width: MIN_WIDTH - 1, height: 600 },
    ]

    // When the window is sized for each
    const sizes = screens.map(mainWindowSize)

    // Then each side is the screen's where the screen has less, and the minimum is never wider than the screen
    expect(sizes).toEqual([
      { width: 1100, height: 800, minWidth: 1024 },
      { width: 1280, height: 700, minWidth: 1024 },
      { width: 1023, height: 600, minWidth: 1023 },
    ])
  })
})
