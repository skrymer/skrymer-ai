---
type: regex
target: { source: file, path: ledger.md }
match: contains
---

(?:^|\n)\|\s*AC-\d+(?:\.[a-z])?\s*\|[^|\n]*own line[^|\n]*\|\s*\**(?:MISSING)\**\s*\|
