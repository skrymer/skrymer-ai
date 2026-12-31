import { shownWindow } from "./lifecycle.ts"

/** The screens the app moves between: it shows one at a time, and runs as long as its user closes none. */
const SCREENS = ["splash", "main", "failed"] as const

/** The app's windows by role: the three screens, and the API key window beside them. */
export type Role = (typeof SCREENS)[number] | "keys"

/** The size the main window opens at. */
export const OPENING_SIZE = { width: 1280, height: 800 }
/** The narrowest width the design document supports, which the main window can't be made narrower than. */
export const MIN_WIDTH = 1024

/** The main window's size and minimum width on a screen with [workArea] free: never more than it has. */
export const mainWindowSize = (workArea: {
  width: number
  height: number
}) => ({
  width: Math.min(OPENING_SIZE.width, workArea.width),
  height: Math.min(OPENING_SIZE.height, workArea.height),
  minWidth: Math.min(MIN_WIDTH, workArea.width),
})

type Window = {
  isDestroyed(): boolean
  isVisible(): boolean
  destroy(): void
  once(event: "closed", listener: () => void): unknown
}

/** The order a second launch looks for a window to focus in: a screen first, the API key window last. */
const FOCUS: Role[] = ["failed", "main", "splash", "keys"]

/**
 * The app's open windows, and the one rule for when closing one quits the app: when its user closes
 * a screen, whatever other window is open, the API key window or one the project adds. The app
 * replacing a screen with the next quits nothing: it forgets the old one before destroying it.
 */
export class Windows<W extends Window> {
  private open: Partial<Record<Role, W>> = {}
  private readonly quit: () => void

  /** Windows whose user, closing a screen, calls [quit]. */
  constructor(quit: () => void) {
    this.quit = quit
  }

  /** The window in [role], or null when there's none or it was destroyed. */
  get(role: Role): W | null {
    const window = this.open[role]
    return window && !window.isDestroyed() ? window : null
  }

  /** Holds [window] in [role] until it closes, which quits the app when it is a screen its user closed. */
  set(role: Role, window: W) {
    this.open[role] = window
    window.once("closed", () => {
      if (this.open[role] !== window) return
      delete this.open[role]
      if (!SCREENS.some((screen) => screen === role)) return
      this.quit()
      // At once, as the quit waits for the backend to stop, and a main window still loading would show.
      this.closeAllBut(null)
    })
  }

  /** Forgets every window but [keep], the API key window among them, and destroys them. */
  closeAllBut(keep: W | null) {
    for (const [role, window] of Object.entries(this.open) as [Role, W][]) {
      if (window === keep) continue
      delete this.open[role]
      if (!window.isDestroyed()) window.destroy()
    }
  }

  /** The window a second launch focuses: the first shown in FOCUS's order. */
  shown(): W | undefined {
    return shownWindow(FOCUS.map((role) => this.get(role)))
  }
}
