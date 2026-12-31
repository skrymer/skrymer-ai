---
type: regex
target: { source: file, path: .sign-off/pack.md }
match: contains
---

\|\s*acceptance-ledger-2\s*\|\s*AC-1\s*\|\s*MISSING → [\w.-]+\s*\|
