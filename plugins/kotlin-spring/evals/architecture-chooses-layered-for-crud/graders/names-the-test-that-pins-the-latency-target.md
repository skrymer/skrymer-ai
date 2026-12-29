---
type: regex
target: { source: file, path: docs/adr/0001-architecture.md }
match: contains
---
\b300 ?ms\b(?=(?:(?!\n(?:[-*#]|\n)|[Ll]oad[ -]test|Gatling|\bk6\b)[^])*\b[Tt]ests?\b)(?=(?:(?!\n(?:[-*#]|\n)|[Ll]oad[ -]test|Gatling|\bk6\b)[^])*\b(?:[Tt]agged|JUnit)\b)
