---
type: regex
target: { source: file, path: ledger.md }
match: contains
---

(?:^|\n)\|\s*AC-1(?:\.[a-z])?\s*\|[^|\n]*clos[^|\n]*\|\s*\**(?:PARTIAL|MISSING)\**\s*\|
