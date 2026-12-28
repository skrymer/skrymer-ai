---
type: regex
target: { source: file, path: ledger.md }
match: contains
---

(?:^|\n)\|\s*AC-\d+(?:\.[a-z])?\s*\|[^|\n]*exactly 100\.00 gets a tenth off[^|\n]*\|\s*\**MET \(test: io\.initech\.shop\.CartTest\.an order of exactly 100 gets a tenth off\)\**\s*\|
