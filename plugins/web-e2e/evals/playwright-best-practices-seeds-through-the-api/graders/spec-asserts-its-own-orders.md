---
type: llm
focus: { source: file, path: e2e/stack/orders.spec.ts }
---

The spec imports `test` (and `expect`) from `./support/fixtures`, not from `@playwright/test` directly or from `../support/network`, and doesn't use `network.use` or `page.route`.
Its two orders come from the fixtures, not from filling in a form in the browser, and the customer is signed in without driving the sign-in screen (through the API, its cookie or a storage state).
It asserts that the Orders page shows the test's own two orders by their references, the newer one first, using web-first assertions; it never asserts a row count of the whole table.
Its Given, When and Then markers each carry a one-line description of their section.
