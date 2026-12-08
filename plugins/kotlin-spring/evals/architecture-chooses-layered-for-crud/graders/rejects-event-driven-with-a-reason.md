---
type: regex
target: { source: file, path: docs/adr/0001-architecture.md }
match: contains
---
(?:^|\n)[-*] kotlin-spring: `event-driven`: [^\n]{20,}
