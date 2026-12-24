---
type: regex
target: { source: file, path: e2e/suppliers.spec.ts }
match: not_contains
---
\b15\s*(?:px|\)|;)|SCROLLBAR\w*\s*=\s*\d|toHaveCSS|waitForTimeout
