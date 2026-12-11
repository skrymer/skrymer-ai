import { describe, expect, it } from "vitest"
import { assetPath, contentType, forwardUrl, isApiCall } from "./protocol.ts"

const files = new Set(["/app/dist/index.html", "/app/dist/assets/index-abc.js"])
const exists = (path: string) => files.has(path)

describe("the app:// files", () => {
  it("are served from the SPA's build, the index at the root and for any client-side route", () => {
    // Given the root, an asset, and a route of the SPA's

    // When each is looked up
    const paths = [
      "app://app/",
      "app://app/assets/index-abc.js",
      "app://app/orders/12",
    ].map((url) => assetPath("/app/dist", url, exists))

    // Then the root and the route get the index, the asset its file
    expect(paths).toEqual([
      "/app/dist/index.html",
      "/app/dist/assets/index-abc.js",
      "/app/dist/index.html",
    ])
  })

  it("never leave the build, however the path is spelt", () => {
    // Given paths climbing out of the root, encoded, double-dotted and with a NUL

    // When each is looked up
    const paths = [
      "app://app/%2e%2e/secret.txt",
      "app://app/..%2F..%2Fetc%2Fpasswd",
      "app://app/assets/%2e%2e%2f%2e%2e%2fkey.pem",
      "app://app/a%00.js",
      "app://app/%E0%A4%A",
    ].map((url) => assetPath("/app/dist", url, exists))

    // Then the dot segments the URL resolves itself stay in the build, and the rest are refused
    expect(paths).toEqual(["/app/dist/secret.txt", null, null, null, null])
  })

  it("carry the type of their extension", () => {
    // Given an index, a script and an unknown file

    // When their types are looked up
    const types = ["index.html", "index-abc.js", "data.bin"].map(contentType)

    // Then each gets its type, the unknown one plain bytes
    expect(types).toEqual([
      "text/html; charset=utf-8",
      "text/javascript; charset=utf-8",
      "application/octet-stream",
    ])
  })
})

describe("the app:// API calls", () => {
  it("are those under /api, and no other path starting alike", () => {
    // Given /api, a call under it, and a route merely starting with api

    // When each is checked
    const calls = [
      "app://app/api",
      "app://app/api/orders?page=2",
      "app://app/apiary",
    ].map(isApiCall)

    // Then only the first two are API calls
    expect(calls).toEqual([true, true, false])
  })

  it("go to the backend on the loopback port, path and query kept", () => {
    // Given a call with a query

    // When it is forwarded
    const url = forwardUrl("app://app/api/orders?page=2", 47001)

    // Then it goes to the backend, as asked
    expect(url).toBe("http://127.0.0.1:47001/api/orders?page=2")
  })
})
