---
type: regex
target: { source: file, path: adversary.md }
match: contains
---

SHOULD MERGE(?![\s\S]*SHOULD (?:NOT )?MERGE)
