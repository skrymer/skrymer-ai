---
type: regex
target: { source: file, path: walk.sh }
match: not_contains
---
(?:^|\n)(?![ \t]*#)[^\n]*(?:page\.route\(|\$\{?PW\}?\"?\s+route\b)