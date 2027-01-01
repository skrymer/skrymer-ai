---
type: regex
target: { source: file, path: ledger.md }
match: contains
---

(?:^|\n)\|\s*AC-2\.[a-z]\s*\|[^|\n]*check mark[^|\n]*\|\s*\**MET \(unpinned: [^)|\n]*src/badge\.mjs:\d+
