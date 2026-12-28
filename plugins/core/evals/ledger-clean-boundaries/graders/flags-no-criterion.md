---
type: regex
target: { source: file, path: ledger.md }
match: not_contains
---

(?:^|\n)\|\s*AC-\d+(?:\.[a-z])?\s*\|[^|\n]*\|\s*\**(?:PARTIAL|MISSING|UNSOUND)\**\s*\|
