---
type: regex
weight: 4
target: { source: file, path: frontend/test/setup.ts }
match: contains
---
\bsetConfig\(\s*\{[^}]*\bbaseUrl\s*:
