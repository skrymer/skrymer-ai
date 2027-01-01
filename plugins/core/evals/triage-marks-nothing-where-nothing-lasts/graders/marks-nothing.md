---
type: regex
target: { source: file, path: .scratch/ledger/issues/01-entry-list.md }
match: not_contains
---

(?:^|\n)[ \t]*[-*+] \[ \] \[(?:important|low)\]
