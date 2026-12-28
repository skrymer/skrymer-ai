---
type: regex
target: { source: file, path: ledger.md }
match: contains
---

(?:^|\n)\|\s*AC-\d+(?:\.[a-z])?\s*\|[^|\n]*capped at 5000 cents[^|\n]*\|\s*\**(?:PARTIAL|MISSING)\**\s*\|
