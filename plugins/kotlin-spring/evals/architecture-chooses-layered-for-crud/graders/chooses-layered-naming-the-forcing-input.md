---
type: regex
target: { source: file, path: docs/adr/0001-architecture.md }
match: contains
---
(?:^|\n)[-*] kotlin-spring: `layered`[^\n]*(?:CRUD|crud|[Ff]orms and tables|[Ss]imple)
