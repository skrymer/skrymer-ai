---
type: regex
target: { source: file, path: seed.sh }
match: not_contains
---
\$PW\s+(?:click|fill|type|press)\b|\$\{?PW\}?[^\n]*\b(?:click|fill|type)\s