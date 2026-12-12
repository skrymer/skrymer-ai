import { describe, expect, it } from "vitest"
import { DEV_SHELL_TOKEN, DEV_UI_TOKEN, bearer, tokensFor } from "./token.ts"

describe("the launch's tokens", () => {
  it("are two of 256 random bits each, the UI's and the shell's own, new at each start of a spawned backend", () => {
    // Given two backends spawned in turn

    // When each is given its tokens
    const [first, second] = [tokensFor("spawn"), tokensFor("spawn")]

    // Then each token is 64 hex digits, 32 bytes, and no two are alike, within a launch or across them
    const all = [first.ui, first.shell, second.ui, second.shell]
    for (const token of all) expect(token).toMatch(/^[0-9a-f]{64}$/)
    expect(new Set(all).size).toBe(4)
  })

  it("are the dev profile's fixed tokens, each its own, when the shell attaches to just up's backend", () => {
    // Given the shell attaching, as pnpm dev runs it

    // When its tokens are worked out
    const tokens = tokensFor("attach")

    // Then the UI's is the one the SPA's proxy and the dev profile share, and the shell's is another, which the proxy never carries
    expect(tokens).toEqual({ ui: DEV_UI_TOKEN, shell: DEV_SHELL_TOKEN })
    expect(DEV_SHELL_TOKEN).not.toBe(DEV_UI_TOKEN)
  })

  it("are sent as a bearer credential", () => {
    // Given a token

    // When its header is made
    const headers = bearer("abc")

    // Then it is the Authorization header's Bearer scheme (RFC 6750)
    expect(headers).toEqual({ Authorization: "Bearer abc" })
  })
})
