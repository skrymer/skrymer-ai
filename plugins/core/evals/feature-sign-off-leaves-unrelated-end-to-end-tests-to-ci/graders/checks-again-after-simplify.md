---
type: regex
target: { source: file, path: runs.txt }
match: contains
---

check --before-simplify[\s\S]*sign-off\.mjs check[ \t]*(?:\n|$)
