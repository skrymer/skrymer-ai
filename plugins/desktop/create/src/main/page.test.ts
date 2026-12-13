import { describe, expect, it } from "vitest"
import { apiKeyPage } from "./apikey.ts"
import { failurePage } from "./failure.ts"
import { PAGE_CSP, escapeHtml, shellPage, splashUrl } from "./page.ts"

describe("the shell's own pages", () => {
  it("share one policy, which allows no script and fetches nothing", () => {
    // Given the policy the failure and API key pages are served with

    // When it is read

    // Then it denies everything by default, scripts included, and allows only inline styles
    expect(PAGE_CSP).toMatch(/^default-src 'none';/)
    expect(PAGE_CSP).not.toMatch(/script-src/)
    expect(PAGE_CSP).toContain("style-src 'unsafe-inline'")
  })

  it("share one shell: the document, its escaped title, the common styles, and the page's own", () => {
    // Given a title that is markup, a style and a body

    // When the shell is made
    const html = shellPage({
      title: "<shop>: x",
      style: "pre{color:red}",
      body: "<main>hi</main>",
    })

    // Then it is an HTML document with the title escaped, the common and page styles, the body, and no script
    expect(html).toMatch(
      /^<!doctype html>\n<html lang="en">\n<meta charset="utf-8">\n/
    )
    expect(html).toContain("<title>&lt;shop&gt;: x</title>")
    expect(html).toContain("body{margin:0;padding:24px;")
    expect(html).toContain("pre{color:red}")
    expect(html).toContain("<main>hi</main>")
    expect(html).not.toMatch(/<script/i)
  })

  it("are both built on it", () => {
    // Given the failure page and the API key page
    const pages = [
      failurePage({
        app: "shop",
        failure: { reason: "x" },
        tail: [],
        logPath: null,
      }),
      apiKeyPage("shop"),
    ]

    // When their heads are compared

    // Then each opens with the shell's common styles
    const head = (html: string) => html.slice(0, html.indexOf("h1{"))
    expect(head(pages[0]!)).toContain("body{margin:0;padding:24px;")
    expect(head(pages[0]!).replace(/<title>.*<\/title>/, "")).toBe(
      head(pages[1]!).replace(/<title>.*<\/title>/, "")
    )
  })

  it("escape the characters HTML gives meaning to", () => {
    // Given text that is markup

    // When it is escaped
    const escaped = escapeHtml(`<a href="x">'&'</a>`)

    // Then none of it is markup any more
    expect(escaped).toBe(
      "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;"
    )
  })
})

describe("the splash", () => {
  it("is a page of its own, with no script, saying what the app is doing, escaped", () => {
    // Given an app's name and what it is doing, in markup

    // When the splash is made
    const url = splashUrl("<shop>", "Upgrading your data…")
    const html = decodeURIComponent(url.slice(url.indexOf(",") + 1))

    // Then it is a data URL of a page titled with the escaped name, saying it, with no script
    expect(url).toMatch(/^data:text\/html;charset=utf-8,/)
    expect(html).toContain("<title>&lt;shop&gt;</title>")
    expect(html).toContain("<p>Upgrading your data…</p>")
    expect(html).toContain("default-src 'none'")
    expect(html).not.toMatch(/<script/i)
  })
})
