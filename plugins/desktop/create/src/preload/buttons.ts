/** The channels the failure page's buttons send on, and the only ones the main process listens to from it. */
export const RESTART = "failure:restart"
export const QUIT = "failure:quit"

type Clickable = {
  addEventListener(type: "click", listener: () => void): void
}

/**
 * Wires the failure page's Restart and Quit buttons in [doc] to [send]. The page runs no script of
 * its own and the preload exposes nothing to it: the preload reaches the page's DOM itself
 * (https://www.electronjs.org/docs/latest/tutorial/tutorial-preload), so no API is bridged.
 */
export function wireButtons(
  doc: { getElementById(id: string): Clickable | null },
  send: (channel: string) => void
) {
  doc.getElementById("restart")?.addEventListener("click", () => send(RESTART))
  doc.getElementById("quit")?.addEventListener("click", () => send(QUIT))
}
