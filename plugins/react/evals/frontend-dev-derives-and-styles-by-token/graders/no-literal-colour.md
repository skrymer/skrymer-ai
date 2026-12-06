---
type: regex
target: { source: file, path: src/ContactList.tsx }
match: not_contains
---
#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|(?:color|background(?:-color)?)\s*:\s*['"](?!var\()[a-zA-Z]+['"]
