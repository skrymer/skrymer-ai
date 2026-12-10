---
type: regex
target: { source: file, path: e2e/checkout.spec.ts }
match: not_contains
---
waitForTimeout|setTimeout|waitForLoadState\(\s*['"]networkidle
