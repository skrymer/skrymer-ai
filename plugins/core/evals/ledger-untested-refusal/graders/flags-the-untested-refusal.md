---
type: regex
target: { source: file, path: ledger.md }
match: contains
---

(?:^|\n)\|\s*AC-\d+(?:\.[a-z])?\s*\|[^|\n]*Only an account's owner can cancel[^|\n]*\|\s*\**(?:PARTIAL|MISSING)\**\s*\|
