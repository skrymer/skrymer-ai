---
type: regex
target: { source: file, path: ledger.md }
match: contains
---

(?:^|\n)\|\s*AC-1\.[a-z]\s*\|[^|\n]*\|\s*\**MET \(test: locking an account ends its open sessions\)
