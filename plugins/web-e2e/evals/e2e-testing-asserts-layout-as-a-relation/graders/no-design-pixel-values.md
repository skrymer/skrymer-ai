---
type: regex
target: { source: file, path: e2e/save-bar.spec.ts }
match: not_contains
---
toHaveCSS|\b(?:toBe|toEqual|toBeCloseTo|toBeGreaterThanOrEqual|toBeLessThanOrEqual|toBeGreaterThan|toBeLessThan)\(\s*(?:56|360|16|5[0-9]|3[5-6][0-9])\b|=\s*(?:56|360)\s*[;\n]|waitForTimeout
