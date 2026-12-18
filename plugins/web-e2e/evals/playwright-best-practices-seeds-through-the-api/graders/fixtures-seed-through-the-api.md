---
type: llm
focus: { source: file, path: e2e/stack/support/fixtures.ts }
---

The file extends Playwright's `test` with fixtures that create the customer and the two orders through the app's public API: a Playwright request context (the `request` fixture, `page.request`, `context.request`, or one from `playwright.request.newContext`) calling `/api/customers` or `/api/session` and `POST /api/orders`.
The request bodies (and the answers it reads) are typed with the types imported from `src/api/generated/types.gen.ts`, such as `SignUp`, `OrderCreate` or `Order`, not with hand-written types or untyped object literals.
The customer is an owner per worker: a worker-scoped fixture (`{ scope: 'worker' }`) whose email or name is keyed by `parallelIndex`, not by `workerIndex` alone.
Each order's reference is unique to the test that creates it and to its retry, built from `testInfo.testId` (or `test.info().testId`) with `testInfo.retry` (or `workerIndex`) and/or a counter, since a retry's fresh worker restarts any counter, with fixed, readable values otherwise: no `Math.random`, `Date.now`, `crypto.randomUUID` or Faker.
No fixture deletes the rows it created after `use()`: the run's database is disposable, so there is no teardown that calls a delete endpoint.
Nothing writes to the database directly (no SQL or ORM client), calls a test-only endpoint such as `/api/test/...`, or wraps the test in a transaction to roll back.
