import { describe, expect, it, vi } from "vitest"
import { MIN_WIDTH, OPENING_SIZE, Windows, mainWindowSize } from "./windows.ts"

/** A stand-in for a BrowserWindow, shown or not, telling its listeners when it closed, as Electron does. */
function win(name: string, visible = true) {
  let destroyed = false
  const listeners: (() => void)[] = []
  const gone = () => {
    if (destroyed) return
    destroyed = true
    listeners.forEach((listener) => listener())
  }
  return {
    name,
    isDestroyed: () => destroyed,
    isVisible: () => visible && !destroyed,
    once: (_event: "closed", listener: () => void) => listeners.push(listener),
    destroy: gone,
    /** Closes it as its user does. */
    close: gone,
  }
}

/** The app's windows, none open yet, and how often they quit the app. */
function app() {
  const quit = vi.fn()
  return { quit, windows: new Windows<ReturnType<typeof win>>(quit) }
}

describe("the app's windows", () => {
  it("close every window but the one kept, the API key window among them, so the app never has a stray one, and quit nothing", () => {
    // Given the main window and the API key window open
    const { quit, windows } = app()
    const [main, keys, failed] = [win("main"), win("keys"), win("failed")]
    windows.set("main", main)
    windows.set("keys", keys)
    windows.set("failed", failed)

    // When the failure screen closes every window but its own
    windows.closeAllBut(failed)

    // Then the main and API key windows are gone and forgotten, the failure window stays, and the app runs on
    expect(main.isDestroyed()).toBe(true)
    expect(keys.isDestroyed()).toBe(true)
    expect(windows.get("keys")).toBeNull()
    expect(windows.get("main")).toBeNull()
    expect(windows.get("failed")).toBe(failed)
    expect(quit).not.toHaveBeenCalled()
  })

  it.each(["splash", "main", "failed"] as const)(
    "quit the app when its user closes the %s window, alone or with the API key window open, which goes with it",
    (screen) => {
      // Given the screen open alone in one app, and beside the API key window in another
      const [alone, beside] = [app(), app()]
      const keys = win("keys")
      const [first, second] = [win(screen), win(screen)]
      alone.windows.set(screen, first)
      beside.windows.set(screen, second)
      beside.windows.set("keys", keys)

      // When the user closes the screen in each
      first.close()
      second.close()

      // Then each app quits, once, and the API key window is gone
      expect(alone.quit).toHaveBeenCalledTimes(1)
      expect(beside.quit).toHaveBeenCalledTimes(1)
      expect(keys.isDestroyed()).toBe(true)
      expect(beside.windows.get("keys")).toBeNull()
    }
  )

  it("quit the app when the splash is closed while the main window loads hidden behind it, which goes too", () => {
    // Given the splash, and the main window not shown yet
    const { quit, windows } = app()
    const [splash, main] = [win("splash"), win("main", false)]
    windows.set("splash", splash)
    windows.set("main", main)

    // When the user closes the splash
    splash.close()

    // Then the app quits, once, and the main window is gone rather than shown while the backend stops
    expect(quit).toHaveBeenCalledTimes(1)
    expect(main.isDestroyed()).toBe(true)
  })

  it("quit nothing when the app replaces a screen with the next, the same one again included", () => {
    // Given the splash, then the failure window in its place
    const { quit, windows } = app()
    windows.set("splash", win("splash"))
    windows.closeAllBut(null)
    windows.set("failed", win("failed"))

    // When another failure replaces it, and Restart brings the splash and then the main window
    windows.closeAllBut(null)
    windows.set("failed", win("failed"))
    windows.closeAllBut(null)
    windows.set("splash", win("splash"))
    const main = win("main")
    windows.set("main", main)
    windows.closeAllBut(main)

    // Then the app runs on, its main window open
    expect(quit).not.toHaveBeenCalled()
    expect(windows.get("main")).toBe(main)
  })

  it("quit nothing when the user closes the API key window", () => {
    // Given the main window and the API key window open
    const { quit, windows } = app()
    const [main, keys] = [win("main"), win("keys")]
    windows.set("main", main)
    windows.set("keys", keys)

    // When the user closes the API key window
    keys.close()

    // Then the app runs on, its main window open and the API key window forgotten
    expect(quit).not.toHaveBeenCalled()
    expect(windows.get("main")).toBe(main)
    expect(windows.get("keys")).toBeNull()
  })

  it("show a second launch the failure, main or splash window first, and the API key window only when it's all there is", () => {
    // Given the API key window open, then the main window too
    const { windows } = app()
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

  it("take a window already destroyed for none, and still quit the app once it says it closed", () => {
    // Given the main window, destroyed but not yet said to be closed
    const { quit, windows } = app()
    const main = win("main")
    windows.set("main", { ...main, isDestroyed: () => true })

    // When it is looked up, and then says it closed
    const found = windows.get("main")
    main.close()

    // Then there was none, and the app quits
    expect(found).toBeNull()
    expect(quit).toHaveBeenCalledTimes(1)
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
