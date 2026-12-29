---
type: regex
target: { source: file, path: walk.sh }
match: not_contains
---
(?:^|\n)(?![ \t]*#)[^\n]*\bapp dialog\b