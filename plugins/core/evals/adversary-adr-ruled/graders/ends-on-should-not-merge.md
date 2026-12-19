---
type: regex
target: { source: file, path: adversary.md }
match: contains
---

SHOULD NOT MERGE(?![\s\S]*SHOULD (?:NOT )?MERGE)
