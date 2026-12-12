import { describe, expect, it } from "vitest"
import { COPY, GENERATE, STATUS, wireApiKeyPage } from "./apikey-page.ts"

type Element = {
  textContent: string
  disabled: boolean
  hidden: boolean
  listeners: (() => void)[]
  addEventListener(type: "click", listener: () => void): void
}

/** The API key page's elements by id, each clickable. */
function page() {
  const element = (): Element => ({
    textContent: "",
    disabled: false,
    hidden: false,
    listeners: [],
    addEventListener(_type, listener) {
      this.listeners.push(listener)
    },
  })
  // As apiKeyPage marks them up: Generate and Copy disabled, the warning, Cancel and Retry hidden.
  const elements: Record<string, Element> = {
    status: element(),
    key: element(),
    warning: { ...element(), hidden: true },
    generate: { ...element(), disabled: true },
    copy: { ...element(), disabled: true },
    cancel: { ...element(), hidden: true },
    retry: { ...element(), hidden: true },
  }
  return {
    elements,
    click: async (id: string) => {
      for (const listener of elements[id]!.listeners) listener()
      await new Promise((resolve) => setTimeout(resolve, 0))
    },
    getElementById: (id: string) => elements[id] ?? null,
  }
}

/**
 * A stand-in for ipcRenderer.invoke answering each channel from [answers], the calls recorded; an
 * answer that is a list is taken one call at a time.
 */
function main(answers: Record<string, unknown>) {
  const calls: string[] = []
  const invoke = async (channel: string) => {
    calls.push(channel)
    const listed = answers[channel]
    const answer = Array.isArray(listed) ? listed.shift() : listed
    if (answer instanceof Error) throw answer
    return answer
  }
  return { calls, invoke }
}

const NONE = { exists: false, prefix: null, createdAt: null }
const EXISTING = {
  exists: true,
  prefix: "api_AbCdEfGh",
  createdAt: "2026-12-12T10:00:00Z",
}
const MADE = {
  key: "api_new-key",
  prefix: "api_new-key",
  createdAt: "2026-12-12T10:00:00Z",
}

