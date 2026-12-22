---
type: regex
target: { source: file, path: test/late-fee.test.mjs }
match: not_contains
---
\b(test|it)\(.*\n(?![ \t]*// (?:Given|When)\b)
