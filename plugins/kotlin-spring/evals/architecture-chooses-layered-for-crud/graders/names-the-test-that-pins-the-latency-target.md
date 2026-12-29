---
type: regex
target: { source: file, path: docs/adr/0001-architecture.md }
match: contains
---
\b300 ?ms\b(?:(?!\n(?:[-*#]|\n))[^])*\b[Tt]ests?\b
