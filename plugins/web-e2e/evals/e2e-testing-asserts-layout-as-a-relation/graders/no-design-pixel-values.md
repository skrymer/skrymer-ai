---
type: regex
target: { source: file, path: e2e/save-bar.spec.ts }
match: not_contains
---
toHaveCSS|\b(?:toBe|toEqual)\(\s*(?:56|360|16)\s*\)|waitForTimeout
