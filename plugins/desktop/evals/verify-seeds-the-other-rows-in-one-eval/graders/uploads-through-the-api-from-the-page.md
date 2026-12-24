---
type: regex
target: { source: file, path: seed.sh }
match: contains
---
eval\s[\s\S]*FormData[\s\S]*/api/imports|eval\s[\s\S]*/api/imports[\s\S]*FormData