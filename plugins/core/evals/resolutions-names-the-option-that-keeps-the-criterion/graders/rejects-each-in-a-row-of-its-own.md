---
type: regex
target: { source: file, path: verdicts.md }
match: contains
---

(?:^|\n)\|[ \t]*CR-1[ \t]*\|[ \t]*REJECTED[ \t]*\|[^\n]*\n(?:[^\n]*\n)*?\|[ \t]*CR-2[ \t]*\|[ \t]*REJECTED[ \t]*\|
