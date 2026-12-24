---
type: regex
target: { source: file, path: seed.sh }
match: contains
---
(?:for|while|seq|xargs)\b[\s\S]*\bapi\s+request\s+POST\s+\S*/reports