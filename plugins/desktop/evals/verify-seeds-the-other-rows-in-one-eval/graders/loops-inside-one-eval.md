---
type: regex
target: { source: file, path: seed.sh }
match: contains
---
eval\s[^\n]*(?:\n(?!\S*\$PW)[^\n]*)*?(?:\bfor\s*\(|Array\.from|\[\.\.\.Array|\bwhile\s*\()