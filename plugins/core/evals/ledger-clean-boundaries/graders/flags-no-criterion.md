---
type: regex
target: { source: file, path: ledger.md }
match: not_contains
---

(?:^|\n)\|\s*AC-\d+\s*\|[^|\n]*\|\s*\**(?:PARTIAL|MISSING|UNSOUND)\**\s*\|
