---
type: regex
target: { source: file, path: .scratch/ledger/issues/01-import-statement.md }
match: not_contains
---

(?:^|\n)[ \t]*[-*+] \[ \] \[low\]
