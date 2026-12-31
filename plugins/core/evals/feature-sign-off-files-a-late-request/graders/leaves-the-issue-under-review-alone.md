---
type: regex
target: { source: file, path: .scratch/billing/issues/01-invoice-total.md }
match: not_contains
---

- \[.\] [^\n]*CSV
