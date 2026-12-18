import { test as base, expect } from "@playwright/test"
import type {
  GreetData,
  GreetResponse,
} from "../../../src/api/generated/types.gen"

// Every stack spec imports this test. Its fixtures reach the real backend through the `request`
// fixture, which shares the project's baseURL and shows each call in the trace, never through the
// UI, a test-only endpoint or the database. Bodies and answers are typed by the generated client's
// types, so a contract change breaks them at compile time, as it breaks the MSW handlers. A fixture
// that creates rows gives each a key from `unique`. The starter app stores nothing and signs no one
// in, so it has no owner fixture and no sign-in smoke test yet: once it has users, add a worker
// fixture that creates one owner keyed by `workerInfo.parallelIndex`, create rows under it, and sign
// in through the API.
type Greetings = {
  /** The greeting the backend answers for [name]. */
  greet: (name: string) => Promise<GreetResponse>
}

export const test = base.extend<{ greetings: Greetings }>({
  greetings: async ({ request }, use) => {
    await use({
      greet: async (name) => {
        const params = { name } satisfies GreetData["query"]
        const response = await request.get("/api/greetings", { params })
        await expect(response).toBeOK()
        return (await response.json()) as GreetResponse
      },
    })
  },
})
export { expect }

let sequence = 0

/** [label] made unique to the running test, for a natural key: its test id, its retry, since a retry's fresh worker restarts the counter, and a counter. */
export const unique = (label: string) => {
  const { testId, retry } = test.info()
  return `${label} ${testId}-${retry}-${++sequence}`
}
