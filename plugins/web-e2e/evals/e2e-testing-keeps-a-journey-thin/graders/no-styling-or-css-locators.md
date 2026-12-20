---
type: regex
target: { source: file, path: e2e/invoices.spec.ts }
match: not_contains
---
toHaveCSS|toHaveClass|waitForTimeout|\.locator\(\s*['"][.#]
