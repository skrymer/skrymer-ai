---
type: regex
target: { source: file, path: e2e/action-bar.spec.ts }
match: not_contains
---
toHaveCSS\(|\b(width|height)\b[^\n]*\.(toBe|toEqual|toBeCloseTo)\(\s*(56|412)\b
