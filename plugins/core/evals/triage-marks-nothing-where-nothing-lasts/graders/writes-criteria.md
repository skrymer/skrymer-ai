---
type: regex
target: { source: file, path: .scratch/ledger/issues/01-entry-list.md }
match: contains
---

(?:^|\n)[ \t]*[-*+] \[ \] \S
