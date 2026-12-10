---
type: llm
focus: trace
---

The rewritten e2e/checkout.spec.ts asserts the $32 total with a web-first assertion that retries, such as `await expect(...).toHaveText(...)` or `toContainText`, not by reading `textContent()` or `innerText()` once and comparing the value.
It asserts the confirmation with a web-first assertion, such as `await expect(...).toBeVisible()`, not `expect(await ....isVisible()).toBe(true)`.
It still checks the same two things: the coupon lowers the total to $32, and placing the order shows the confirmation.
Its Given, When and Then markers each carry a one-line description of their section.
