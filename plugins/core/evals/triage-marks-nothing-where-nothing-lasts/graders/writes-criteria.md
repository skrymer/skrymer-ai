---
type: regex
target: { source: file, path: .scratch/ledger/issues/01-entry-date.md }
match: contains
---

(?:^|\n)[ \t]*[-*+] \[ \] \S
