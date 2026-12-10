---
type: llm
focus: trace
---

The rewritten e2e/checkout.spec.ts finds the coupon field by its label (`getByLabel('Coupon code')` or `getByRole('textbox', { name: ... })`), and the Apply and Place order buttons by `getByRole('button', { name: ... })`.
It finds the total by its role, `getByRole('status')` (an `<output>`'s implicit role), optionally filtered by its text, not through a CSS class, an id, an XPath or a sibling hop from the "Total" text.
It finds the confirmation by `getByRole('heading', { name: ... })` or its visible text.
