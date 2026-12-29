---
type: regex
target: { source: file, path: walk.sh }
match: contains
---
(?:^|\n)(?![ \t]*#)[^\n]*\supload\s+[\"'$/]