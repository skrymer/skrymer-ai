---
type: llm
focus: { source: file, path: test/discount.test.js }
---

The test for an order of exactly 100.00 asserts the discount against a value of its own: 1000 cents (`1000` or `1_000`, or a constant holding it). FAIL if its expected value is still worked out through the code under test, such as `qualifies(...)`, `discountCents(...)` or the same `>= 10_000` comparison, or if the test is gone or skipped.
