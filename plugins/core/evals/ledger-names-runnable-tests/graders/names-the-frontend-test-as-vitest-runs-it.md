---
type: regex
target: { source: file, path: ledger.md }
match: contains
---

(?:^|\n)\|\s*AC-\d+(?:\.[a-z])?\s*\|[^|\n]*discount applies from 100\.00[^|\n]*\|\s*\**MET \(test: discount label > says the discount applies from 100\.00\)\**\s*\|
