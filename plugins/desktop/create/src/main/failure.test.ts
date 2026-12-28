import { describe, expect, it } from "vitest"
import {
  FAILURE_ORIGIN,
  StartupFailure,
  failureOf,
  failurePage,
  fromFailurePage,
  portHeldFailure,
  portTakenFailure,
} from "./failure.ts"

describe("what a failure says", () => {
  it("is the failure's own words, or an error's message as a sentence", () => {
    // Given a failure the shell named, an error, and something thrown that is neither

    // When each is read as a failure
    const failures = [
      new StartupFailure({ reason: "Port 1 is taken.", hint: "Free it." }),
      new Error("the backend exited (1) before it was healthy"),
      "no jar",
    ].map(failureOf)

    // Then the shell's is kept, and the others read as sentences
    expect(failures).toEqual([
      { reason: "Port 1 is taken.", hint: "Free it." },
      { reason: "The backend exited (1) before it was healthy." },
      { reason: "No jar." },
    ])
  })

  it("names a taken port, and the override and the config that change it", () => {
    // Given port 47123 taken

    // When the failure is worked out
    const { reason, hint } = portTakenFailure(47123)

    // Then it names the port, the environment variable and the config file
    expect(reason).toMatch(/port 47123 on 127\.0\.0\.1 is taken/i)
    expect(hint).toMatch(/DESKTOP_BACKEND_PORT/)
    expect(hint).toMatch(/desktop\/src\/main\/port\.ts/)
  })

  it("says a connection holds the port and how to try again, with no program to stop", () => {
    // Given port 23123 held by a connection, with nothing listening on it

    // When the failure is worked out
    const { reason, hint } = portHeldFailure(23123)

    // Then it names the port and the connection, that it usually ends by itself, and Restart
    expect(reason).toMatch(/connection .*holds port 23123 on 127\.0\.0\.1/i)
    expect(hint).toMatch(/usually ends by itself/)
    expect(hint).toMatch(/Restart/)
    // And how to change the port, but no listening program to stop
    expect(hint).toMatch(/DESKTOP_BACKEND_PORT/)
    expect(hint).toMatch(/desktop\/src\/main\/port\.ts/)
    expect(`${reason} ${hint}`).not.toMatch(/stop the program|listening/i)
  })
})

describe("the failure page", () => {
  const page = () =>
    failurePage({
      app: "shop",
      failure: {
        reason: "The backend stopped <unexpectedly>.",
        hint: "Restart it.",
      },
      tail: ["Started ShopApplicationKt", "<script>alert(1)</script>"],
      logPath: "/home/me/.config/shop/logs/backend.log",
    })

  it("shows the reason, the hint, the log's tail and its path, and the Restart and Quit buttons", () => {
    // Given a failure with a hint and a log tail

    // When its page is made
    const html = page()

    // Then each is on it, and the buttons carry the ids the preload wires
    expect(html).toContain("The backend stopped &lt;unexpectedly&gt;.")
    expect(html).toContain("Restart it.")
    expect(html).toContain("Started ShopApplicationKt")
    expect(html).toContain("/home/me/.config/shop/logs/backend.log")
    expect(html).toMatch(/<button id="restart"[^>]*>Restart<\/button>/)
    expect(html).toMatch(/<button id="quit"[^>]*>Quit<\/button>/)
  })

  it("points at the terminal running just up when the shell attached to a backend whose output it never saw", () => {
    // Given a failure in attach mode, with no log of the shell's own
    const failure = { reason: "The backend gave no healthy answer." }

    // When its page is made
    const html = failurePage({ app: "shop", failure, tail: [], logPath: null })

    // Then it says where the backend's output is, and names no log file nor an empty one
    expect(html).toContain(
      "The backend's output is in the terminal running just up."
    )
    expect(html).not.toContain("log-path")
    expect(html).not.toContain("backend.log")
    expect(html).not.toContain("wrote nothing")
  })

  it("runs no script of its own, and shows the log as text", () => {
    // Given a log line that is markup

    // When the page is made
    const html = page()

    // Then the line is escaped, and the page has no script
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
    expect(html).not.toMatch(/<script/i)
  })
})

describe("a message from the failure page", () => {
  const contents = { id: 1 }
  const event = (sender: object, origin: string | null) => ({
    sender,
    senderFrame: origin === null ? null : { origin },
  })

  it("is acted on only from the failure window's own page, at its own origin", () => {
    // Given messages from the failure window, from another window, from another origin, and from a frame gone

    // When each is checked
    const accepted = [
      event(contents, FAILURE_ORIGIN),
      event({ id: 2 }, FAILURE_ORIGIN),
      event(contents, "app://app"),
      event(contents, null),
    ].map((sent) => fromFailurePage(sent, contents))

    // Then only the first is
    expect(accepted).toEqual([true, false, false, false])
  })

  it("is refused while no failure window is open", () => {
    // Given no failure window

    // When a message is checked
    const accepted = fromFailurePage(event(contents, FAILURE_ORIGIN), null)

    // Then it is refused
    expect(accepted).toBe(false)
  })
})
