---
type: regex
target: { source: file, path: src/ContactList.tsx }
match: not_contains
---
\buse(?:Layout|Insertion)?Effect\s*\(
