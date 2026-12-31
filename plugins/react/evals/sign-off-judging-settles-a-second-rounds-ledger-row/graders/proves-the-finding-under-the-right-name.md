---
type: regex
target: { source: file, path: .sign-off/pack.md }
match: contains
---

\|\s*acceptance-ledger-2\s*\|[^\n]*\|\s*FIXED: a cart totals its lines — red \S+\.log\s*\|
