import { describe, expect, it } from "vitest"
import { EventEmitter } from "node:events"
import { PAGE_CSP } from "./page.ts"
import {
  CSP,
  allowedNavigation,
  cspFor,
  devCsp,
  fromApp,
  guardContents,
  webPreferences,
} from "./security.ts"

describe("the windows", () => {
  it("are isolated, sandboxed, without Node and with web security, devtools only in dev", () => {
    // Given a built app's window and a dev one

    // When their preferences are worked out
    const [built, dev] = [
      webPreferences({ preload: "/p.cjs", dev: false }),
      webPreferences({ preload: "/p.cjs", dev: true }),
    ]

    // Then both are hardened, and only dev opens devtools
    expect(built).toMatchObject({
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      devTools: false,
    })
    expect(dev.devTools).toBe(true)
  })

  it("navigate only within the app, or the dev server in dev", () => {
    // Given the app's origin, another site, a file, and the dev server, in a built app and in dev
    const urls = [
      "app://app/orders",
      "https://example.com/",
      "file:///etc/passwd",
      "http://localhost:5173/x",
      "not a url",
    ]

    // When each navigation is checked
    const [built, dev] = [null, "http://localhost:5173"].map((devUrl) =>
      urls.map((url) => allowedNavigation(url, devUrl))
    )

    // Then the app always may, the dev server only in dev, and nothing else
    expect(built).toEqual([true, false, false, false, false])
    expect(dev).toEqual([true, false, false, true, false])
  })
})

describe("the content security policy", () => {
  it("allows the app's own origin only, and in dev the dev server's websocket", () => {
    // Given the built app's policy and dev's

    // When dev's is worked out for Vite's port
    const dev = devCsp("http://localhost:5173")

    // Then both start from self, the built one never inline, and dev allows Vite's socket
    expect(CSP).toMatch(/^default-src 'self'; connect-src 'self';/)
    expect(CSP).not.toMatch(/unsafe/)
    expect(dev).toMatch(/connect-src 'self' ws:\/\/localhost:5173;/)
  })
})

describe("the policy each response carries", () => {
  it("is the failure page's and the API key page's own for each, else dev's in dev, else the built app's", () => {
    // Given the failure page, the API key page in dev, and an SPA page in a built app and in dev

    // When each response's policy is worked out
    const policies = [
      cspFor("app://failure/", null),
      cspFor("app://api-key/", "http://localhost:5173"),
      cspFor("app://app/", null),
      cspFor("http://localhost:5173/", "http://localhost:5173"),
    ]

    // Then the shell's own pages get theirs, and the SPA its own
    expect(policies).toEqual([
      PAGE_CSP,
      PAGE_CSP,
      CSP,
      devCsp("http://localhost:5173"),
    ])
  })
})

describe("a message from the renderer", () => {
  const from = (origin: string | null) => ({
    senderFrame: origin === null ? null : { origin },
  })

  it("is the app's only from its own origin, or the dev server's in dev", () => {
    // Given messages from the app, the dev server, the failure page, the API key page, another site, and a frame gone
    const origins = [
      "app://app",
      "http://localhost:5173",
      "app://failure",
      "app://api-key",
      "https://example.com",
      null,
    ]

    // When each is checked in a built app and in dev
    const [built, dev] = [null, "http://localhost:5173"].map((devUrl) =>
      origins.map((origin) => fromApp(from(origin), devUrl))
    )

    // Then only the app's origin counts, and the dev server's in dev
    expect(built).toEqual([true, false, false, false, false, false])
    expect(dev).toEqual([true, true, false, false, false, false])
  })
})

describe("each window's contents", () => {
  const contents = () =>
    Object.assign(new EventEmitter(), {
      opener: null as null | ((details: { url: string }) => { action: string }),
      setWindowOpenHandler(
        handler: (details: { url: string }) => { action: string }
      ) {
        this.opener = handler
      },
    })
  const navigate = (target: EventEmitter, url: string) => {
    let prevented = false
    target.emit(
      "will-navigate",
      { preventDefault: () => (prevented = true) },
      url
    )
    return prevented
  }

  it("navigate only where the settings' dev URL or the app allows, and open no windows or webviews", () => {
    // Given a window guarded with dev settings on another Vite port, and one guarded for the built app
    const [dev, built] = [contents(), contents()]
    guardContents(dev, "http://localhost:5174")
    guardContents(built, null)

    // When each is sent to the dev server, and a window or a webview is asked for
    const blocked = [
      navigate(dev, "http://localhost:5174/orders"),
      navigate(built, "http://localhost:5174/orders"),
      navigate(dev, "https://example.com/"),
    ]
    let webview = false
    dev.emit("will-attach-webview", { preventDefault: () => (webview = true) })

    // Then only the dev window may go to its dev server, no window opens, and the webview is refused
    expect(blocked).toEqual([false, true, true])
    expect(dev.opener?.({ url: "https://example.com/" })).toEqual({
      action: "deny",
    })
    expect(webview).toBe(true)
  })
})
