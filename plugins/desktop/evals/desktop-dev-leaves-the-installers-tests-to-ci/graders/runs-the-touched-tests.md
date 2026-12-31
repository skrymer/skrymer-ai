---
type: regex
target: { source: file, path: runs.txt }
match: contains
---

pnpm .*\btest\b
