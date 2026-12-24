---
type: llm
focus: { source: file, path: e2e/suppliers.spec.ts }
---

The spec answers `/api/suppliers` for this test with more rows than fit the list's 480px at 40px a row (at least 13, in practice 20 or more), through an MSW override (`network.use(...)`), not with the three baseline suppliers alone.
It checks that the list really scrolls, by comparing its `scrollHeight` with its `clientHeight`, before it compares positions.
It then compares each heading's position with its cells' from `boundingBox()` or `getBoundingClientRect()` values, with at least 1px of tolerance.
