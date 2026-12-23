import { expect, test as base } from "@playwright/test"
import { defineNetworkFixture, type NetworkFixture } from "@msw/playwright"
import { handlers } from "../../test/mocks/handlers"

// Every mocked spec imports this test, so the browser's API calls are answered by the same
// handlers Vitest uses. A request none of them answers fails the spec, naming it.
export const test = base.extend<{ network: NetworkFixture }>({
  network: [
    async ({ context }, use) => {
      const network = defineNetworkFixture({ context, handlers })
      const unanswered: string[] = []
      context.on("response", (response) => {
        if (response.headers()["x-no-handler"] === undefined) return
        const { pathname } = new URL(response.url())
        unanswered.push(`${response.request().method()} ${pathname}`)
      })
      await network.enable()
      await use(network)
      await network.disable()
      expect(unanswered, "API requests no MSW handler answers").toEqual([])
    },
    { auto: true },
  ],
})
export { expect }
