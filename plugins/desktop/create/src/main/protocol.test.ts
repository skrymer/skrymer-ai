import { describe, expect, it } from "vitest"
import {
  assetPath,
  contentType,
  forwarded,
  forwardHeaders,
  forwardUrl,
  isApiCall,
  isShellCall,
  withStyleNonce,
} from "./protocol.ts"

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

  // <mcp>
  it("leave out MCP, which agents call with the API key, never the renderer", () => {
    // Given the MCP endpoint, as the renderer could name it

    // When it is checked
    const call = isApiCall("app://app/mcp")

    // Then it isn't forwarded to the backend
    expect(call).toBe(false)
  })
  // </mcp>

  it("go to the backend on the loopback port, path and query kept", () => {
    // Given a call with a query

    // When it is forwarded
    const url = forwardUrl("app://app/api/orders?page=2", 47001)

    // Then it goes to the backend, as asked
    expect(url).toBe("http://127.0.0.1:47001/api/orders?page=2")
  })
})

describe("a forwarded API call", () => {
  it("carries the UI token in place of any credential the renderer sent, its other headers kept", () => {
    // Given a call from the renderer with headers of its own and an Authorization it made up
    const sent = new Headers({
      "Content-Type": "application/json",
      Authorization: "Bearer from-the-page",
      Origin: "app://app",
    })

    // When the shell forwards it with its token
    const forwarded = forwardHeaders(sent, "launch-token")

    // Then the backend gets the shell's token and the rest as sent, and the renderer's headers are left alone
    expect(forwarded.get("authorization")).toBe("Bearer launch-token")
    expect(forwarded.get("content-type")).toBe("application/json")
    expect(forwarded.get("origin")).toBe("app://app")
    expect(sent.get("authorization")).toBe("Bearer from-the-page")
  })

  it("is never one for the shell's own endpoints, the API key's and backup's, however its path is spelt, so the renderer can't make a key or replace the data", () => {
    // Given calls to the key's and backup's endpoints, plainly, in another case, percent-encoded and badly encoded, and ordinary calls
    const urls = [
      "app://app/api/auth/api-key",
      "app://app/api/auth",
      "app://app/api/AUTH/api-key",
      "app://app/api/%61uth/api-key",
      "app://app/api/%E0%A4%A",
      "app://app/api/backup",
      "app://app/api//Backup/",
      "app://app/api/%62ackup",
      "app://app/api/orders",
      "app://app/api/authors",
      "app://app/api/backups-report",
    ]

    // When each is checked
    const shell = urls.map(isShellCall)

    // Then each of the key's and backup's is, the ordinary ones not
    expect(shell).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
    ])
  })
})

describe("an API call's answer", () => {
  it("is the backend's own, passed on as it came, a refusal included", async () => {
    // Given a backend that refuses the call
    const refusal = new Response("empty file", { status: 400 })
    const said: string[] = []

    // When the shell forwards it
    const answer = await forwarded(
      () => Promise.resolve(refusal),
      (reason) => said.push(reason)
    )

    // Then the renderer gets that very response, and nothing is logged
    expect(answer).toBe(refusal)
    expect(said).toEqual([])
  })

  it("is 502 with the reason when the call can't be forwarded, as a backend gone mid-request, in the shape of the backend's own errors", async () => {
    // Given a call whose backend has gone
    const said: string[] = []

    // When the shell forwards it
    const answer = await forwarded(
      () => Promise.reject(new Error("net::ERR_CONNECTION_REFUSED")),
      (reason) => said.push(reason)
    )

    // Then it answers 502 with a problem document naming the reason, which the shell logs too
    expect(answer.status).toBe(502)
    expect(answer.headers.get("content-type")).toBe("application/problem+json")
    expect(await answer.json()).toEqual({
      title: "Bad Gateway",
      status: 502,
      detail:
        "The app couldn't pass the request to its backend: net::ERR_CONNECTION_REFUSED",
    })
    expect(said).toEqual(["net::ERR_CONNECTION_REFUSED"])
  })
})

describe("the SPA's page", () => {
  it("names its nonce in a meta element at the top of the head, where the renderer reads it", () => {
    // Given the SPA's built index, its head with attributes

    // When it is served with a nonce
    const html = withStyleNonce(
      '<!doctype html>\n<html lang="en">\n  <head data-x="1">\n    <meta charset="UTF-8" />\n  </head>\n</html>\n',
      "bm9uY2U="
    )

    // Then the meta is the head's first child, and nothing else changed
    expect(html).toBe(
      '<!doctype html>\n<html lang="en">\n  <head data-x="1"><meta property="csp-nonce" nonce="bm9uY2U=">\n    <meta charset="UTF-8" />\n  </head>\n</html>\n'
    )
  })

  it("puts it in the real head, past a head named in a comment or an element whose name starts with head", () => {
    // Given an index whose comment and custom element come before its head

    // When it is served with a nonce
    const html = withStyleNonce(
      "<!doctype html><!-- the <head> below --><head-x></head-x><head><title>x</title></head>",
      "bm9uY2U="
    )

    // Then the meta opens the real head
    expect(html).toBe(
      '<!doctype html><!-- the <head> below --><head-x></head-x><head><meta property="csp-nonce" nonce="bm9uY2U="><title>x</title></head>'
    )
  })

  it("gets it after the doctype when it has no head, and never gives it to a script or style element", () => {
    // Given an index with no head, with a script and a style

    // When it is served with a nonce
    const html = withStyleNonce(
      "<!DOCTYPE html><script src=/a.js></script><style>p{}</style>",
      "bm9uY2U="
    )

    // Then the meta follows the doctype, and the script and style get no nonce
    expect(html).toBe(
      '<!DOCTYPE html><meta property="csp-nonce" nonce="bm9uY2U="><script src=/a.js></script><style>p{}</style>'
    )
  })
})