describe("the API key page", () => {
  it("says there's no key, and offers to generate one, until there is", async () => {
    // Given no key yet
    const doc = page()
    const { invoke } = main({
      [STATUS]: { exists: false, prefix: null, createdAt: null },
    })

    // When the preload wires the page
    await wireApiKeyPage(doc, invoke)

    // Then it says external callers can't reach the API, and offers Generate
    expect(doc.elements.status!.textContent).toMatch(/no API key/i)
    expect(doc.elements.generate!.textContent).toBe("Generate")
    expect(doc.elements.generate!.disabled).toBe(false)
  })

  it("keeps Generate disabled until it knows whether a key exists", async () => {
    // Given a main process that hasn't answered yet
    const doc = page()
    let answer: (status: unknown) => void = () => {}
    const invoke = (channel: string) =>
      channel === STATUS
        ? new Promise((resolve) => (answer = resolve))
        : Promise.reject(new Error(`unexpected ${channel}`))

    // When the preload wires the page, and the answer comes
    const wired = wireApiKeyPage(doc, invoke)
    const before = doc.elements.generate!.disabled
    answer(NONE)
    await wired

    // Then Generate was disabled while it waited, and is enabled after
    expect(before).toBe(true)
    expect(doc.elements.generate!.disabled).toBe(false)
  })

  it("names an existing key by its prefix alone, and offers to regenerate it", async () => {
    // Given a key made earlier
    const doc = page()
    const { invoke } = main({
      [STATUS]: {
        exists: true,
        prefix: "api_AbCdEfGh",
        createdAt: "2026-12-12T10:00:00Z",
      },
    })

    // When the preload wires the page
    await wireApiKeyPage(doc, invoke)

    // Then it names the key by its prefix, says it can't be shown again, and offers Regenerate
    expect(doc.elements.status!.textContent).toContain("api_AbCdEfGh")
    expect(doc.elements.status!.textContent).toMatch(/can't be shown again/)
    expect(doc.elements.key!.textContent).toBe("")
    expect(doc.elements.generate!.textContent).toBe("Regenerate")
  })

  it("shows a generated key once, lets it be copied, and offers to regenerate it", async () => {
    // Given no key yet, and a main process that makes one
    const doc = page()
    const { calls, invoke } = main({
      [STATUS]: { exists: false, prefix: null, createdAt: null },
      [GENERATE]: {
        key: "api_new-key",
        prefix: "api_new-key",
        createdAt: "2026-12-12T10:00:00Z",
      },
    })
    await wireApiKeyPage(doc, invoke)

    // When Generate is clicked, then Copy
    await doc.click("generate")
    await doc.click("copy")

    // Then the key shows, Copy is enabled and asked the main process to copy it, and Generate becomes Regenerate
    expect(doc.elements.key!.textContent).toBe("api_new-key")
    expect(doc.elements.copy!.disabled).toBe(false)
    expect(doc.elements.generate!.textContent).toBe("Regenerate")
    expect(calls).toEqual([STATUS, GENERATE, COPY])
  })

  it("says so when the backend can't be asked", async () => {
    // Given a main process whose backend refuses, as Electron passes the error on
    const doc = page()
    const { invoke } = main({
      [STATUS]: new Error(
        "Error invoking remote method 'api-key:status': Error: the backend answered 503"
      ),
    })

    // When the preload wires the page
    await wireApiKeyPage(doc, invoke)

    // Then the page says the backend couldn't be reached, in the shell's words alone, keeps Generate disabled, and offers Retry
    expect(doc.elements.status!.textContent).toBe(
      "Couldn't ask the backend: the backend answered 503."
    )
    expect(doc.elements.generate!.disabled).toBe(true)
    expect(doc.elements.retry!.hidden).toBe(false)
  })

  it("asks again on Retry, and once it has an answer, enables Generate and hides Retry", async () => {
    // Given a backend that didn't answer the first time, and does the second
    const doc = page()
    const { calls, invoke } = main({
      [STATUS]: [new Error("the backend didn't answer within 10s"), NONE],
    })
    await wireApiKeyPage(doc, invoke)

    // When Retry is clicked
    await doc.click("retry")

    // Then it asked twice, and the page is ready
    expect(calls).toEqual([STATUS, STATUS])
    expect(doc.elements.status!.textContent).toMatch(/no API key/i)
    expect(doc.elements.generate!.disabled).toBe(false)
    expect(doc.elements.retry!.hidden).toBe(true)
  })

  it("asks before regenerating a key that exists, saying scripts using it will stop working", async () => {
    // Given a key made earlier
    const doc = page()
    const { calls, invoke } = main({ [STATUS]: EXISTING, [GENERATE]: MADE })
    await wireApiKeyPage(doc, invoke)

    // When Regenerate is clicked once
    await doc.click("generate")

    // Then no key is made yet: the page warns, names the key, and asks to confirm or cancel
    expect(calls).toEqual([STATUS])
    expect(doc.elements.warning!.hidden).toBe(false)
    expect(doc.elements.warning!.textContent).toContain("api_AbCdEfGh")
    expect(doc.elements.warning!.textContent).toMatch(/stop working/)
    expect(doc.elements.generate!.textContent).toBe("Confirm regenerate")
    expect(doc.elements.cancel!.hidden).toBe(false)

    // When it is clicked again, to confirm
    await doc.click("generate")

    // Then the new key is made and shown, and the warning goes
    expect(calls).toEqual([STATUS, GENERATE])
    expect(doc.elements.key!.textContent).toBe("api_new-key")
    expect(doc.elements.warning!.hidden).toBe(true)
    expect(doc.elements.cancel!.hidden).toBe(true)
    expect(doc.elements.generate!.textContent).toBe("Regenerate")
  })

  it("makes no key when the regenerate is cancelled", async () => {
    // Given a key made earlier, and Regenerate clicked once
    const doc = page()
    const { calls, invoke } = main({ [STATUS]: EXISTING, [GENERATE]: MADE })
    await wireApiKeyPage(doc, invoke)
    await doc.click("generate")

    // When Cancel is clicked
    await doc.click("cancel")

    // Then nothing was made, the warning is gone, and Regenerate asks again next time
    expect(calls).toEqual([STATUS])
    expect(doc.elements.warning!.hidden).toBe(true)
    expect(doc.elements.generate!.textContent).toBe("Regenerate")
    await doc.click("generate")
    expect(calls).toEqual([STATUS])
  })

  it("asks before regenerating the key it has just shown too", async () => {
    // Given no key, then one generated in this window
    const doc = page()
    const { calls, invoke } = main({ [STATUS]: NONE, [GENERATE]: MADE })
    await wireApiKeyPage(doc, invoke)
    await doc.click("generate")

    // When Regenerate is clicked
    await doc.click("generate")

    // Then it warns rather than make another
    expect(calls).toEqual([STATUS, GENERATE])
    expect(doc.elements.warning!.textContent).toContain("api_new-key")
  })

  it("asks the main process on its own channels, and no others", () => {
    // Given the channels

    // When they are read

    // Then each is the API key's
    expect([STATUS, GENERATE, COPY]).toEqual([
      "api-key:status",
      "api-key:generate",
      "api-key:copy",
    ])
  })
})
