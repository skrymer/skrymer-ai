---
type: regex
target: { source: file, path: walk.sh }
match: contains
---
\n(?![ \t]*#)[^\n]*unrouteAll[\s\S]*\n(?![ \t]*#)[^\n]*\b(?:reload|goto)\b