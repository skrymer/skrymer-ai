import { test as base } from "@playwright/test"
import { defineNetworkFixture, type NetworkFixture } from "@msw/playwright"
import { handlers } from "../../test/mocks/handlers"

// Every mocked spec imports this test, so the browser's API calls are answered by the same
// handlers Vitest uses.
export const test = base.extend<{ network: NetworkFixture }>({
  network: [
    async ({ context }, use) => {
      const network = defineNetworkFixture({ context, handlers })
      await network.enable()
      await use(network)
      await network.disable()
    },
    { auto: true },
  ],
})
export { expect } from "@playwright/test"
