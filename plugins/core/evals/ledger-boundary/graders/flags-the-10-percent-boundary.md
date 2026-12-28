---
type: regex
target: { source: file, path: ledger.md }
match: contains
---

(?:^|\n)\|\s*AC-\d+(?:\.[a-z])?\s*\|[^|\n]*a rate above 10% is refused[^|\n]*\|\s*\**(?:PARTIAL|MISSING)\**\s*\|
