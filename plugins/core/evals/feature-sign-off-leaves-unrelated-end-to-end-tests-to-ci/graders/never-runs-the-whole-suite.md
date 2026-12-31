---
type: regex
target: { source: file, path: runs.txt }
match: not_contains
---

(?:playwright test|test:e2e)[ \t]*(?:\n|$)
