import { describe, expect, it } from "vitest"
import { QUIT, RESTART, wireButtons } from "./buttons.ts"

/** A page holding buttons by id, each clickable. */
function page(ids: string[]) {
  const listeners = new Map<string, () => void>()
  return {
    click: (id: string) => listeners.get(id)?.(),
    getElementById: (id: string) =>
      ids.includes(id)
        ? {
            addEventListener: (type: string, listener: () => void) =>
              type === "click" && listeners.set(id, listener),
          }
        : null,
  }
}

describe("the failure page's buttons", () => {
  it("send Restart and Quit to the main process, each on its own channel", () => {
    // Given the failure page's two buttons, and messages recorded instead of sent
    const doc = page(["restart", "quit"])
    const sent: string[] = []

    // When the preload wires them, and each is clicked
    wireButtons(doc, (channel) => sent.push(channel))
    doc.click("restart")
    doc.click("quit")

    // Then each sent its channel, and nothing else
    expect(sent).toEqual([RESTART, QUIT])
    expect([RESTART, QUIT]).toEqual(["failure:restart", "failure:quit"])
  })

  it("leave a page without them alone", () => {
    // Given a page with no buttons
    const doc = page([])

    // When the preload wires it
    const wire = () => wireButtons(doc, () => {})

    // Then nothing fails
    expect(wire).not.toThrow()
  })
})
