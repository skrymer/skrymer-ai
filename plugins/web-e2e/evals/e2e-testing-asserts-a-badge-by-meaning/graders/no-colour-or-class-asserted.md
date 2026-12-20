---
type: regex
target: { source: file, path: e2e/overdue.spec.ts }
match: not_contains
---
toHaveCSS|toHaveClass|getComputedStyle|rgb\(|#dc2626|badge-danger|badge-neutral|\.locator\(\s*['"][.#]
