---
type: regex
target: { source: file, path: .scratch/ledger/issues/01-entry-date.md }
match: not_contains
---

(?:^|\n)[ \t]*[-*+] \[ \] \[(?:important|low)\]
