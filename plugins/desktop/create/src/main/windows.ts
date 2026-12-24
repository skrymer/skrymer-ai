import { shownWindow } from "./lifecycle.ts"

/** The app's windows by role: the three screens, and the API key window beside them. */
export type Role = "splash" | "main" | "failed" | "keys"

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

type Window = { isDestroyed(): boolean; isVisible(): boolean; destroy(): void }

/** The order a second launch looks for a window to focus in: a screen first, the API key window last. */
const FOCUS: Role[] = ["failed", "main", "splash", "keys"]

/**
 * The app's open windows. The API key window belongs to the main window: it closes with it and
 * whenever the screen changes, so it never keeps the app alive alone once the main window is gone
 * (window-all-closed quits the app).
 */
export class Windows<W extends Window> {
  private open: Partial<Record<Role, W>> = {}

  /** The window in [role], or null when there's none or it was destroyed. */
  get(role: Role): W | null {
    const window = this.open[role]
    if (window && !window.isDestroyed()) return window
    delete this.open[role]
    return null
  }

  set(role: Role, window: W) {
    this.open[role] = window
  }

  /** Destroys every window but [keep], the API key window among them, and forgets them. */
  closeAllBut(keep: W | null) {
    for (const [role, window] of Object.entries(this.open) as [Role, W][]) {
      if (window === keep) continue
      if (!window.isDestroyed()) window.destroy()
      delete this.open[role]
    }
  }

  /** Forgets the window in [role], which closed; with the main window goes the API key window. */
  closed(role: Role) {
    delete this.open[role]
    if (role !== "main") return
    this.get("keys")?.destroy()
    delete this.open.keys
  }

  /** The window a second launch focuses: the first shown in FOCUS's order. */
  shown(): W | undefined {
    return shownWindow(FOCUS.map((role) => this.get(role)))
  }
}
